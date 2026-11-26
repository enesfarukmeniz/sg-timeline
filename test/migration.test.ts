import {readFileSync} from 'node:fs';
import {sql} from 'kysely';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';

import {createDatabase, type Database} from '../src/db/database.ts';
import {migrateToLatest} from '../src/db/migrate.ts';
import {TEST_DATABASE_URL, testDatabase} from './db.ts';

// the multi-user migration on a database that still has the old single-user tables
const NAME = 'sg_timeline_migration_test';
const admin = testDatabase();
let db: Database;

beforeAll(async () => {
    await sql`DROP DATABASE IF EXISTS ${sql.id(NAME)} WITH (FORCE)`.execute(admin);
    await sql`CREATE DATABASE ${sql.id(NAME)}`.execute(admin);
    const url = new URL(TEST_DATABASE_URL);
    url.pathname = `/${NAME}`;
    db = createDatabase(url.toString());
    await sql.raw(readFileSync(new URL('./fixtures/legacy-schema.sql', import.meta.url), 'utf8')).execute(db);
    await migrateToLatest(db);
});

afterAll(async () => {
    await db?.destroy();
    await sql`DROP DATABASE IF EXISTS ${sql.id(NAME)} WITH (FORCE)`.execute(admin);
    await admin.destroy();
});

describe('20261126_01_multi_user on legacy data', () => {
    it('makes the owner user #1', async () => {
        expect(await db.selectFrom('users').select(['id', 'steam_id', 'sg_username', 'sg_state']).execute())
            .toEqual([{id: 1, steam_id: '76561198047206902', sg_username: 'morikalina', sg_state: 'linked'}]);
    });

    it('splits games into items, giveaways and wins', async () => {
        // all of them already checked for being a DLC: no Steam store request for old wins
        expect(await db.selectFrom('steam_items').select('steam_id').where('dlc_checked_at', 'is', null).execute()).toEqual([]);
        expect(await db.selectFrom('steam_items').select(['kind', 'steam_id', 'app_id', 'is_dlc']).orderBy('steam_id').execute())
            .toEqual([
                {kind: 'sub', steam_id: 85500, app_id: 208650, is_dlc: false},
                {kind: 'app', steam_id: 204371, app_id: 204371, is_dlc: true},
                {kind: 'app', steam_id: 1608230, app_id: 1608230, is_dlc: false},
            ]);
        const giveaways = await db.selectFrom('giveaways').selectAll().orderBy('ended_at').execute();
        expect(giveaways.map((g) => [g.code, g.item_kind, g.item_steam_id, g.ended_at.toISOString(), g.types])).toEqual([
            [expect.stringMatching(/^x-[0-9a-f]{12}$/), 'sub', 85500, '2017-08-13T10:00:00.000Z', ['private', 'region']],
            ['AbCd1', 'app', 1608230, '2026-09-15T12:00:00.000Z', ['group']],
        ]);
        expect(giveaways[0]?.url).toBeNull(); // invite-only: no link (20261126_04)
        expect(await db.selectFrom('user_wins').selectAll().orderBy('giveaway_code').execute())
            .toEqual([{user_id: 1, giveaway_code: 'AbCd1'}, {user_id: 1, giveaway_code: giveaways[0]!.code}]);
    });

    it('keeps statuses by the real app id', async () => {
        expect(await db.selectFrom('user_games').select(['app_id', 'status', 'playtime']).orderBy('app_id').execute())
            .toEqual([{app_id: 208650, status: 'blacklisted', playtime: 12}, {app_id: 1608230, status: 'beaten', playtime: 350}]);
    });

    it('moves the statistics and drops the old tables', async () => {
        expect(await db.selectFrom('statistics').select(['period', 'statistics_date', 'win']).orderBy('period').execute())
            .toEqual([
                {period: 'monthly', statistics_date: '2026-09-01', win: 1},
                {period: 'weekly', statistics_date: '2026-09-14', win: 1},
                {period: 'yearly', statistics_date: '2017-01-01', win: 1},
            ]);
        const {rows} = await sql<{name: string | null}>`SELECT to_regclass('public.games')::text AS name`.execute(db);
        expect(rows[0]?.name).toBeNull();
    });
});
