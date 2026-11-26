import {sql} from 'kysely';

import {migrateToLatest} from '../src/db/migrate.ts';
import {testDatabase} from './db.ts';

// fresh schema in the test database before the run
export async function setup(): Promise<void> {
    const db = testDatabase();
    try {
        await sql`DROP SCHEMA public CASCADE; CREATE SCHEMA public`.execute(db);
        await migrateToLatest(db);
    } finally {
        await db.destroy();
    }
}
