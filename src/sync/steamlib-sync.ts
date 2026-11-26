// Copies game status and playtime of a user's won games from the steamlib database, matched by
// steamid64. Users without a steamlib account keep unknown statuses.
import type pg from 'pg';

import type {Database} from '../db/database.ts';

// steamlib status -> sg-timeline status
const STATUS_MAP = `
    CASE ug.status
        WHEN 'FINISHED'   THEN 'beaten'
        WHEN 'PERFECT'    THEN 'beaten'
        WHEN 'ENDLESS'    THEN 'beaten'       -- SteamCompletionist had these as beaten
        WHEN 'WONT_PLAY'  THEN 'blacklisted'
        WHEN 'PLAYING'    THEN 'active'
        WHEN 'PLAYED'     THEN 'backlog'
        WHEN 'NOT_PLAYED' THEN 'backlog'
    END`;

export interface StatusChange {
    app_id: number;
    status: string;
    playtime: number;
}

export interface StatusSyncResult {
    won: number; // won games (no DLCs)
    inSteamlib: number; // of those, found in the user's steamlib library
    changed: StatusChange[];
}

// thrown inside the transaction to roll it back, carrying what would have changed
class DryRun extends Error {
    readonly changed: StatusChange[];

    constructor(changed: StatusChange[]) {
        super('dry run');
        this.changed = changed;
    }
}

export async function syncStatuses(
    db: Database,
    steamlib: pg.Pool | pg.Client,
    userId: number,
    {dryRun = false} = {},
): Promise<StatusSyncResult> {
    const user = await db.selectFrom('users').select('steam_id').where('id', '=', userId).executeTakeFirstOrThrow();
    const appIds = (await db.selectFrom('user_wins as w')
        .innerJoin('giveaways as g', 'g.code', 'w.giveaway_code')
        .innerJoin('steam_items as i', (join) =>
            join.onRef('i.kind', '=', 'g.item_kind').onRef('i.steam_id', '=', 'g.item_steam_id'))
        .select('i.app_id').distinct()
        .where('w.user_id', '=', userId).where('i.is_dlc', '=', false)
        .execute()).map((row) => row.app_id);
    if (!appIds.length) {
        return {won: 0, inSteamlib: 0, changed: []};
    }

    const {rows: library} = await steamlib.query<StatusChange>(
        `SELECT ug.app_id, ${STATUS_MAP} AS status, ug.playtime_minutes AS playtime
         FROM user_games ug
         JOIN users u ON u.id = ug.user_id
         WHERE u.steam_id = $1 AND ug.app_id = ANY($2::int[])`,
        [user.steam_id, appIds],
    );
    if (!library.length) {
        return {won: appIds.length, inSteamlib: 0, changed: []};
    }

    const changed = await db.transaction().execute(async (trx) => {
        const rows = await trx.insertInto('user_games')
            .values(library.map((row) => ({user_id: userId, ...row, synced_at: new Date()})))
            .onConflict((oc) => oc.columns(['user_id', 'app_id']).doUpdateSet((eb) => ({
                status: eb.ref('excluded.status'),
                playtime: eb.ref('excluded.playtime'),
                synced_at: eb.ref('excluded.synced_at'),
            })).where((eb) => eb.or([
                eb('user_games.status', '!=', eb.ref('excluded.status')),
                eb('user_games.playtime', '!=', eb.ref('excluded.playtime')),
            ])))
            .returning(['app_id', 'status', 'playtime'])
            .execute();
        if (dryRun) {
            throw new DryRun(rows);
        }
        return rows;
    }).catch((error: unknown) => {
        if (error instanceof DryRun) return error.changed;
        throw error;
    });

    return {won: appIds.length, inSteamlib: library.length, changed};
}
