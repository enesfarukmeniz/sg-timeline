import {createHash} from 'node:crypto';
import {runMigrations} from 'graphile-worker';
import {sql} from 'kysely';
import request from 'supertest';
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';

import {createApp} from '../src/http/app.ts';
import {countSteamgiftsRequest} from '../src/sync/request-counter.ts';
import {TEST_DATABASE_URL, testDatabase, truncateAll} from './db.ts';
import {appOptions, fakeSteam, jobRecorder} from './fake-steam.ts';

const db = testDatabase();
const ADMIN = '76561198000000001';
const USER = '76561198000000002';

const queue = jobRecorder();
const steam = fakeSteam();
steam.apps.set(220, 'Half-Life 2').set(400, 'Portal');
const app = createApp(db, {...appOptions(steam.client, undefined, queue.addJob), adminSteamIds: [ADMIN], steamStoreDelayMs: 0});

// a signed-in agent for a user, through a session row (the login itself is tested in auth.test.ts)
async function agentFor(userId: number) {
    const token = `token-${userId}`;
    await db.insertInto('sessions').values({
        token_hash: createHash('sha256').update(token).digest('hex'), user_id: userId, expires_at: new Date(Date.now() + 60_000),
    }).execute();
    const agent = request.agent(app);
    agent.set('Cookie', `sg_session=${token}`);
    return agent;
}

beforeEach(async () => {
    await truncateAll(db);
    await db.deleteFrom('steamgifts_requests').execute();
    await db.insertInto('users').values([
        {id: 1, steam_id: ADMIN, display_name: 'admin', sg_state: 'linked', sg_username: 'admin', crawled_at: new Date()},
        {id: 2, steam_id: USER, display_name: 'user', is_public: false},
    ]).execute();
});

beforeAll(() => runMigrations({connectionString: TEST_DATABASE_URL}));

afterAll(async () => {
    await sql`DELETE FROM graphile_worker._private_jobs`.execute(db);
    await db.destroy();
});

describe('admin', () => {
    it('is a 404 for everyone but the admins', async () => {
        await request(app).get('/api/admin/overview').expect(404);
        const user = await agentFor(2);
        await user.get('/api/admin/overview').expect(404);
        expect((await user.get('/api/me').expect(200)).body.is_admin).toBe(false);
    });

    it('shows users, steamgifts accounts and requests to the admins', async () => {
        await countSteamgiftsRequest(db);
        await countSteamgiftsRequest(db);
        const admin = await agentFor(1);
        expect((await admin.get('/api/me').expect(200)).body.is_admin).toBe(true);

        const {body} = await admin.get('/api/admin/overview').expect(200);
        expect(body.users).toEqual({
            total: 2, active24h: 1, active7d: 1, private: 1, // the admin was just seen
            statusesSteamlib: 2, statusesBlaeo: 0, statusesNone: 0,
        });
        expect(body.steamgifts).toMatchObject({linked: 1, notCrawled: 0, pending: 1, notFound: 0, today: 2});
        expect(body.steamgifts.days).toHaveLength(14);
        expect(body.worker.schedules.map((s: {task: string}) => s.task)).toContain('nightly-sync');
    });

    it('lists the users', async () => {
        await (await agentFor(2)).get('/api/admin/users').expect(404);
        const {body} = await (await agentFor(1)).get('/api/admin/users').expect(200);
        expect(body.map((u: {steam_id: string}) => u.steam_id)).toEqual([ADMIN, USER]); // most recently seen first
        expect(body[1]).toMatchObject({display_name: 'user', is_public: false, sg_state: 'pending', status_source: 'steamlib', wins: 0, crawled_at: null});
    });

    it('lists failed syncs from the queue', async () => {
        await sql`DELETE FROM graphile_worker._private_jobs`.execute(db);
        await sql`SELECT graphile_worker.add_job('sync-user', json_build_object('userId', 2), job_key => 'sync-user:2', max_attempts => 1)`.execute(db);
        await sql`UPDATE graphile_worker._private_jobs SET attempts = 1, last_error = 'steamgifts returned HTTP 503'`.execute(db);
        const {body} = await (await agentFor(1)).get('/api/admin/overview').expect(200);
        expect(body.worker.state).toBe('idle');
        expect(body.worker.tasks).toEqual([{task: 'sync-user', queued: 0, running: 0, failed: 1}]);
        expect(body.failed_syncs).toEqual([{steam_id: USER, display_name: 'user', message: 'steamgifts returned HTTP 503', at: expect.any(String)}]);
    });

    it('lists won packages and sets their games', async () => {
        await db.insertInto('steam_items').values([
            {kind: 'sub', steam_id: 469, app_id: 469, name: 'The Orange Box', store_url: 'https://store/sub/469'},
            {kind: 'sub', steam_id: 53046, app_id: 289130, name: 'Endless Legend', store_url: 'https://store/sub/53046', image_url: 'x.jpg'},
            {kind: 'sub', steam_id: 7, app_id: 7, name: 'Not won', store_url: 'https://store/sub/7'},
        ]).execute();
        await db.insertInto('giveaways').values([
            {code: 'OB', item_kind: 'sub', item_steam_id: 469, creator_name: 'x', creator_profile_url: 'x', ended_at: new Date('2020-01-01')},
            {code: 'EL', item_kind: 'sub', item_steam_id: 53046, creator_name: 'x', creator_profile_url: 'x', ended_at: new Date('2020-01-02')},
        ]).execute();
        await db.insertInto('user_wins').values([{user_id: 1, giveaway_code: 'OB'}, {user_id: 2, giveaway_code: 'EL'}]).execute();
        const admin = await agentFor(1);

        // Endless Legend has its game from before (the old app), without a name
        expect((await admin.get('/api/admin/packages').expect(200)).body).toEqual([
            {steam_id: 53046, name: 'Endless Legend', store_url: 'https://store/sub/53046', wins: 1, apps: [{app_id: 289130, name: null}]},
            {steam_id: 469, name: 'The Orange Box', store_url: 'https://store/sub/469', wins: 1, apps: []},
        ]);

        queue.jobs.length = 0;
        await admin.put('/api/admin/packages/469').send({app_ids: [220, 400, 220, 999]}).expect(204);
        await admin.put('/api/admin/packages/469').send({app_ids: ['x']}).expect(400);
        await admin.put('/api/admin/packages/1').send({app_ids: [1]}).expect(404);
        expect(queue.jobs.map((job) => job.payload)).toEqual([{userId: 1}]);
        const orangeBox = await db.selectFrom('steam_items').select(['app_id', 'image_url']).where('steam_id', '=', 469).executeTakeFirstOrThrow();
        expect(orangeBox).toEqual({app_id: 220, image_url: 'https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/220/capsule_184x69.jpg'});
        expect((await admin.get('/api/admin/packages').expect(200)).body[1].apps).toEqual([
            {app_id: 220, name: 'Half-Life 2'}, {app_id: 400, name: 'Portal'}, {app_id: 999, name: null},
        ]);

        // the winner sees each game of the package with its own status
        await db.insertInto('user_games').values([
            {user_id: 1, app_id: 220, status: 'beaten', playtime: 600}, {user_id: 1, app_id: 400, status: 'beaten', playtime: 300},
        ]).execute();
        const wins = (await admin.get(`/api/users/${ADMIN}/wins`).expect(200)).body as {code: string; status: string; playtime: number; games?: unknown[]}[];
        expect(wins.find((win) => win.code === 'OB')).toMatchObject({status: 'beaten', playtime: 900, games: [
            {app_id: 220, name: 'Half-Life 2', status: 'beaten', playtime: 600},
            {app_id: 400, name: 'Portal', status: 'beaten', playtime: 300},
            {app_id: 999, name: null, status: null, playtime: null},
        ]});
        await (await agentFor(2)).get('/api/admin/packages').expect(404);
    });

    it('counts a package of only DLCs as a DLC', async () => {
        await db.insertInto('steam_items').values(
            {kind: 'sub', steam_id: 13771, app_id: 13771, name: 'Worms Reloaded: GOTY Upgrade', store_url: 'https://store/sub/13771'},
        ).execute();
        await db.insertInto('giveaways').values(
            {code: 'WR', item_kind: 'sub', item_steam_id: 13771, creator_name: 'x', creator_profile_url: 'x', ended_at: new Date('2020-01-01')},
        ).execute();
        await db.insertInto('user_wins').values({user_id: 1, giveaway_code: 'WR'}).execute();
        await db.insertInto('statistics').values({user_id: 1, period: 'yearly', statistics_date: '2020-01-01', win: 1}).execute();
        const admin = await agentFor(1);
        expect((await admin.get(`/api/users/${ADMIN}/wins`).expect(200)).body).toHaveLength(1);

        await admin.post('/api/admin/packages/13771/dlc').expect(204);
        await admin.post('/api/admin/packages/1/dlc').expect(404);
        await (await agentFor(2)).post('/api/admin/packages/13771/dlc').expect(404);
        expect((await admin.get('/api/admin/packages').expect(200)).body).toEqual([]);
        expect((await admin.get(`/api/users/${ADMIN}/wins`).expect(200)).body).toEqual([]);
        // the chart history is recounted without it
        expect(await db.selectFrom('statistics').select(['period', 'win']).execute()).toEqual([{period: 'yearly', win: 0}]);
    });
});
