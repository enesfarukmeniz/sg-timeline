import {sql} from 'kysely';

import {createDatabase, type Database} from '../src/db/database.ts';

// the database created by db/docker/create-test-database.sql
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL
    ?? 'postgres://sg_timeline:sg_timeline@127.0.0.1:5434/sg_timeline_test';

export function testDatabase(): Database {
    return createDatabase(TEST_DATABASE_URL);
}

export async function truncateAll(db: Database): Promise<void> {
    await sql`TRUNCATE users, sessions, steam_items, giveaways, user_wins, user_games, statistics, steamgifts_requests RESTART IDENTITY CASCADE`.execute(db);
}
