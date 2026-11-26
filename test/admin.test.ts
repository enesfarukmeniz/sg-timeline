import {createHash} from 'node:crypto';
import {runMigrations} from 'graphile-worker';
import {sql} from 'kysely';
import request from 'supertest';
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';

import {createApp} from '../src/http/app.ts';
import {countSteamgiftsRequest} from '../src/sync/request-counter.ts';
import {TEST_DATABASE_URL, testDatabase, truncateAll} from './db.ts';
import {appOptions, fakeSteam} from './fake-steam.ts';

const db = testDatabase();
const ADMIN = '76561198000000001';
const USER = '76561198000000002';

const app = createApp(db, {...appOptions(fakeSteam().client), adminSteamIds: [ADMIN]});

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
});
