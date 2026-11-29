import {type Kysely, sql} from 'kysely';

// The games of a package (sub), set by hand on the admin page: a package's status and playtime come
// from its games. Without rows here an item has one game, steam_items.app_id; a package without a
// known game (app_id is still its own sub id) has none.
export async function up(db: Kysely<any>): Promise<void> {
    await db.schema.createTable('item_apps')
        .addColumn('item_kind', 'text', (col) => col.notNull())
        .addColumn('item_steam_id', 'integer', (col) => col.notNull())
        .addColumn('app_id', 'integer', (col) => col.notNull())
        .addPrimaryKeyConstraint('item_apps_pkey', ['item_kind', 'item_steam_id', 'app_id'])
        .addForeignKeyConstraint('item_apps_item_fkey', ['item_kind', 'item_steam_id'], 'steam_items', ['kind', 'steam_id'],
            (cb) => cb.onDelete('cascade'))
        .execute();

    await sql`
        CREATE VIEW item_app_ids AS
        SELECT i.kind AS item_kind, i.steam_id AS item_steam_id, i.app_id
        FROM steam_items i
        WHERE NOT (i.kind = 'sub' AND i.app_id = i.steam_id)
          AND NOT EXISTS (SELECT 1 FROM item_apps a WHERE a.item_kind = i.kind AND a.item_steam_id = i.steam_id)
        UNION ALL
        SELECT item_kind, item_steam_id, app_id FROM item_apps
    `.execute(db);

    // per user and item: the playtime of its games added up, and the status most of them have (ties:
    // beaten, active, backlog, blacklisted, in that order); games without a status don't count
    await sql`
        CREATE VIEW user_item_statuses AS
        WITH per_status AS (
            SELECT ug.user_id, x.item_kind, x.item_steam_id, ug.status, count(*) AS games, sum(ug.playtime) AS playtime
            FROM item_app_ids x
            JOIN user_games ug ON ug.app_id = x.app_id
            GROUP BY ug.user_id, x.item_kind, x.item_steam_id, ug.status
        )
        SELECT user_id, item_kind, item_steam_id,
               (array_agg(status ORDER BY games DESC,
                          array_position(ARRAY['beaten', 'active', 'backlog', 'blacklisted'], status)))[1] AS status,
               sum(playtime)::integer AS playtime
        FROM per_status
        GROUP BY user_id, item_kind, item_steam_id
    `.execute(db);
}

export async function down(db: Kysely<any>): Promise<void> {
    await sql`DROP VIEW user_item_statuses`.execute(db);
    await sql`DROP VIEW item_app_ids`.execute(db);
    await db.schema.dropTable('item_apps').execute();
}
