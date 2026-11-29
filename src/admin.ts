import {parseCrontab} from 'graphile-worker';
import {sql} from 'kysely';

import {utcDay} from './dates.ts';
import type {Database} from './db/database.ts';
import type {AdminOverview, AdminPackage, AdminUser} from './shared/api.ts';
import {TASK, crontab} from './worker/tasks.ts';

const DAY = 24 * 60 * 60 * 1000;
// ready jobs waiting this long with none running mean the worker isn't picking them up
const STALLED_AFTER_MS = 5 * 60 * 1000;
const FAILED_SYNCS_SHOWN = 20;

const iso = (date: Date | string | null | undefined) => (date ? new Date(date).toISOString() : null);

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

function users(db: Database, now: number) {
    return db.selectFrom('users')
        .select((eb) => [
            eb.fn.countAll<number>().as('total'),
            eb.fn.countAll<number>().filterWhere('last_seen_at', '>=', new Date(now - DAY)).as('active24h'),
            eb.fn.countAll<number>().filterWhere('last_seen_at', '>=', new Date(now - 7 * DAY)).as('active7d'),
            eb.fn.countAll<number>().filterWhere('is_public', '=', false).as('private'),
            eb.fn.countAll<number>().filterWhere('status_source', '=', 'steamlib').as('statusesSteamlib'),
            eb.fn.countAll<number>().filterWhere('status_source', '=', 'blaeo').as('statusesBlaeo'),
            eb.fn.countAll<number>().filterWhere('status_source', '=', 'none').as('statusesNone'),
            eb.fn.countAll<number>().filterWhere((f) => f.and([f('sg_state', '=', 'linked'), f('crawled_at', 'is not', null)])).as('linked'),
            eb.fn.countAll<number>().filterWhere((f) => f.and([f('sg_state', '=', 'linked'), f('crawled_at', 'is', null)])).as('notCrawled'),
            eb.fn.countAll<number>().filterWhere('sg_state', '=', 'pending').as('pending'),
            eb.fn.countAll<number>().filterWhere('sg_state', '=', 'not_found').as('notFound'),
        ])
        .executeTakeFirstOrThrow();
}

async function data(db: Database) {
    const wins = await db.selectFrom('user_wins as w')
        .innerJoin('giveaways as g', 'g.code', 'w.giveaway_code')
        .innerJoin('steam_items as i', (join) =>
            join.onRef('i.kind', '=', 'g.item_kind').onRef('i.steam_id', '=', 'g.item_steam_id'))
        .leftJoin('user_item_statuses as ug', (join) => join.onRef('ug.user_id', '=', 'w.user_id')
            .onRef('ug.item_kind', '=', 'i.kind').onRef('ug.item_steam_id', '=', 'i.steam_id'))
        .select((eb) => [
            eb.fn.countAll<number>().filterWhere('i.is_dlc', '=', false).as('wins'),
            eb.fn.countAll<number>().filterWhere('i.is_dlc', '=', true).as('dlc_wins'),
            eb.fn.countAll<number>().filterWhere((f) => f.and([f('i.is_dlc', '=', false), f('ug.status', 'is not', null)])).as('with_status'),
        ])
        .executeTakeFirstOrThrow();
    const giveaways = await db.selectFrom('giveaways')
        .select((eb) => [
            eb.fn.countAll<number>().as('giveaways'),
            eb.fn.countAll<number>().filterWhere((f) => f(f.val('private'), '=', f.fn.any('types'))).as('invite_only'),
        ])
        .executeTakeFirstOrThrow();
    return {...giveaways, ...wins};
}

async function steamgiftsDays(db: Database, now: number) {
    const days = Array.from({length: 14}, (_, i) => utcDay(now - (13 - i) * DAY));
    const rows = await db.selectFrom('steamgifts_requests').select(['day', 'requests']).where('day', '>=', days[0]!).execute();
    const requests = new Map(rows.map((row) => [row.day, row.requests]));
    return days.map((day) => ({day, requests: requests.get(day) ?? 0}));
}

// Graphile's queue, schedules and failed syncs; null before the worker has ever run
async function worker(db: Database, now: number) {
    const {rows} = await sql<{ok: boolean}>`SELECT to_regclass('graphile_worker.jobs') IS NOT NULL AS ok`.execute(db);
    if (!rows[0]?.ok) {
        return null;
    }
    const tasks = await db.selectFrom('graphile_worker.jobs')
        .select((eb) => {
            const ready = eb.and([eb('locked_at', 'is', null), eb('attempts', '<', eb.ref('max_attempts'))]);
            return [
                'task_identifier as task',
                eb.fn.countAll<number>().filterWhere(ready).as('queued'),
                eb.fn.countAll<number>().filterWhere('locked_at', 'is not', null).as('running'),
                eb.fn.countAll<number>()
                    .filterWhere((f) => f.and([f('locked_at', 'is', null), f('attempts', '>=', f.ref('max_attempts'))])).as('failed'),
                eb.fn.min('run_at').filterWhere(ready).as('oldest'),
                eb.fn.countAll<number>()
                    .filterWhere((f) => f.and([ready, f('run_at', '<', new Date(now - STALLED_AFTER_MS))])).as('stale'),
            ];
        })
        .groupBy('task_identifier')
        .orderBy('task_identifier')
        .execute();

    // sync jobs have a single attempt; a failed one stays, keyed 'sync-user:<user id>', with its error
    const failedJobs = await db.selectFrom('graphile_worker.jobs')
        .select(['key', 'last_error', 'updated_at'])
        .where('task_identifier', '=', TASK.syncUser)
        .where('locked_at', 'is', null)
        .where((eb) => eb('attempts', '>=', eb.ref('max_attempts')))
        .orderBy('updated_at', 'desc')
        .limit(FAILED_SYNCS_SHOWN)
        .execute();
    const userIds = failedJobs.map((job) => Number(job.key?.split(':')[1])).filter(Number.isInteger);
    const failedUsers = userIds.length
        ? await db.selectFrom('users').select(['id', 'steam_id', 'display_name']).where('id', 'in', userIds).execute()
        : [];
    const usersById = new Map(failedUsers.map((user) => [user.id, user]));
    const failedSyncs = failedJobs.flatMap((job) => {
        const user = usersById.get(Number(job.key?.split(':')[1]));
        return user ? [{steam_id: user.steam_id, display_name: user.display_name, message: job.last_error, at: iso(job.updated_at)}] : [];
    });

    const runs = await db.selectFrom('graphile_worker._private_known_crontabs').select(['identifier', 'last_execution']).execute();
    return {tasks, failedSyncs, runs: new Map(runs.map((run) => [run.identifier, run.last_execution]))};
}

export async function adminOverview(db: Database, now: number): Promise<AdminOverview> {
    const [counts, totals, days, queue] = await Promise.all([users(db, now), data(db), steamgiftsDays(db, now), worker(db, now)]);
    const {linked, notCrawled, pending, notFound, ...userCounts} = counts;

    const tasks = queue?.tasks ?? [];
    const oldest = tasks.map((task) => task.oldest).filter((date) => date !== null).map((date) => new Date(date).getTime());
    const state = !queue ? 'unknown'
        : tasks.some((task) => task.running > 0) ? 'working'
            : tasks.some((task) => task.stale > 0) ? 'stalled' : 'idle';

    return {
        generated_at: new Date(now).toISOString(),
        users: userCounts,
        steamgifts: {linked, notCrawled, pending, notFound, today: days.at(-1)!.requests, days},
        data: totals,
        worker: {
            state,
            tasks: tasks.map(({task, queued, running, failed}) => ({task, queued, running, failed})),
            oldest_queued_at: oldest.length ? iso(new Date(Math.min(...oldest))) : null,
            schedules: parseCrontab(crontab).map((item) => ({
                task: item.task,
                period: (item.payload as {period?: string} | undefined)?.period ?? null,
                last_run_at: iso(queue?.runs.get(item.identifier)),
                next_run_at: nextRun(item.match, now),
            })),
        },
        failed_syncs: queue?.failedSyncs ?? [],
    };
}

// packages won by anyone, with their games, by name
export async function adminPackages(db: Database): Promise<AdminPackage[]> {
    const rows = await db.selectFrom('steam_items as i')
        .select((eb) => [
            'i.steam_id', 'i.name', 'i.store_url',
            eb.selectFrom('user_wins as w')
                .innerJoin('giveaways as g', 'g.code', 'w.giveaway_code')
                .whereRef('g.item_kind', '=', 'i.kind')
                .whereRef('g.item_steam_id', '=', 'i.steam_id')
                .select((sub) => sub.fn.countAll<number>().as('n'))
                .as('wins'),
        ])
        .where('i.kind', '=', 'sub')
        .where('i.is_dlc', '=', false)
        .execute();
    // the games: set by hand (with names), or the one the old app knew
    const apps = await db.selectFrom('item_app_ids as x')
        .leftJoin('item_apps as a', (join) => join.onRef('a.item_kind', '=', 'x.item_kind')
            .onRef('a.item_steam_id', '=', 'x.item_steam_id').onRef('a.app_id', '=', 'x.app_id'))
        .select(['x.item_steam_id', 'x.app_id', 'a.name'])
        .where('x.item_kind', '=', 'sub')
        .orderBy('x.app_id')
        .execute();
    return rows
        .filter((row) => (row.wins ?? 0) > 0)
        .map((row) => ({
            steam_id: row.steam_id, name: row.name, store_url: row.store_url, wins: row.wins ?? 0,
            apps: apps.filter((app) => app.item_steam_id === row.steam_id).map((app) => ({app_id: app.app_id!, name: app.name})),
        }))
        .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''));
}

const capsule = (appId: number) => `https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/${appId}/capsule_184x69.jpg`;

// The games of a package; returns the users who won it (their statuses are read again). A package
// without a picture (steamgifts shows none) gets its first game's.
export async function setPackageApps(db: Database, steamId: number, apps: {app_id: number; name: string | null}[]): Promise<number[] | null> {
    return db.transaction().execute(async (trx) => {
        const item = await trx.selectFrom('steam_items').select('image_url')
            .where('kind', '=', 'sub').where('steam_id', '=', steamId).executeTakeFirst();
        if (!item) {
            return null;
        }
        await trx.deleteFrom('item_apps').where('item_kind', '=', 'sub').where('item_steam_id', '=', steamId).execute();
        if (apps.length) {
            await trx.insertInto('item_apps')
                .values(apps.map((app) => ({item_kind: 'sub' as const, item_steam_id: steamId, app_id: app.app_id, name: app.name})))
                .execute();
        }
        // app_id: the first game (the sub id itself when none)
        const first = apps[0]?.app_id;
        await trx.updateTable('steam_items')
            .set({app_id: first ?? steamId, ...(!item.image_url && first ? {image_url: capsule(first)} : {})})
            .where('kind', '=', 'sub').where('steam_id', '=', steamId)
            .execute();
        return packageWinners(trx, steamId);
    });
}

async function packageWinners(db: Database, steamId: number): Promise<number[]> {
    const rows = await db.selectFrom('user_wins as w')
        .innerJoin('giveaways as g', 'g.code', 'w.giveaway_code')
        .select('w.user_id').distinct()
        .where('g.item_kind', '=', 'sub').where('g.item_steam_id', '=', steamId)
        .execute();
    return rows.map((row) => row.user_id);
}

// a package of only DLCs or soundtracks: counted as a DLC from now on (off the timeline, the charts
// and the Packages tab). Returns its winners, or null for an unknown package.
export async function markPackageDlc(db: Database, steamId: number): Promise<number[] | null> {
    const updated = await db.updateTable('steam_items').set({is_dlc: true})
        .where('kind', '=', 'sub').where('steam_id', '=', steamId)
        .executeTakeFirst();
    return updated.numUpdatedRows ? packageWinners(db, steamId) : null;
}

// every user, most recently seen first
export async function adminUsers(db: Database): Promise<AdminUser[]> {
    const rows = await db.selectFrom('users as u')
        .select((eb) => [
            'u.steam_id', 'u.display_name', 'u.avatar_url', 'u.is_public', 'u.sg_state', 'u.sg_username',
            'u.status_source', 'u.created_at', 'u.last_seen_at', 'u.crawled_at',
            eb.selectFrom('user_wins as w')
                .innerJoin('giveaways as g', 'g.code', 'w.giveaway_code')
                .innerJoin('steam_items as i', (join) =>
                    join.onRef('i.kind', '=', 'g.item_kind').onRef('i.steam_id', '=', 'g.item_steam_id'))
                .whereRef('w.user_id', '=', 'u.id')
                .where('i.is_dlc', '=', false)
                .select((sub) => sub.fn.countAll<number>().as('n'))
                .as('wins'),
        ])
        .orderBy((eb) => eb.ref('u.last_seen_at'), (ob) => ob.desc().nullsLast())
        .orderBy('u.id')
        .execute();
    return rows.map((row) => ({
        ...row,
        wins: row.wins ?? 0,
        created_at: row.created_at.toISOString(),
        last_seen_at: iso(row.last_seen_at),
        crawled_at: iso(row.crawled_at),
    }));
}
