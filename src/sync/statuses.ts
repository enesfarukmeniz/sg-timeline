// Statuses and playtime of a user's won games, from the source picked in the settings: steamlib,
// BLAEO, or none. Games the source doesn't know keep their status.
import {blaeoClient, blaeoStatus, type BlaeoClient} from '../clients/blaeo.ts';
import {createSteamlibDatabase, hasSteamlibAccount, type SteamlibDatabase, steamlibGames} from '../clients/steamlib.ts';
import type {Config} from '../config.ts';
import type {Database} from '../db/database.ts';
import type {GameStatus, StatusSource, StatusSourceCheck} from '../shared/api.ts';

export interface StatusSources {
    steamlib: SteamlibDatabase | null; // null when STEAMLIB_DATABASE_URL isn't set
    blaeo: BlaeoClient;
}

export function createStatusSources(config: Config): StatusSources {
    return {
        steamlib: config.STEAMLIB_DATABASE_URL ? createSteamlibDatabase(config.STEAMLIB_DATABASE_URL) : null,
        blaeo: blaeoClient,
    };
}

// which sources know this steam account; steamlib is preferred when both do
export async function checkStatusSources(sources: StatusSources, steamId: string): Promise<StatusSourceCheck> {
    const steamlib = !sources.steamlib ? 'unavailable'
        : await hasSteamlibAccount(sources.steamlib, steamId) ? 'found' : 'not_found';
    const blaeo: StatusSourceCheck['blaeo'] = await sources.blaeo.fetchGames(steamId)
        .then((games) => (games ? 'found' : 'not_found'))
        .catch((error: Error) => {
            console.warn(`could not check BLAEO for ${steamId}: ${error.message}`);
            return 'unknown';
        });
    const suggested = steamlib === 'found' ? 'steamlib' : blaeo === 'found' ? 'blaeo' : 'none';
    return {steamlib, blaeo, suggested};
}

export interface StatusRow {
    app_id: number;
    status: GameStatus;
    playtime: number;
}

export interface StatusSyncResult {
    source: StatusSource;
    won: number; // won games, without DLCs
    found: number; // of those, the ones the source has a status for
    changed: StatusRow[];
    note?: string; // why nothing was read
}

// the games of the user's wins; a package's are set on the admin page
async function wonAppIds(db: Database, userId: number): Promise<number[]> {
    const rows = await db.selectFrom('user_wins as w')
        .innerJoin('giveaways as g', 'g.code', 'w.giveaway_code')
        .innerJoin('steam_items as i', (join) =>
            join.onRef('i.kind', '=', 'g.item_kind').onRef('i.steam_id', '=', 'g.item_steam_id'))
        .innerJoin('item_app_ids as x', (join) =>
            join.onRef('x.item_kind', '=', 'i.kind').onRef('x.item_steam_id', '=', 'i.steam_id'))
        .select('x.app_id').distinct()
        .where('w.user_id', '=', userId)
        .where('i.is_dlc', '=', false)
        .execute();
    return rows.flatMap((row) => (row.app_id === null ? [] : [row.app_id]));
}

// null when the user has no BLAEO account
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

// stores the rows that differ; returns them
async function apply(db: Database, userId: number, rows: StatusRow[], dryRun: boolean): Promise<StatusRow[]> {
    if (!rows.length) {
        return [];
    }
    try {
        return await db.transaction().execute(async (trx) => {
            const changed = await trx.insertInto('user_games')
                .values(rows.map((row) => ({user_id: userId, ...row, synced_at: new Date()})))
                .onConflict((oc) => oc.columns(['user_id', 'app_id'])
                    .doUpdateSet((eb) => ({
                        status: eb.ref('excluded.status'),
                        playtime: eb.ref('excluded.playtime'),
                        synced_at: eb.ref('excluded.synced_at'),
                    }))
                    .where((eb) => eb.or([
                        eb('user_games.status', '!=', eb.ref('excluded.status')),
                        eb('user_games.playtime', '!=', eb.ref('excluded.playtime')),
                    ])))
                .returning(['app_id', 'status', 'playtime'])
                .execute();
            if (dryRun) {
                throw new DryRun(changed);
            }
            return changed;
        });
    } catch (error) {
        if (error instanceof DryRun) {
            return error.changed;
        }
        throw error;
    }
}

export async function syncStatuses(db: Database, sources: StatusSources, userId: number, {dryRun = false} = {}): Promise<StatusSyncResult> {
    const user = await db.selectFrom('users').select(['steam_id', 'status_source']).where('id', '=', userId).executeTakeFirstOrThrow();
    const source = user.status_source;
    const appIds = await wonAppIds(db, userId);
    const result = (rows: StatusRow[], changed: StatusRow[], note?: string): StatusSyncResult =>
        ({source, won: appIds.length, found: rows.length, changed, ...(note ? {note} : {})});

    if (source === 'none' || !appIds.length) {
        return result([], []);
    }
    let rows: StatusRow[];
    if (source === 'steamlib') {
        if (!sources.steamlib) {
            return result([], [], 'steamlib is not configured');
        }
        rows = (await steamlibGames(sources.steamlib, user.steam_id, appIds))
            .map((game) => ({app_id: game.appId, status: game.status, playtime: game.playtime}));
    } else {
        const blaeoRows = await fromBlaeo(sources.blaeo, user.steam_id, appIds);
        if (!blaeoRows) {
            return result([], [], 'no BLAEO account');
        }
        rows = blaeoRows;
    }
    return result(rows, await apply(db, userId, rows, dryRun));
}

export function describeStatusSync(result: StatusSyncResult, dryRun = false): string {
    if (result.note) {
        return `statuses (${result.source}): ${result.note}`;
    }
    return `statuses (${result.source}): ${result.found} of ${result.won} won games found, `
        + `${result.changed.length} ${dryRun ? 'would change' : 'changed'}`;
}
