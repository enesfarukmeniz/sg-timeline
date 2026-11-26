import request from 'supertest';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';

import {createApp} from '../src/http/app.ts';
import {PERIODS, periodStart} from '../src/statistics.ts';
import {testDatabase, truncateAll} from './db.ts';
import {appOptions, fakeSteam} from './fake-steam.ts';

const db = testDatabase();
const app = createApp(db, appOptions(fakeSteam().client));

const ALICE = '76561198000000001'; // public
const BOB = '76561198000000002'; // private

const weekStart = periodStart(PERIODS.weekly).toDate();

beforeAll(async () => {
    await truncateAll(db);
    await db.insertInto('users').values([
        {id: 1, steam_id: ALICE, display_name: 'alice', sg_username: 'alice', sg_state: 'linked'},
        {id: 2, steam_id: BOB, display_name: 'bob', sg_username: 'bob', sg_state: 'linked', is_public: false},
    ]).execute();
    await db.insertInto('steam_items').values([
        {kind: 'app', steam_id: 10, app_id: 10, name: 'Game &amp; Co', store_url: 'https://store/app/10'},
        {kind: 'app', steam_id: 20, app_id: 20, name: 'A DLC', store_url: 'https://store/app/20', is_dlc: true},
        {kind: 'sub', steam_id: 30, app_id: 31, name: 'A Bundle', store_url: 'https://store/sub/30'},
    ]).execute();
    const giveaway = {creator_name: 'giver', creator_profile_url: 'https://sg/user/giver', url: 'https://sg/giveaway/x'};
    await db.insertInto('giveaways').values([
        {...giveaway, code: 'GAME1', item_kind: 'app', item_steam_id: 10, ended_at: weekStart, types: ['group'], level: 3},
        {...giveaway, code: 'DLC01', item_kind: 'app', item_steam_id: 20, ended_at: weekStart},
        {...giveaway, code: 'SUB01', item_kind: 'sub', item_steam_id: 30, ended_at: new Date('2025-03-10T12:00:00Z'), types: ['private']},
    ]).execute();
    await db.insertInto('user_wins').values([
        {user_id: 1, giveaway_code: 'GAME1'},
        {user_id: 1, giveaway_code: 'DLC01'},
        {user_id: 1, giveaway_code: 'SUB01'},
        {user_id: 2, giveaway_code: 'GAME1'}, // same giveaway, another copy
    ]).execute();
    await db.insertInto('user_games').values([
        {user_id: 1, app_id: 10, status: 'beaten', playtime: 90},
        {user_id: 2, app_id: 10, status: 'backlog', playtime: 0},
    ]).execute();
    await db.insertInto('statistics').values([
        {user_id: 1, period: 'weekly', statistics_date: '2026-11-16', win: 2, beaten: 1},
        {user_id: 1, period: 'weekly', statistics_date: '2026-11-09', win: 1},
        {user_id: 1, period: 'monthly', statistics_date: '2026-10-01', win: 5},
    ]).execute();
});

afterAll(() => db.destroy());

describe('GET /api/users/:steamId', () => {
    it('returns a public profile', async () => {
        const res = await request(app).get(`/api/users/${ALICE}`).expect(200);
        expect(res.body).toEqual({
            steam_id: ALICE, display_name: 'alice', avatar_url: null, sg_username: 'alice', sg_state: 'linked',
            crawled: false, is_public: true, is_owner: false,
        });
    });

    it('hides private and unknown profiles', async () => {
        await request(app).get(`/api/users/${BOB}`).expect(404);
        await request(app).get(`/api/users/${BOB}/wins`).expect(404);
        await request(app).get('/api/users/76561198000000099').expect(404);
    });
});

describe('GET /api/users/:steamId/wins', () => {
    it('lists wins newest first, without DLCs, with the user\'s status', async () => {
        const res = await request(app).get(`/api/users/${ALICE}/wins`).expect(200);
        expect(res.body.map((w: {code: string}) => w.code)).toEqual(['GAME1', 'SUB01']);
        expect(res.body[0]).toMatchObject({
            name: 'Game &amp; Co', level: 3, types: ['group'], status: 'beaten', playtime: 90,
            ended_at: weekStart.toISOString(),
        });
        expect(res.body[1]).toMatchObject({name: 'A Bundle', status: null, playtime: null, url: null}); // invite-only
    });
});

describe('GET /api/users/:steamId/statistics/:period', () => {
    it('returns the running period and the stored history', async () => {
        const res = await request(app).get(`/api/users/${ALICE}/statistics/weekly`).expect(200);
        expect(res.body.current).toEqual({
            statistics_date: periodStart(PERIODS.weekly).format('YYYY-MM-DD'),
            win: 1, // GAME1; the DLC does not count
            beaten: 1, blacklisted: 0, backlog: 0, active: 0,
        });
        expect(res.body.history.map((row: {statistics_date: string}) => row.statistics_date)).toEqual(['2026-11-16', '2026-11-09']);
    });

    it('rejects unknown periods', async () => {
        await request(app).get(`/api/users/${ALICE}/statistics/daily`).expect(404);
    });
});

it('answers the health check', async () => {
    expect((await request(app).get('/api/health').expect(200)).body).toEqual({ok: true});
});

it('answers unknown API paths with 404', async () => {
    await request(app).get('/api/nothing').expect(404);
});
