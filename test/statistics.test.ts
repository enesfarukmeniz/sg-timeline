import {afterAll, beforeEach, describe, expect, it} from 'vitest';

import {dayjs} from '../src/dates.ts';
import {rebuildWins, storeStatistics} from '../src/sync/statistics.ts';
import {testDatabase, truncateAll} from './db.ts';

const db = testDatabase();
const NOW = dayjs.utc('2026-11-25T12:00:00Z'); // a Wednesday; the running week starts 2026-11-23

beforeEach(async () => {
    await truncateAll(db);
    await db.insertInto('users').values({id: 1, steam_id: '76561198000000001', display_name: 'alice', sg_state: 'linked'}).execute();
    await db.insertInto('steam_items').values([
        {kind: 'app', steam_id: 1, app_id: 1, store_url: 'https://store/app/1'},
        {kind: 'app', steam_id: 2, app_id: 2, store_url: 'https://store/app/2', is_dlc: true},
    ]).execute();
    const wins: [string, number, string][] = [
        ['A', 1, '2026-10-27T10:00:00Z'], // Tuesday of the week of 10-26
        ['B', 1, '2026-10-28T23:59:00Z'],
        ['C', 1, '2026-11-09T00:00:00Z'], // Monday 00:00: the week of 11-09, not the one before
        ['D', 2, '2026-11-10T10:00:00Z'], // a DLC: not counted
        ['E', 1, '2026-11-24T10:00:00Z'], // the running week: not stored
    ];
    await db.insertInto('giveaways').values(wins.map(([code, steamId, endedAt]) => ({
        code, url: null, item_kind: 'app' as const, item_steam_id: steamId, creator_name: 'x', creator_profile_url: 'x',
        ended_at: new Date(endedAt),
    }))).execute();
    await db.insertInto('user_wins').values(wins.map(([code]) => ({user_id: 1, giveaway_code: code}))).execute();
});

afterAll(() => db.destroy());

const weekly = () => db.selectFrom('statistics')
    .select(['statistics_date', 'win', 'beaten', 'blacklisted', 'backlog', 'active'])
    .where('period', '=', 'weekly').orderBy('statistics_date').execute();

describe('rebuildWins', () => {
    it('stores every finished period from the first win, statuses unknown', async () => {
        expect(await rebuildWins(db, 1, 'weekly', NOW)).toBe(4);
        const unknown = {beaten: null, blacklisted: null, backlog: null, active: null};
        expect(await weekly()).toEqual([
            {statistics_date: '2026-10-26', win: 2, ...unknown},
            {statistics_date: '2026-11-02', win: 0, ...unknown},
            {statistics_date: '2026-11-09', win: 1, ...unknown},
            {statistics_date: '2026-11-16', win: 0, ...unknown},
        ]);
        expect(await rebuildWins(db, 1, 'weekly', NOW)).toBe(0);
    });

    it('recounts the wins of stored periods and keeps their statuses', async () => {
        await db.insertInto('statistics').values({
            user_id: 1, period: 'weekly', statistics_date: '2026-11-09', win: 7, beaten: 3, blacklisted: 1, backlog: 2, active: 0,
        }).execute();
        await rebuildWins(db, 1, 'weekly', NOW);
        expect((await weekly())[2]).toEqual({statistics_date: '2026-11-09', win: 1, beaten: 3, blacklisted: 1, backlog: 2, active: 0});
    });
});

describe('storeStatistics', () => {
    it('fills in the statuses of a period stored without them, but keeps a snapshot', async () => {
        await db.insertInto('user_games').values({user_id: 1, app_id: 1, status: 'beaten'}).execute();
        await rebuildWins(db, 1, 'weekly', NOW);
        expect(await storeStatistics(db, 'weekly', NOW)).toEqual({date: '2026-11-16', stored: 1});
        expect((await weekly())[3]).toEqual({statistics_date: '2026-11-16', win: 0, beaten: 4, blacklisted: 0, backlog: 0, active: 0});

        await db.updateTable('user_games').set({status: 'backlog'}).execute();
        expect(await storeStatistics(db, 'weekly', NOW)).toEqual({date: '2026-11-16', stored: 0});
        expect((await weekly())[3]).toMatchObject({beaten: 4, backlog: 0});
    });
});
