import type {JobHelpers, TaskList} from 'graphile-worker';
import {z} from 'zod';

import type {SteamgiftsClient} from '../clients/steamgifts.ts';
import type {Database} from '../db/database.ts';
import {PERIOD_NAMES} from '../shared/api.ts';
import {checkDlcs, describeDlcCheck} from '../sync/dlcs.ts';
import {fixWins, rebuildWins, storeStatistics} from '../sync/statistics.ts';
import {syncSteamgifts} from '../sync/steamgifts.ts';
import {describeStatusSync, type StatusSources, syncStatuses} from '../sync/statuses.ts';

export const TASK = {
    syncUser: 'sync-user',
    syncStatuses: 'sync-statuses',
    nightlySync: 'nightly-sync',
    storeStatistics: 'store-statistics',
    fixWins: 'fix-wins',
    checkDlcs: 'check-dlcs',
} as const;

// every task that talks to steamgifts runs in this queue: one request stream at a time
export const STEAMGIFTS_QUEUE = 'steamgifts';
// the same for the Steam store, which rate-limits too
export const STEAM_STORE_QUEUE = 'steam-store';

// users without a steamgifts account are looked up again this often (they may create one)
const NOT_FOUND_RECHECK_DAYS = 7;
// after the Steam store refused a DLC check, the rest is tried again this much later
const DLC_RETRY_MS = 15 * 60 * 1000;

export interface AddJobOptions {
    queueName?: string;
    jobKey?: string;
    maxAttempts?: number;
    runAt?: Date;
}

// Graphile's addJob (from worker utils or task helpers), narrowed to what we use
export type AddJob = (task: string, payload: unknown, options?: AddJobOptions) => Promise<unknown>;

// a single attempt: a retry would hit steamgifts again; the next nightly sync picks the user up
// (fromPage continues a sync the worker's shutdown interrupted)
export function addSyncUserJob(addJob: AddJob, userId: number, fromPage?: number) {
    return addJob(TASK.syncUser, fromPage ? {userId, fromPage} : {userId},
        {queueName: STEAMGIFTS_QUEUE, jobKey: `${TASK.syncUser}:${userId}`, maxAttempts: 1});
}

export function addCheckDlcsJob(addJob: AddJob, runAt?: Date) {
    return addJob(TASK.checkDlcs, {}, {queueName: STEAM_STORE_QUEUE, jobKey: TASK.checkDlcs, maxAttempts: 1, ...(runAt ? {runAt} : {})});
}

// statuses only, after the user picks another source: no steamgifts request
export function addSyncStatusesJob(addJob: AddJob, userId: number) {
    return addJob(TASK.syncStatuses, {userId}, {jobKey: `${TASK.syncStatuses}:${userId}`, maxAttempts: 1});
}

// in UTC; `fill` runs a missed schedule once when the worker is back within that window
const period = (name: string) => `{"period":"${name}"}`;
export const crontab = [
    `0 1 * * * ${TASK.nightlySync} ?fill=1d`,
    `5 1 * * * ${TASK.checkDlcs} ?fill=1d`,
    ...PERIOD_NAMES.map((name) => `10 1 * * * ${TASK.fixWins} ?id=fix-wins-${name}&fill=1d ${period(name)}`),
    `15 1 * * 1 ${TASK.storeStatistics} ?id=statistics-weekly&fill=6d ${period('weekly')}`,
    `15 1 1 * * ${TASK.storeStatistics} ?id=statistics-monthly&fill=20d ${period('monthly')}`,
    `15 1 1 1 * ${TASK.storeStatistics} ?id=statistics-yearly&fill=20d ${period('yearly')}`,
].join('\n');

export interface TaskDeps {
    db: Database;
    steamgifts: SteamgiftsClient;
    isDlc: (appId: number) => Promise<boolean>;
    statusSources: StatusSources;
    delayMs: number; // between requests to steamgifts
    steamStoreDelayMs?: number; // between requests to the Steam store
}

const userPayload = z.object({userId: z.number().int()});
const syncPayload = userPayload.extend({fromPage: z.number().int().min(1).optional()});
const periodPayload = z.object({period: z.enum(PERIOD_NAMES)});

export function createTaskList(deps: TaskDeps): TaskList {
    const {db} = deps;
    return {
        // steamgifts account, won giveaways, then statuses
        async [TASK.syncUser](payload: unknown, helpers: JobHelpers) {
            const {userId, fromPage} = syncPayload.parse(payload);
            const log = (message: string) => helpers.logger.info(message);
            const result = await syncSteamgifts({...deps, log, signal: helpers.abortSignal}, userId, fromPage);
            if (result && result.state !== 'not_found' && result.added > 0) {
                await addCheckDlcsJob(helpers.addJob);
                // the charts' past periods (a new user has none stored yet)
                for (const name of PERIOD_NAMES) {
                    await rebuildWins(db, userId, name);
                }
            }
            if (result?.state === 'interrupted') {
                // the worker is stopping: the next one continues from where this one stopped
                await addSyncUserJob(helpers.addJob, userId, result.nextPage);
            } else if (result?.state === 'linked') {
                log(`user ${userId}: ${describeStatusSync(await syncStatuses(db, deps.statusSources, userId))}`);
            }
        },

        async [TASK.syncStatuses](payload: unknown, helpers: JobHelpers) {
            const {userId} = userPayload.parse(payload);
            const exists = await db.selectFrom('users').select('id').where('id', '=', userId).executeTakeFirst();
            if (exists) {
                helpers.logger.info(`user ${userId}: ${describeStatusSync(await syncStatuses(db, deps.statusSources, userId))}`);
            }
        },

        // a sync for every user that has, or may have, a steamgifts account
        async [TASK.nightlySync](payload: unknown, helpers: JobHelpers) {
            const recheck = new Date(Date.now() - NOT_FOUND_RECHECK_DAYS * 24 * 60 * 60 * 1000);
            const users = await db.selectFrom('users').select('id')
                .where((eb) => eb.or([
                    eb('sg_state', 'in', ['linked', 'pending']),
                    eb.and([eb('sg_state', '=', 'not_found'), eb('sg_checked_at', '<', recheck)]),
                ]))
                .orderBy('crawled_at', (ob) => ob.asc().nullsFirst())
                .execute();
            for (const user of users) {
                await addSyncUserJob(helpers.addJob, user.id);
            }
            helpers.logger.info(`queued ${users.length} user syncs`);
        },

        async [TASK.storeStatistics](payload: unknown, helpers: JobHelpers) {
            const {period} = periodPayload.parse(payload);
            const {date, stored} = await storeStatistics(db, period);
            helpers.logger.info(`stored ${period} statistics of ${date} for ${stored} users`);
        },

        async [TASK.checkDlcs](payload: unknown, helpers: JobHelpers) {
            const log = (message: string) => helpers.logger.info(message);
            const result = await checkDlcs({db, isDlc: deps.isDlc, log, delayMs: deps.steamStoreDelayMs, signal: helpers.abortSignal});
            log(describeDlcCheck(result));
            if (result.pending > 0) {
                await addCheckDlcsJob(helpers.addJob, result.failed ? new Date(Date.now() + DLC_RETRY_MS) : undefined);
            }
        },

        async [TASK.fixWins](payload: unknown, helpers: JobHelpers) {
            const {period} = periodPayload.parse(payload);
            helpers.logger.info(`${period} wins: ${await fixWins(db, period)} periods added or recounted`);
        },
    };
}
