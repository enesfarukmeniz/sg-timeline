import {type Kysely, sql} from 'kysely';

// For the admin page: when users were last seen, and how many requests went to steamgifts per day.
export async function up(db: Kysely<any>): Promise<void> {
    await sql`
        ALTER TABLE users ADD COLUMN last_seen_at timestamptz;
        UPDATE users SET last_seen_at = last_login_at;

        CREATE TABLE steamgifts_requests (
            day      date    PRIMARY KEY, -- UTC
            requests integer NOT NULL DEFAULT 0
        );
    `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
    await sql`
        DROP TABLE steamgifts_requests;
        ALTER TABLE users DROP COLUMN last_seen_at;
    `.execute(db);
}
