import type {Kysely} from 'kysely';

// Periods before the first nightly snapshot of a user have their wins (from the giveaway dates) but
// no statuses: NULL there means unknown, not zero.
const STATUSES = ['beaten', 'blacklisted', 'backlog', 'active'];

export async function up(db: Kysely<any>): Promise<void> {
    for (const column of STATUSES) {
        await db.schema.alterTable('statistics').alterColumn(column, (col) => col.dropNotNull()).execute();
        await db.schema.alterTable('statistics').alterColumn(column, (col) => col.dropDefault()).execute();
    }
}

export async function down(db: Kysely<any>): Promise<void> {
    await db.deleteFrom('statistics').where('beaten', 'is', null).execute();
    for (const column of STATUSES) {
        await db.schema.alterTable('statistics').alterColumn(column, (col) => col.setDefault(0)).execute();
        await db.schema.alterTable('statistics').alterColumn(column, (col) => col.setNotNull()).execute();
    }
}
