import type {Kysely} from 'kysely';

// Invite-only giveaways show no link to visitors who aren't signed in to steamgifts.
export async function up(db: Kysely<any>): Promise<void> {
    await db.schema.alterTable('giveaways').alterColumn('url', (col) => col.dropNotNull()).execute();
    await db.updateTable('giveaways').set({url: null}).where('url', '=', '').execute();
}

export async function down(db: Kysely<any>): Promise<void> {
    await db.updateTable('giveaways').set({url: ''}).where('url', 'is', null).execute();
    await db.schema.alterTable('giveaways').alterColumn('url', (col) => col.setNotNull()).execute();
}
