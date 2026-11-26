import {type Kysely, sql} from 'kysely';

// Invite-only giveaways show no link to visitors who aren't signed in to steamgifts, so the
// crawler can't always learn their address.
export async function up(db: Kysely<any>): Promise<void> {
    await sql`
        ALTER TABLE giveaways ALTER COLUMN url DROP NOT NULL;
        UPDATE giveaways SET url = NULL WHERE url = '';
    `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
    await sql`
        UPDATE giveaways SET url = '' WHERE url IS NULL;
        ALTER TABLE giveaways ALTER COLUMN url SET NOT NULL;
    `.execute(db);
}
