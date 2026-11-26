import {type Kysely, sql} from 'kysely';

// The multi-user schema. A database that still has the single-user tables (games, dlcs,
// statistics_*) becomes user #1, the owner, and the old tables are dropped.

const OWNER = {steamId: '76561198047206902', name: 'morikalina'};

const inList = (values: readonly string[]) => sql.join(values.map((value) => sql.lit(value)));

export async function up(db: Kysely<any>): Promise<void> {
    await db.schema.createTable('users')
        .addColumn('id', 'integer', (col) => col.primaryKey().generatedByDefaultAsIdentity())
        .addColumn('steam_id', 'text', (col) => col.notNull().unique().check(sql`steam_id ~ '^7656119[0-9]{10}$'`))
        .addColumn('display_name', 'text', (col) => col.notNull())
        .addColumn('avatar_url', 'text')
        .addColumn('is_public', 'boolean', (col) => col.notNull().defaultTo(true))
        .addColumn('sg_username', 'text')
        .addColumn('sg_state', 'text', (col) => col.notNull().defaultTo('pending')
            .check(sql`sg_state IN (${inList(['pending', 'linked', 'not_found'])})`))
        .addColumn('sg_checked_at', 'timestamptz')
        .addColumn('crawled_at', 'timestamptz')
        .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addColumn('last_login_at', 'timestamptz')
        .execute();

    // a Steam app or package (sub) as giveaways name it; app_id is the app whose status counts
    await db.schema.createTable('steam_items')
        .addColumn('kind', 'text', (col) => col.notNull().check(sql`kind IN (${inList(['app', 'sub'])})`))
        .addColumn('steam_id', 'integer', (col) => col.notNull())
        .addColumn('app_id', 'integer', (col) => col.notNull())
        .addColumn('name', 'text')
        .addColumn('image_url', 'text')
        .addColumn('store_url', 'text', (col) => col.notNull())
        .addColumn('is_dlc', 'boolean', (col) => col.notNull().defaultTo(false))
        .addColumn('dlc_checked_at', 'timestamptz')
        .addPrimaryKeyConstraint('steam_items_pkey', ['kind', 'steam_id'])
        .execute();

    // shared by all winners of a giveaway with several copies
    await db.schema.createTable('giveaways')
        .addColumn('code', 'text', (col) => col.primaryKey())
        .addColumn('url', 'text', (col) => col.notNull())
        .addColumn('item_kind', 'text', (col) => col.notNull())
        .addColumn('item_steam_id', 'integer', (col) => col.notNull())
        .addColumn('creator_name', 'text', (col) => col.notNull())
        .addColumn('creator_profile_url', 'text', (col) => col.notNull())
        .addColumn('creator_image_url', 'text')
        .addColumn('level', 'integer', (col) => col.notNull().defaultTo(0))
        .addColumn('types', sql`text[]`, (col) => col.notNull().defaultTo(sql`'{}'`))
        .addColumn('ended_at', 'timestamptz', (col) => col.notNull())
        .addForeignKeyConstraint('giveaways_item_kind_item_steam_id_fkey', ['item_kind', 'item_steam_id'],
            'steam_items', ['kind', 'steam_id'])
        .execute();

    await db.schema.createTable('user_wins')
        .addColumn('user_id', 'integer', (col) => col.notNull().references('users.id').onDelete('cascade'))
        .addColumn('giveaway_code', 'text', (col) => col.notNull().references('giveaways.code'))
        .addPrimaryKeyConstraint('user_wins_pkey', ['user_id', 'giveaway_code'])
        .execute();

    await db.schema.createTable('user_games')
        .addColumn('user_id', 'integer', (col) => col.notNull().references('users.id').onDelete('cascade'))
        .addColumn('app_id', 'integer', (col) => col.notNull())
        .addColumn('status', 'text', (col) => col.notNull()
            .check(sql`status IN (${inList(['beaten', 'blacklisted', 'backlog', 'active'])})`))
        .addColumn('playtime', 'integer', (col) => col.notNull().defaultTo(0))
        .addColumn('synced_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
        .addPrimaryKeyConstraint('user_games_pkey', ['user_id', 'app_id'])
        .execute();

    await db.schema.createTable('statistics')
        .addColumn('user_id', 'integer', (col) => col.notNull().references('users.id').onDelete('cascade'))
        .addColumn('period', 'text', (col) => col.notNull()
            .check(sql`period IN (${inList(['weekly', 'monthly', 'yearly'])})`))
        .addColumn('statistics_date', 'date', (col) => col.notNull())
        .addColumn('win', 'integer', (col) => col.notNull().defaultTo(0))
        .addColumn('beaten', 'integer', (col) => col.notNull().defaultTo(0))
        .addColumn('blacklisted', 'integer', (col) => col.notNull().defaultTo(0))
        .addColumn('backlog', 'integer', (col) => col.notNull().defaultTo(0))
        .addColumn('active', 'integer', (col) => col.notNull().defaultTo(0))
        .addPrimaryKeyConstraint('statistics_pkey', ['user_id', 'period', 'statistics_date'])
        .execute();

    await db.schema.createIndex('giveaways_ended_at').on('giveaways').column('ended_at').execute();

    const {rows} = await sql<{exists: boolean}>`SELECT to_regclass('public.games') IS NOT NULL AS exists`.execute(db);
    if (rows[0]?.exists) {
        await migrateLegacyData(db);
    }
}

async function migrateLegacyData(db: Kysely<any>): Promise<void> {
    await sql`
        INSERT INTO users (id, steam_id, display_name, sg_username, sg_state, sg_checked_at, crawled_at)
        VALUES (1, ${OWNER.steamId}, ${OWNER.name}, ${OWNER.name}, 'linked', now(), now())
    `.execute(db);

    // no parameters below: several statements can only be sent together without them
    await sql`
        SELECT setval(pg_get_serial_sequence('users', 'id'), 1);

        -- the old app checked every game for being a DLC; the ones that are come from dlcs below
        INSERT INTO steam_items (kind, steam_id, app_id, name, image_url, store_url, dlc_checked_at)
        SELECT CASE WHEN steam_link LIKE '%/sub/%' THEN 'sub' ELSE 'app' END,
               steam_id, COALESCE(steam_id_real, steam_id), game_name, game_image_url, steam_link, now()
        FROM games;

        INSERT INTO steam_items (kind, steam_id, app_id, store_url, is_dlc, dlc_checked_at)
        SELECT 'app', steam_id, steam_id, 'https://store.steampowered.com/app/' || steam_id || '/', true, now()
        FROM dlcs
        ON CONFLICT (kind, steam_id) DO UPDATE SET is_dlc = true;

        INSERT INTO giveaways (code, url, item_kind, item_steam_id, creator_name, creator_profile_url,
                               creator_image_url, level, types, ended_at)
        SELECT COALESCE(substring(giveaway_url FROM '/giveaway/([^/]+)'), 'legacy-' || id),
               COALESCE(giveaway_url, ''),
               CASE WHEN steam_link LIKE '%/sub/%' THEN 'sub' ELSE 'app' END, steam_id,
               creator_name, creator_profile_url, creator_image_url, COALESCE(giveaway_level, 0), types,
               giveaway_win_date AT TIME ZONE 'UTC'
        FROM games;

        INSERT INTO user_wins (user_id, giveaway_code)
        SELECT 1, COALESCE(substring(giveaway_url FROM '/giveaway/([^/]+)'), 'legacy-' || id) FROM games;

        INSERT INTO user_games (user_id, app_id, status, playtime)
        SELECT DISTINCT ON (COALESCE(steam_id_real, steam_id))
               1, COALESCE(steam_id_real, steam_id), current_status::text, COALESCE(playtime, 0)
        FROM games
        WHERE current_status IS NOT NULL
        ORDER BY COALESCE(steam_id_real, steam_id), id;

        INSERT INTO statistics (user_id, period, statistics_date, win, beaten, blacklisted, backlog, active)
        SELECT 1, 'weekly', statistics_date, win, beaten, blacklisted, backlog, active FROM statistics_weekly
        UNION ALL
        SELECT 1, 'monthly', statistics_date, win, beaten, blacklisted, backlog, active FROM statistics_monthly
        UNION ALL
        SELECT 1, 'yearly', statistics_date, win, beaten, blacklisted, backlog, active FROM statistics_yearly;

        DROP TABLE games, dlcs, statistics_weekly, statistics_monthly, statistics_yearly;
        DROP TYPE IF EXISTS game_status;
    `.execute(db);
}

export async function down(): Promise<void> {
    throw new Error('irreversible: restore the database from a backup instead');
}
