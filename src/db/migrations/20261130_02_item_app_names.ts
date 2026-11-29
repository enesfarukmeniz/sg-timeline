import type {Kysely} from 'kysely';

// The name of each game of a package, from the Steam store when the games are set.
export async function up(db: Kysely<any>): Promise<void> {
    await db.schema.alterTable('item_apps').addColumn('name', 'text').execute();
}

export async function down(db: Kysely<any>): Promise<void> {
    await db.schema.alterTable('item_apps').dropColumn('name').execute();
}
