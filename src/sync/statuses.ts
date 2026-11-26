// Game status and playtime of a user's won games, from the source the user picked in their
// settings (users.status_source): their steamlib library, their BLAEO lists, or none (statuses
// stay as they are). Games the source doesn't know keep their status.
import type pg from 'pg';

import type {GameStatus, StatusSource} from '../api-types.ts';
import {type BlaeoClient, blaeoStatus} from '../blaeo.ts';
import type {Database} from '../db/database.ts';

export type {StatusSource};

export interface StatusSources {
    steamlib: pg.Pool | pg.Client | null; // null: STEAMLIB_DATABASE_URL not set
    blaeo: BlaeoClient;
}

export interface StatusRow {
    app_id: number;
    status: GameStatus;
    playtime: number;
}

export interface StatusSyncResult {
    source: StatusSource;
    won: number; // won games (no DLCs)
    found: number; // of those, found in the source with a status
    changed: StatusRow[];
    note?: string; // why nothing was read: no account, source not configured
}

// steamlib status -> sg-timeline status
const STEAMLIB_STATUS_SQL = `
    CASE ug.status
        WHEN 'FINISHED'   THEN 'beaten'
        WHEN 'PERFECT'    THEN 'beaten'
        WHEN 'ENDLESS'    THEN 'beaten'       -- SteamCompletionist had these as beaten
        WHEN 'WONT_PLAY'  THEN 'blacklisted'
        WHEN 'PLAYING'    THEN 'active'
        WHEN 'PLAYED'     THEN 'backlog'
        WHEN 'NOT_PLAYED' THEN 'backlog'
    END`;

async function wonAppIds(db: Database, userId: number): Promise<number[]> {
    return (await db.selectFrom('user_wins as w')
        .innerJoin('giveaways as g', 'g.code', 'w.giveaway_code')
        .innerJoin('steam_items as i', (join) =>
            join.onRef('i.kind', '=', 'g.item_kind').onRef('i.steam_id', '=', 'g.item_steam_id'))
        .select('i.app_id').distinct()
        .where('w.user_id', '=', userId).where('i.is_dlc', '=', false)
        .execute()).map((row) => row.app_id);
}

async function fromSteamlib(steamlib: pg.Pool | pg.Client, steamId: string, appIds: number[]): Promise<StatusRow[]> {
    const {rows} = await steamlib.query<StatusRow>(
        `SELECT ug.app_id, ${STEAMLIB_STATUS_SQL} AS status, ug.playtime_minutes AS playtime
         FROM user_games ug
         JOIN users u ON u.id = ug.user_id
         WHERE u.steam_id = $1 AND ug.app_id = ANY($2::int[])`,
        [steamId, appIds],
    );
    return rows;
}

// one request for the whole library; null when the user has no BLAEO account
async function fromBlaeo(blaeo: BlaeoClient, steamId: string, appIds: number[]): Promise<StatusRow[] | null> {
    const games = await blaeo.fetchGames(steamId);
    if (!games) {
        return null;
    }
    const won = new Set(appIds);
    return games.flatMap((game) => {
        const status = blaeoStatus(game.progress);
        return won.has(game.appId) && status ? [{app_id: game.appId, status, playtime: game.playtime}] : [];
    });
}

// thrown inside the transaction to roll it back, carrying what would have changed
class DryRun extends Error {
    readonly changed: StatusRow[];

    constructor(changed: StatusRow[]) {
        super('dry run');
        this.changed = changed;
    }
}

async function apply(db: Database, userId: number, rows: StatusRow[], dryRun: boolean): Promise<StatusRow[]> {
    if (!rows.length) {
        return [];
    }
    return db.transaction().execute(async (trx) => {
        const changed = await trx.insertInto('user_games')
            .values(rows.map((row) => ({user_id: userId, ...row, synced_at: new Date()})))
            .onConflict((oc) => oc.columns(['user_id', 'app_id']).doUpdateSet((eb) => ({
                status: eb.ref('excluded.status'),
                playtime: eb.ref('excluded.playtime'),
                synced_at: eb.ref('excluded.synced_at'),
            })).where((eb) => eb.or([
                eb('user_games.status', '!=', eb.ref('excluded.status')),
                eb('user_games.playtime', '!=', eb.ref('excluded.playtime')),
            ])))
            .returning(['app_id', 'status', 'playtime'])
            .execute() as StatusRow[];
        if (dryRun) {
            throw new DryRun(changed);
        }
        return changed;
    }).catch((error: unknown) => {
        if (error instanceof DryRun) return error.changed;
        throw error;
    });
}

export async function syncStatuses(db: Database, sources: StatusSources, userId: number, {dryRun = false} = {}): Promise<StatusSyncResult> {
    const user = await db.selectFrom('users').select(['steam_id', 'status_source']).where('id', '=', userId).executeTakeFirstOrThrow();
    const source = user.status_source as StatusSource;
    const appIds = await wonAppIds(db, userId);
    const result = (found: number, changed: StatusRow[], note?: string): StatusSyncResult =>
        ({source, won: appIds.length, found, changed, ...(note ? {note} : {})});

    if (source === 'none' || !appIds.length) {
        return result(0, []);
    }
    let rows: StatusRow[] | null;
    if (source === 'steamlib') {
        if (!sources.steamlib) {
            return result(0, [], 'steamlib is not configured');
        }
        rows = await fromSteamlib(sources.steamlib, user.steam_id, appIds);
    } else {
        rows = await fromBlaeo(sources.blaeo, user.steam_id, appIds);
        if (!rows) {
            return result(0, [], 'no BLAEO account');
        }
    }
    return result(rows.length, await apply(db, userId, rows, dryRun));
}

export function describeStatusSync(r: StatusSyncResult, dryRun = false): string {
    if (r.note) return `statuses (${r.source}): ${r.note}`;
    return `statuses (${r.source}): ${r.found} of ${r.won} won games found, ${r.changed.length} ${dryRun ? 'would change' : 'changed'}`;
}
