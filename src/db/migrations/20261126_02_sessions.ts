import {type Kysely, sql} from 'kysely';

// The browser keeps a random token in a cookie; only its SHA-256 is stored, so a leaked database
// leaks no usable session.
export async function up(db: Kysely<any>): Promise<void> {
    await db.schema.createTable('sessions')
        .addColumn('token_hash', 'text', (col) => col.primaryKey())
        .addColumn('user_id', 'integer', (col) => col.notNull().references('users.id').onDelete('cascade'))
        .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('expires_at', 'timestamptz', (col) => col.notNull())
        .execute();
    await db.schema.createIndex('sessions_user_id').on('sessions').column('user_id').execute();
}

export async function down(db: Kysely<any>): Promise<void> {
    await db.schema.dropTable('sessions').execute();
}
