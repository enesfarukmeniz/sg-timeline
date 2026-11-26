import {type Kysely, sql} from 'kysely';

// When the user picked where their game statuses come from. New users pick it right after their
// first sign-in; existing users who already have statuses, or changed the source, count as done.
export async function up(db: Kysely<any>): Promise<void> {
    await db.schema.alterTable('users').addColumn('status_source_chosen_at', 'timestamptz').execute();
    await db.updateTable('users')
        .set({status_source_chosen_at: sql`now()`})
        .where((eb) => eb.or([
            eb('status_source', '!=', 'steamlib'),
            eb.exists(eb.selectFrom('user_games').select(sql`1`.as('one')).whereRef('user_games.user_id', '=', 'users.id')),
        ]))
        .execute();
}

export async function down(db: Kysely<any>): Promise<void> {
    await db.schema.alterTable('users').dropColumn('status_source_chosen_at').execute();
}
