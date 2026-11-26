import {type Kysely, sql} from 'kysely';

// Where a user's game statuses come from: steamlib (default), BLAEO, or none.
export async function up(db: Kysely<any>): Promise<void> {
    await db.schema.alterTable('users')
        .addColumn('status_source', 'text', (col) => col.notNull().defaultTo('steamlib')
            .check(sql`status_source IN ('steamlib', 'blaeo', 'none')`))
        .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
    await db.schema.alterTable('users').dropColumn('status_source').execute();
}
