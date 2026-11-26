import {type Kysely, sql} from 'kysely';

// Login sessions. The browser keeps a random token in a cookie; only its SHA-256 is stored here,
// so a leaked database does not leak usable sessions.
export async function up(db: Kysely<any>): Promise<void> {
    await sql`
        CREATE TABLE sessions (
            token_hash text        PRIMARY KEY,
            user_id    integer     NOT NULL REFERENCES users (id) ON DELETE CASCADE,
            created_at timestamptz NOT NULL DEFAULT now(),
            expires_at timestamptz NOT NULL
        );
        CREATE INDEX sessions_user_id ON sessions (user_id);
    `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
    await sql`DROP TABLE sessions`.execute(db);
}
