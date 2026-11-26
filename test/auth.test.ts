import request from 'supertest';
import {afterAll, beforeEach, describe, expect, it} from 'vitest';

import {createApp} from '../src/http/app.ts';
import {RETURN_PATH, safeReturnTo} from '../src/http/routes/auth.ts';
import {testDatabase, truncateAll} from './db.ts';
import {appOptions, fakeSteam, jobRecorder, noStatusSources, PUBLIC_URL, STEAM_OPENID_URL} from './fake-steam.ts';

const db = testDatabase();
const NOW = Date.parse('2026-11-26T12:00:00Z');
const STEAM_ID = '76561198000000123';

let steam: ReturnType<typeof fakeSteam>;
let queue: ReturnType<typeof jobRecorder>;
let app: ReturnType<typeof createApp>;
let now: number;
let blaeoAccounts: Map<string, boolean | Error>;

beforeEach(async () => {
    await truncateAll(db);
    steam = fakeSteam();
    steam.players.set(STEAM_ID, {name: 'Gabe', avatarUrl: 'https://avatars/gabe.jpg'});
    now = NOW;
    queue = jobRecorder();
    blaeoAccounts = new Map();
    const blaeo = noStatusSources({
        async fetchGames(steamId) {
            const account = blaeoAccounts.get(steamId);
            if (account instanceof Error) throw account;
            return account ? [] : null;
        },
    });
    app = createApp(db, appOptions(steam.client, () => now, queue.addJob, blaeo));
});

afterAll(() => db.destroy());

// starts a login and answers it the way Steam would; returns the response of our return endpoint
async function signIn(agent: ReturnType<typeof request.agent>, overrides: Record<string, string> = {}, returnTo?: string) {
    const start = await agent.get('/api/auth/steam').query(returnTo ? {returnTo} : {}).expect(302);
    const steamUrl = new URL(start.headers.location!);
    const returnUrl = new URL(steamUrl.searchParams.get('openid.return_to')!);
    const params = {
        'openid.ns': 'http://specs.openid.net/auth/2.0',
        'openid.mode': 'id_res',
        'openid.op_endpoint': STEAM_OPENID_URL,
        'openid.claimed_id': `https://steamcommunity.com/openid/id/${STEAM_ID}`,
        'openid.identity': `https://steamcommunity.com/openid/id/${STEAM_ID}`,
        'openid.return_to': returnUrl.toString(),
        'openid.response_nonce': '2026-11-26T11:59:30Zabc',
        'openid.assoc_handle': '1234567890',
        'openid.signed': 'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle',
        'openid.sig': 'c2lnbmF0dXJl',
        ...overrides,
    };
    return agent.get(`${returnUrl.pathname}${returnUrl.search}`).query(params).expect(302);
}

describe('Steam login', () => {
    it('sends the browser to Steam with our return address', async () => {
        const res = await request(app).get('/api/auth/steam').expect(302);
        const url = new URL(res.headers.location!);
        expect(`${url.origin}${url.pathname}`).toBe(STEAM_OPENID_URL);
        expect(url.searchParams.get('openid.realm')).toBe(PUBLIC_URL);
        expect(url.searchParams.get('openid.return_to')).toMatch(new RegExp(`^${PUBLIC_URL}${RETURN_PATH}\\?state=`));
    });

    it('creates the user, signs them in and opens their profile', async () => {
        const agent = request.agent(app);
        const res = await signIn(agent);
        expect(res.headers.location).toBe(`/u/${STEAM_ID}`);
        expect(steam.verified).toHaveLength(1);

        const me = await agent.get('/api/me').expect(200);
        expect(me.body).toEqual({steam_id: STEAM_ID, display_name: 'Gabe', avatar_url: 'https://avatars/gabe.jpg', is_public: true, status_source: 'steamlib', status_source_chosen: false, is_admin: false});
        const user = await db.selectFrom('users').selectAll().executeTakeFirstOrThrow();
        expect(user).toMatchObject({steam_id: STEAM_ID, sg_state: 'pending', is_public: true});
    });

    it('queues a sync of a new user right away, but not of a synced one', async () => {
        await signIn(request.agent(app));
        expect(queue.jobs).toEqual([{task: 'sync-user', payload: {userId: 1}, options: {queueName: 'steamgifts', jobKey: 'sync-user:1', maxAttempts: 1}}]);

        await db.updateTable('users').set({sg_state: 'linked', sg_username: 'gabe', crawled_at: new Date()}).execute();
        await signIn(request.agent(app));
        expect(queue.jobs).toHaveLength(1);

        await db.updateTable('users').set({sg_state: 'not_found'}).execute();
        await signIn(request.agent(app));
        expect(queue.jobs).toHaveLength(2); // looked up again: the account may exist now
    });

    it('goes back to the page the login started from', async () => {
        const res = await signIn(request.agent(app), {}, '/settings');
        expect(res.headers.location).toBe('/settings');
    });

    it('updates name and avatar on the next login', async () => {
        await signIn(request.agent(app));
        steam.players.set(STEAM_ID, {name: 'Gaben', avatarUrl: null});
        await signIn(request.agent(app));
        expect(await db.selectFrom('users').select(['display_name', 'avatar_url']).execute())
            .toEqual([{display_name: 'Gaben', avatar_url: null}]);
    });

    it.each([
        ['Steam does not confirm the assertion', () => { steam.valid = false; }, {}],
        ['the answer is not a login', () => {}, {'openid.mode': 'cancel'}],
        ['the identity is not a Steam account', () => {}, {'openid.claimed_id': 'https://evil.test/id/76561198000000123'}],
        ['the answer comes from somewhere else', () => {}, {'openid.op_endpoint': 'https://evil.test/openid'}],
        ['the answer is old', () => {}, {'openid.response_nonce': '2026-11-26T11:50:00Zabc'}],
    ])('refuses the login when %s', async (reason, setup, overrides) => {
        setup();
        const agent = request.agent(app);
        const res = await signIn(agent, overrides);
        expect(res.headers.location).toBe('/?signin=failed');
        await agent.get('/api/me').expect(401);
        expect(await db.selectFrom('users').selectAll().execute()).toEqual([]);
    });

    it('refuses an answer without the login cookie (state)', async () => {
        const start = await request(app).get('/api/auth/steam').expect(302);
        const returnUrl = new URL(new URL(start.headers.location!).searchParams.get('openid.return_to')!);
        const res = await request(app).get(`${returnUrl.pathname}${returnUrl.search}`).expect(302);
        expect(res.headers.location).toBe('/?signin=failed');
        expect(steam.verified).toHaveLength(0);
    });
});

describe('session', () => {
    it('ends on logout', async () => {
        const agent = request.agent(app);
        await signIn(agent);
        await agent.post('/api/auth/logout').expect(204);
        await agent.get('/api/me').expect(401);
        expect(await db.selectFrom('sessions').selectAll().execute()).toEqual([]);
    });

    it('ends everywhere at once', async () => {
        const laptop = request.agent(app);
        const phone = request.agent(app);
        await signIn(laptop);
        await signIn(phone);
        await phone.post('/api/auth/logout-everywhere').expect(204);
        await laptop.get('/api/me').expect(401);
        await phone.get('/api/me').expect(401);
        await request(app).post('/api/auth/logout-everywhere').expect(401);
    });

    it('expires after 30 days', async () => {
        const agent = request.agent(app);
        await signIn(agent);
        now = NOW + 31 * 24 * 60 * 60 * 1000;
        await agent.get('/api/me').expect(401);
    });

    it('refuses changes from another site', async () => {
        const agent = request.agent(app);
        await signIn(agent);
        await agent.patch('/api/me').set('Origin', 'https://evil.test').send({is_public: false}).expect(403);
        await agent.patch('/api/me').set('Origin', PUBLIC_URL).send({is_public: false}).expect(204);
    });
});

describe('account', () => {
    it('can make the profile private; then only the owner sees it', async () => {
        const agent = request.agent(app);
        await signIn(agent);
        await agent.patch('/api/me').send({is_public: false}).expect(204);
        await agent.patch('/api/me').send({is_public: 'no'}).expect(400);

        const own = await agent.get(`/api/users/${STEAM_ID}`).expect(200);
        expect(own.body).toMatchObject({is_public: false, is_owner: true});
        await agent.get(`/api/users/${STEAM_ID}/wins`).expect(200);
        await request(app).get(`/api/users/${STEAM_ID}`).expect(404);
        await request(app).get(`/api/users/${STEAM_ID}/statistics/weekly`).expect(404);
    });

    it('can pick where statuses come from; that queues a status sync (no steamgifts)', async () => {
        const agent = request.agent(app);
        await signIn(agent);
        queue.jobs.length = 0;
        await agent.patch('/api/me').send({status_source: 'blaeo'}).expect(204);
        await agent.patch('/api/me').send({status_source: 'somewhere'}).expect(400);
        await agent.patch('/api/me').send({}).expect(400);
        expect((await agent.get('/api/me').expect(200)).body).toMatchObject({status_source: 'blaeo', status_source_chosen: true});
        expect(queue.jobs).toEqual([{task: 'sync-statuses', payload: {userId: 1}, options: {jobKey: 'sync-statuses:1', maxAttempts: 1}}]);
    });

    it('suggests a status source by the accounts found', async () => {
        const agent = request.agent(app);
        await signIn(agent);
        expect((await agent.get('/api/me/status-sources').expect(200)).body)
            .toEqual({steamlib: 'unavailable', blaeo: 'not_found', suggested: 'none'});
        blaeoAccounts.set(STEAM_ID, true);
        expect((await agent.get('/api/me/status-sources').expect(200)).body)
            .toEqual({steamlib: 'unavailable', blaeo: 'found', suggested: 'blaeo'});
        blaeoAccounts.set(STEAM_ID, new Error('BLAEO returned HTTP 502'));
        expect((await agent.get('/api/me/status-sources').expect(200)).body)
            .toEqual({steamlib: 'unavailable', blaeo: 'unknown', suggested: 'none'});
        await request(app).get('/api/me/status-sources').expect(401);
    });

    it('can be deleted, with everything of the user', async () => {
        const agent = request.agent(app);
        await signIn(agent);
        await agent.delete('/api/me').expect(204);
        await agent.get('/api/me').expect(401);
        expect(await db.selectFrom('users').selectAll().execute()).toEqual([]);
        expect(await db.selectFrom('sessions').selectAll().execute()).toEqual([]);
    });

    it('needs a login', async () => {
        await request(app).get('/api/me').expect(401);
        await request(app).patch('/api/me').send({is_public: false}).expect(401);
        await request(app).delete('/api/me').expect(401);
    });
});

describe('safeReturnTo', () => {
    it.each([
        ['/u/1?x=1#y', '/u/1?x=1#y'],
        ['//evil.test/x', '/'],
        ['https://evil.test/', '/'],
        ['/\\evil.test', '/'],
        ['/api/me', '/'],
        [undefined, '/'],
    ])('%s -> %s', (value, expected) => {
        expect(safeReturnTo(value, PUBLIC_URL)).toBe(expected);
    });
});
