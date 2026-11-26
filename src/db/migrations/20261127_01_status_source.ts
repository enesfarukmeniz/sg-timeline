import {type Kysely, sql} from 'kysely';

// Where a user's game statuses come from: steamlib (default), BLAEO, or none (left as they are).
export async function up(db: Kysely<any>): Promise<void> {
    await sql`
        ALTER TABLE users ADD COLUMN status_source text NOT NULL DEFAULT 'steamlib'
            CHECK (status_source IN ('steamlib', 'blaeo', 'none'));
    `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
    await sql`ALTER TABLE users DROP COLUMN status_source`.execute(db);
}
