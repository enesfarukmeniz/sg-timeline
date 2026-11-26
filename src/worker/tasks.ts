import type {JobHelpers, TaskList} from 'graphile-worker';
import type pg from 'pg';
import {z} from 'zod';

import {PERIOD_NAMES} from '../api-types.ts';
import type {Database} from '../db/database.ts';
import type {SteamgiftsClient} from '../steamgifts.ts';
import {fixWins, storeStatistics} from '../sync/statistics-jobs.ts';
import {syncSteamgifts} from '../sync/steamgifts-sync.ts';
import {syncStatuses} from '../sync/steamlib-sync.ts';

export const TASK = {
    syncUser: 'sync-user',
    nightlySync: 'nightly-sync',
    storeStatistics: 'store-statistics',
    fixWins: 'fix-wins',
} as const;

// every task that talks to steamgifts runs in this queue: one request stream at a time
export const STEAMGIFTS_QUEUE = 'steamgifts';

// users without a steamgifts account are looked up again this often (they may create one)
const NOT_FOUND_RECHECK_DAYS = 7;

export interface AddJobOptions {
    queueName?: string;
    jobKey?: string;
    maxAttempts?: number;
}

// Graphile's addJob (from worker utils or task helpers), narrowed to what we use
export type AddJob = (task: string, payload: unknown, options?: AddJobOptions) => Promise<unknown>;

// one attempt only: a failed sync is not retried (every retry would hit steamgifts again); the
// next nightly sync picks the user up anyway
export function addSyncUserJob(addJob: AddJob, userId: number) {
    return addJob(TASK.syncUser, {userId}, {queueName: STEAMGIFTS_QUEUE, jobKey: `${TASK.syncUser}:${userId}`, maxAttempts: 1});
}

// Scheduled tasks in Graphile Worker's crontab format, in UTC. `fill` runs a missed schedule once
// when the worker comes back within that window.
const period = (name: string) => `{"period":"${name}"}`;
export const crontab = [
    `0 1 * * * ${TASK.nightlySync} ?fill=1d`,
    ...PERIOD_NAMES.map((name) => `10 1 * * * ${TASK.fixWins} ?id=fix-wins-${name}&fill=1d ${period(name)}`),
    `15 1 * * 1 ${TASK.storeStatistics} ?id=statistics-weekly&fill=6d ${period('weekly')}`,
    `15 1 1 * * ${TASK.storeStatistics} ?id=statistics-monthly&fill=20d ${period('monthly')}`,
    `15 1 1 1 * ${TASK.storeStatistics} ?id=statistics-yearly&fill=20d ${period('yearly')}`,
].join('\n');

export interface TaskDeps {
    db: Database;
    steamgifts: SteamgiftsClient;
    isDlc: (appId: number) => Promise<boolean>;
    steamlib: pg.Pool | null; // null: no status source configured
    delayMs: number;
}

const userPayload = z.object({userId: z.number().int()});
const periodPayload = z.object({period: z.enum(PERIOD_NAMES)});

export function createTaskList(deps: TaskDeps): TaskList {
    const {db} = deps;
    return {
        // steamgifts account, won giveaways, then statuses of one user
        async [TASK.syncUser](payload: unknown, helpers: JobHelpers) {
            const {userId} = userPayload.parse(payload);
            const log = (message: string) => helpers.logger.info(message);
            const result = await syncSteamgifts({...deps, log}, userId);
            if (result?.state === 'linked' && deps.steamlib) {
                const statuses = await syncStatuses(db, deps.steamlib, userId);
                log(`user ${userId}: ${statuses.inSteamlib} of ${statuses.won} won games in steamlib, ${statuses.changed.length} statuses changed`);
            }
        },

        // queues a sync for every user that has (or may have) a steamgifts account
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

        async [TASK.fixWins](payload: unknown) {
            const {period} = periodPayload.parse(payload);
            await fixWins(db, period);
        },
    };
}
