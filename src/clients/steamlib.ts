import {Kysely, PostgresDialect} from 'kysely';
import pg from 'pg';

import type {GameStatus} from '../shared/api.ts';

// The two tables of steamlib's database that sg-timeline reads.
interface SteamlibDB {
    users: {id: number; steam_id: string};
    user_games: {user_id: number; app_id: number; status: string; playtime_minutes: number};
}

export type SteamlibDatabase = Kysely<SteamlibDB>;

export function createSteamlibDatabase(connectionString: string): SteamlibDatabase {
    return new Kysely<SteamlibDB>({dialect: new PostgresDialect({pool: new pg.Pool({connectionString, max: 2})})});
}

// ENDLESS counts as beaten: SteamCompletionist, the source before steamlib, had those games as beaten
const STEAMLIB_STATUS: Record<string, GameStatus> = {
    FINISHED: 'beaten',
    PERFECT: 'beaten',
    ENDLESS: 'beaten',
    WONT_PLAY: 'blacklisted',
    PLAYING: 'active',
    PLAYED: 'backlog',
    NOT_PLAYED: 'backlog',
};

export interface SteamlibGame {
    appId: number;
    status: GameStatus;
    playtime: number; // minutes
}

export async function hasSteamlibAccount(steamlib: SteamlibDatabase, steamId: string): Promise<boolean> {
    return (await steamlib.selectFrom('users').select('id').where('steam_id', '=', steamId).executeTakeFirst()) !== undefined;
}

// a steam account's games among appIds; an account without steamlib has none
export async function steamlibGames(steamlib: SteamlibDatabase, steamId: string, appIds: number[]): Promise<SteamlibGame[]> {
    const rows = await steamlib.selectFrom('user_games as ug')
        .innerJoin('users as u', 'u.id', 'ug.user_id')
        .select(['ug.app_id', 'ug.status', 'ug.playtime_minutes'])
        .where('u.steam_id', '=', steamId)
        .where('ug.app_id', 'in', appIds)
        .execute();
    return rows.flatMap((row) => {
        const status = STEAMLIB_STATUS[row.status];
        return status ? [{appId: row.app_id, status, playtime: row.playtime_minutes}] : [];
    });
}
