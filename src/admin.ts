import express, {type NextFunction, type Request, type Response} from 'express';
import {parseCrontab} from 'graphile-worker';
import {sql} from 'kysely';

import type {AdminOverview, AdminUser, StatusSource, SteamgiftsState} from './api-types.ts';
import type {Database} from './db/database.ts';
import {crontab} from './worker/tasks.ts';

const DAY = 24 * 60 * 60 * 1000;
// ready jobs waiting this long with none running mean the worker isn't picking them up
const STALLED_AFTER_MS = 5 * 60 * 1000;

const iso = (date: Date | string | null | undefined) => (date ? new Date(date).toISOString() : null);
const utcDay = (time: number) => new Date(time).toISOString().slice(0, 10);

// the next minute (UTC) a crontab item matches, within 8 days
function nextRun(match: (d: {min: number; hour: number; date: number; month: number; dow: number}) => boolean, from: number) {
    const t = new Date(Math.floor(from / 60_000 + 1) * 60_000);
    for (let i = 0; i < 8 * 24 * 60; i++, t.setUTCMinutes(t.getUTCMinutes() + 1)) {
        if (match({min: t.getUTCMinutes(), hour: t.getUTCHours(), date: t.getUTCDate(), month: t.getUTCMonth() + 1, dow: t.getUTCDay()})) {
            return t.toISOString();
        }
    }
    return null;
}

// Graphile's job counts, failed syncs and schedule runs; null when its tables don't exist yet
async function workerTables(db: Database, now: number) {
    const exists = await sql<{ok: boolean}>`SELECT to_regclass('graphile_worker.jobs') IS NOT NULL AS ok`.execute(db);
    if (!exists.rows[0]?.ok) {
        return null;
    }
    const staleBefore = new Date(now - STALLED_AFTER_MS);
    const jobs = await sql<{task: string; queued: number; running: number; failed: number; oldest: Date | null; stale: number}>`
        SELECT task_identifier AS task,
               count(*) FILTER (WHERE locked_at IS NULL AND attempts < max_attempts)::int AS queued,
               count(*) FILTER (WHERE locked_at IS NOT NULL)::int AS running,
               count(*) FILTER (WHERE locked_at IS NULL AND attempts >= max_attempts)::int AS failed,
               min(run_at) FILTER (WHERE locked_at IS NULL AND attempts < max_attempts) AS oldest,
               count(*) FILTER (WHERE locked_at IS NULL AND attempts < max_attempts AND run_at < ${staleBefore})::int AS stale
        FROM graphile_worker.jobs GROUP BY task_identifier ORDER BY task_identifier`.execute(db);
    // sync jobs have a single attempt: a failed one stays in the table with its error
    const failedSyncs = await sql<{steam_id: string; display_name: string; message: string | null; at: Date | null}>`
        SELECT u.steam_id, u.display_name, j.last_error AS message, j.updated_at AS at
        FROM graphile_worker.jobs j
        JOIN users u ON u.id = split_part(j.key, ':', 2)::int -- job key 'sync-user:<user id>'
        WHERE j.task_identifier = 'sync-user' AND j.key LIKE 'sync-user:%'
          AND j.locked_at IS NULL AND j.attempts >= j.max_attempts
        ORDER BY j.updated_at DESC LIMIT 20`.execute(db);
    const runs = await sql<{identifier: string; last_execution: Date | null}>`
        SELECT identifier, last_execution FROM graphile_worker._private_known_crontabs`.execute(db);
    return {jobs: jobs.rows, failedSyncs: failedSyncs.rows, runs: new Map(runs.rows.map((r) => [r.identifier, r.last_execution]))};
}

async function steamgiftsDays(db: Database, now: number) {
    const days = Array.from({length: 14}, (_, i) => utcDay(now - (13 - i) * DAY));
    const rows = await db.selectFrom('steamgifts_requests').select(['day', 'requests']).where('day', '>=', days[0]!).execute();
    const requests = new Map(rows.map((row) => [row.day, row.requests]));
    return days.map((day) => ({day, requests: requests.get(day) ?? 0}));
}

export async function adminOverview(db: Database, now: number): Promise<AdminOverview> {
    const [users, steamgifts, data, worker, days] = await Promise.all([
        db.selectFrom('users').select([
            sql<number>`count(*)::int`.as('total'),
            sql<number>`(count(*) FILTER (WHERE last_seen_at >= ${new Date(now - DAY)}))::int`.as('active24h'),
            sql<number>`(count(*) FILTER (WHERE last_seen_at >= ${new Date(now - 7 * DAY)}))::int`.as('active7d'),
            sql<number>`(count(*) FILTER (WHERE NOT is_public))::int`.as('private'),
            sql<number>`(count(*) FILTER (WHERE status_source = 'steamlib'))::int`.as('statusesSteamlib'),
            sql<number>`(count(*) FILTER (WHERE status_source = 'blaeo'))::int`.as('statusesBlaeo'),
            sql<number>`(count(*) FILTER (WHERE status_source = 'none'))::int`.as('statusesNone'),
        ]).executeTakeFirstOrThrow(),
        db.selectFrom('users').select([
            sql<number>`(count(*) FILTER (WHERE sg_state = 'linked' AND crawled_at IS NOT NULL))::int`.as('linked'),
            sql<number>`(count(*) FILTER (WHERE sg_state = 'linked' AND crawled_at IS NULL))::int`.as('notCrawled'),
            sql<number>`(count(*) FILTER (WHERE sg_state = 'pending'))::int`.as('pending'),
            sql<number>`(count(*) FILTER (WHERE sg_state = 'not_found'))::int`.as('notFound'),
        ]).executeTakeFirstOrThrow(),
        sql<{giveaways: number; wins: number; dlc_wins: number; invite_only: number; with_status: number}>`
            SELECT (SELECT count(*) FROM giveaways)::int AS giveaways,
                   (SELECT count(*) FROM user_wins)::int AS wins,
                   (SELECT count(*) FROM user_wins w JOIN giveaways g ON g.code = w.giveaway_code
                       JOIN steam_items i ON (i.kind, i.steam_id) = (g.item_kind, g.item_steam_id) WHERE i.is_dlc)::int AS dlc_wins,
                   (SELECT count(*) FROM giveaways WHERE 'private' = ANY(types))::int AS invite_only,
                   (SELECT count(*) FROM user_wins w JOIN giveaways g ON g.code = w.giveaway_code
                       JOIN steam_items i ON (i.kind, i.steam_id) = (g.item_kind, g.item_steam_id)
                       JOIN user_games ug ON ug.user_id = w.user_id AND ug.app_id = i.app_id
                       WHERE NOT i.is_dlc)::int AS with_status`.execute(db).then((r) => r.rows[0]!),
        workerTables(db, now),
        steamgiftsDays(db, now),
    ]);

    const jobs = worker?.jobs ?? [];
    const oldest = jobs.map((job) => job.oldest).filter((date): date is Date => date !== null);
    const state = !worker ? 'unknown'
        : jobs.some((job) => job.running > 0) ? 'working'
            : jobs.some((job) => job.stale > 0) ? 'stalled' : 'idle';

    return {
        generated_at: new Date(now).toISOString(),
        users,
        steamgifts: {...steamgifts, today: days.at(-1)!.requests, days},
        data: {
            giveaways: data.giveaways,
            wins: data.wins - data.dlc_wins,
            dlc_wins: data.dlc_wins,
            invite_only: data.invite_only,
            with_status: data.with_status,
        },
        worker: {
            state,
            tasks: jobs.map(({task, queued, running, failed}) => ({task, queued, running, failed})),
            oldest_queued_at: oldest.length ? iso(new Date(Math.min(...oldest.map((d) => new Date(d).getTime())))) : null,
            schedules: parseCrontab(crontab).map((item) => ({
                task: item.task,
                period: (item.payload as {period?: string} | undefined)?.period ?? null,
                last_run_at: iso(worker?.runs.get(item.identifier)),
                next_run_at: nextRun(item.match, now),
            })),
        },
        failed_syncs: (worker?.failedSyncs ?? []).map((row) => ({...row, at: iso(row.at)})),
    };
}

// every user with what the admin needs to see at a glance; most recently seen first
export async function adminUsers(db: Database): Promise<AdminUser[]> {
    const rows = await db.selectFrom('users as u')
        .select((eb) => [
            'u.steam_id', 'u.display_name', 'u.avatar_url', 'u.is_public', 'u.sg_state', 'u.sg_username',
            'u.status_source', 'u.created_at', 'u.last_seen_at', 'u.crawled_at',
            eb.selectFrom('user_wins as w')
                .innerJoin('giveaways as g', 'g.code', 'w.giveaway_code')
                .innerJoin('steam_items as i', (join) =>
                    join.onRef('i.kind', '=', 'g.item_kind').onRef('i.steam_id', '=', 'g.item_steam_id'))
                .whereRef('w.user_id', '=', 'u.id').where('i.is_dlc', '=', false)
                .select(sql<number>`count(*)::int`.as('n')).as('wins'),
        ])
        .orderBy(sql`u.last_seen_at DESC NULLS LAST`)
        .orderBy('u.id')
        .execute();
    return rows.map((row) => ({
        ...row,
        sg_state: row.sg_state as SteamgiftsState,
        status_source: row.status_source as StatusSource,
        wins: row.wins ?? 0,
        created_at: row.created_at.toISOString(),
        last_seen_at: iso(row.last_seen_at),
        crawled_at: iso(row.crawled_at),
    }));
}

// the admin API; 404 for everyone who isn't an admin, as if it didn't exist
export function adminRouter(db: Database, adminSteamIds: readonly string[], now: () => number): express.Router {
    const admins = new Set(adminSteamIds);
    const router = express.Router();
    router.use('/admin', (req: Request, res: Response, next: NextFunction) => {
        if (!req.user || !admins.has(req.user.steam_id)) {
            res.status(404).json({error: 'not found'});
            return;
        }
        next();
    });
    router.get('/admin/overview', async (req, res) => {
        res.json(await adminOverview(db, now()));
    });
    router.get('/admin/users', async (req, res) => {
        res.json(await adminUsers(db));
    });
    return router;
}
