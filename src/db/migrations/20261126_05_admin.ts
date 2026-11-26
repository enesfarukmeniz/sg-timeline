import {type Kysely, sql} from 'kysely';

// For the admin page: when users were last seen, and requests to steamgifts per UTC day.
export async function up(db: Kysely<any>): Promise<void> {
    await db.schema.alterTable('users').addColumn('last_seen_at', 'timestamptz').execute();
    await db.updateTable('users').set({last_seen_at: sql`last_login_at`}).execute();
    await db.schema.createTable('steamgifts_requests')
        .addColumn('day', 'date', (col) => col.primaryKey())
        .addColumn('requests', 'integer', (col) => col.notNull().defaultTo(0))
        .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
    await db.schema.dropTable('steamgifts_requests').execute();
    await db.schema.alterTable('users').dropColumn('last_seen_at').execute();
}
