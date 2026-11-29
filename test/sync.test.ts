import {sql} from 'kysely';
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';

import {type ParsedGiveaway, type ParsedPage, type SteamgiftsClient, SteamgiftsHttpError} from '../src/clients/steamgifts.ts';
import {checkDlcs} from '../src/sync/dlcs.ts';
import {codeFor, syncSteamgifts} from '../src/sync/steamgifts.ts';
import type {BlaeoClient, BlaeoGame} from '../src/clients/blaeo.ts';
import {createSteamlibDatabase, type SteamlibDatabase} from '../src/clients/steamlib.ts';
import {checkStatusSources, syncStatuses} from '../src/sync/statuses.ts';
import {createTaskList} from '../src/worker/tasks.ts';
import {TEST_DATABASE_URL, testDatabase, truncateAll} from './db.ts';
import {jobRecorder} from './fake-steam.ts';

const db = testDatabase();

function giveaway(code: string, steamId: number, endedAt: string, kind: 'app' | 'sub' = 'app'): ParsedGiveaway {
    return {
        code,
        url: `https://www.steamgifts.com/giveaway/${code}/x`,
        item: {kind, steam_id: steamId, name: `Game ${steamId}`, image_url: null, store_url: `https://store/${kind}/${steamId}`},
        creator_name: 'giver',
        creator_profile_url: 'https://www.steamgifts.com/user/giver',
        creator_image_url: null,
        level: 0,
        types: ['public'],
        ended_at: new Date(endedAt),
    };
}

// steamgifts stand-in: won pages (newest first, 2 per page) per username, and accounts per steam id
function fakeSteamgifts(accounts: Record<string, string>, wins: Record<string, ParsedGiveaway[]>) {
    const requests: string[] = [];
    const client: SteamgiftsClient = {
        async findUsername(steamId) {
            requests.push(`go/user/${steamId}`);
            return accounts[steamId] ?? null;
        },
        async fetchWonPage(username, page): Promise<ParsedPage> {
            requests.push(`${username}/won/${page}`);
            const all = wins[username];
            if (!all) {
                throw new SteamgiftsHttpError(404, `no steamgifts user ${username}`);
            }
            return {giveaways: all.slice((page - 1) * 2, page * 2), hasNextPage: all.length > page * 2};
        },
    };
    return {client, requests};
}

const DLC_APPS = new Set([99]);
const isDlc = async (appId: number) => DLC_APPS.has(appId);
const deps = (client: SteamgiftsClient) => ({db, steamgifts: client, isDlc, delayMs: 0, log: () => {}});
const dlcDeps = {db, isDlc, log: () => {}, delayMs: 0};

const ALICE = '76561198000000001';
const BOB = '76561198000000002';

beforeEach(async () => {
    await truncateAll(db);
    await db.insertInto('users').values([
        {id: 1, steam_id: ALICE, display_name: 'alice'},
        {id: 2, steam_id: BOB, display_name: 'bob'},
    ]).execute();
});

afterAll(() => db.destroy());

describe('syncSteamgifts', () => {
    const aliceWins = [
        giveaway('G5', 5, '2026-11-20T10:00:00Z'),
        giveaway('D99', 99, '2026-11-10T10:00:00Z'), // a DLC
        giveaway('G3', 3, '2026-10-01T10:00:00Z', 'sub'),
        giveaway('G1', 1, '2026-01-01T10:00:00Z'),
    ];

    it('links the account and reads every page on the first sync', async () => {
        const sg = fakeSteamgifts({[ALICE]: 'alice'}, {alice: aliceWins});
        expect(await syncSteamgifts(deps(sg.client), 1)).toEqual({state: 'linked', username: 'alice', added: 4});
        expect(sg.requests).toEqual([`go/user/${ALICE}`, 'alice/won/1', 'alice/won/2']);

        const user = await db.selectFrom('users').selectAll().where('id', '=', 1).executeTakeFirstOrThrow();
        expect(user).toMatchObject({sg_state: 'linked', sg_username: 'alice'});
        expect(user.crawled_at).not.toBeNull();
        const items = () => db.selectFrom('steam_items').select(['kind', 'steam_id', 'is_dlc', (eb) => eb('dlc_checked_at', 'is not', null).as('checked')])
            .orderBy('steam_id').execute();
        // apps wait for the DLC check, packages never need one
        expect(await items()).toEqual([
            {kind: 'app', steam_id: 1, is_dlc: false, checked: false},
            {kind: 'sub', steam_id: 3, is_dlc: false, checked: true},
            {kind: 'app', steam_id: 5, is_dlc: false, checked: false},
            {kind: 'app', steam_id: 99, is_dlc: false, checked: false},
        ]);
        expect(await checkDlcs(dlcDeps)).toEqual({checked: 3, dlcs: 1, pending: 0, failed: false});
        expect(await items()).toEqual([
            {kind: 'app', steam_id: 1, is_dlc: false, checked: true},
            {kind: 'sub', steam_id: 3, is_dlc: false, checked: true},
            {kind: 'app', steam_id: 5, is_dlc: false, checked: true},
            {kind: 'app', steam_id: 99, is_dlc: true, checked: true},
        ]);
        expect(await db.selectFrom('user_wins').select('giveaway_code').where('user_id', '=', 1).orderBy('giveaway_code').execute())
            .toEqual([{giveaway_code: 'D99'}, {giveaway_code: 'G1'}, {giveaway_code: 'G3'}, {giveaway_code: 'G5'}]);
    });

    it('later reads only until a page has nothing new', async () => {
        const wins = {alice: [...aliceWins]};
        const sg = fakeSteamgifts({[ALICE]: 'alice'}, wins);
        await syncSteamgifts(deps(sg.client), 1);

        sg.requests.length = 0;
        expect(await syncSteamgifts(deps(sg.client), 1)).toMatchObject({added: 0});
        expect(sg.requests).toEqual(['alice/won/1']);

        // two new wins push the list down: page 1 is all new, page 2 has one new one
        wins.alice.unshift(giveaway('G7', 7, '2026-11-25T10:00:00Z'), giveaway('G6', 6, '2026-11-24T10:00:00Z'),
            giveaway('G8', 8, '2026-11-23T10:00:00Z'));
        sg.requests.length = 0;
        expect(await syncSteamgifts(deps(sg.client), 1)).toMatchObject({added: 3});
        expect(sg.requests).toEqual(['alice/won/1', 'alice/won/2', 'alice/won/3']);
    });

    it('recognises wins whose link is hidden, and gives them a code shared by all winners', async () => {
        const hidden = {...giveaway('ignored', 42, '2026-06-01T10:00:00Z'), code: null, url: null};
        const sg = fakeSteamgifts({[ALICE]: 'alice', [BOB]: 'bob'}, {alice: [hidden, ...aliceWins], bob: [hidden]});
        await syncSteamgifts(deps(sg.client), 1);
        await syncSteamgifts(deps(sg.client), 2);
        const hiddenRows = await db.selectFrom('giveaways').select(['code', 'url']).where('item_steam_id', '=', 42).execute();
        expect(hiddenRows).toEqual([{code: expect.stringMatching(/^x-[0-9a-f]{12}$/), url: null}]);
        expect(await db.selectFrom('user_wins').select('user_id').where('giveaway_code', '=', hiddenRows[0]!.code).orderBy('user_id').execute())
            .toEqual([{user_id: 1}, {user_id: 2}]);

        // stored earlier with its link: the same win as the row without one
        await db.updateTable('users').set({crawled_at: null}).where('id', '=', 1).execute();
        const linked = giveaway('REAL1', 5, '2026-11-20T10:00:00Z');
        const known = {...linked, code: null, url: null};
        const sg2 = fakeSteamgifts({}, {alice: [known]});
        expect(await syncSteamgifts(deps(sg2.client), 1)).toMatchObject({added: 0});
    });

    it('keeps no code or link of invite-only giveaways', async () => {
        const inviteOnly = {...giveaway('SECRET', 77, '2026-05-01T10:00:00Z'), types: ['private']};
        const sg = fakeSteamgifts({[ALICE]: 'alice'}, {alice: [inviteOnly]});
        await syncSteamgifts(deps(sg.client), 1);
        const rows = await db.selectFrom('giveaways').select(['code', 'url']).execute();
        expect(rows).toEqual([{code: codeFor({...inviteOnly, code: null, url: null}), url: null}]);
        expect(rows[0]!.code).not.toContain('SECRET');
    });

    describe('when the stored username no longer works (404)', () => {
        beforeEach(async () => {
            await db.updateTable('users').set({sg_state: 'linked', sg_username: 'oldname', crawled_at: new Date()})
                .where('id', '=', 1).execute();
        });

        it('looks the account up once and reads the renamed one', async () => {
            const sg = fakeSteamgifts({[ALICE]: 'newname'}, {newname: [giveaway('G5', 5, '2026-11-20T10:00:00Z')]});
            expect(await syncSteamgifts(deps(sg.client), 1)).toEqual({state: 'linked', username: 'newname', added: 1});
            expect(sg.requests).toEqual(['oldname/won/1', `go/user/${ALICE}`, 'newname/won/1']);
            expect(await db.selectFrom('users').select('sg_username').where('id', '=', 1).executeTakeFirstOrThrow())
                .toEqual({sg_username: 'newname'});
        });

        it('marks the account gone after one lookup', async () => {
            const sg = fakeSteamgifts({}, {});
            expect(await syncSteamgifts(deps(sg.client), 1)).toEqual({state: 'not_found'});
            expect(sg.requests).toEqual(['oldname/won/1', `go/user/${ALICE}`]);
        });

        it('gives up when the name is the same: one lookup, no retry', async () => {
            const sg = fakeSteamgifts({[ALICE]: 'oldname'}, {});
            await expect(syncSteamgifts(deps(sg.client), 1)).rejects.toThrow(SteamgiftsHttpError);
            expect(sg.requests).toEqual(['oldname/won/1', `go/user/${ALICE}`]);
        });

        it('looks up only once even if the new name fails too', async () => {
            const sg = fakeSteamgifts({[ALICE]: 'newname'}, {});
            await expect(syncSteamgifts(deps(sg.client), 1)).rejects.toThrow(SteamgiftsHttpError);
            expect(sg.requests).toEqual(['oldname/won/1', `go/user/${ALICE}`, 'newname/won/1']);
        });
    });

    it('marks users without a steamgifts account', async () => {
        const sg = fakeSteamgifts({}, {});
        expect(await syncSteamgifts(deps(sg.client), 2)).toEqual({state: 'not_found'});
        expect(await db.selectFrom('users').select('sg_state').where('id', '=', 2).executeTakeFirstOrThrow())
            .toEqual({sg_state: 'not_found'});
    });

    it('stops before the next page when aborted, and continues from there', async () => {
        const wins = [...aliceWins, giveaway('G0', 10, '2025-01-01T10:00:00Z')]; // 3 pages
        const sg = fakeSteamgifts({[ALICE]: 'alice'}, {alice: wins});
        const stop = new AbortController();
        const fetchWonPage = sg.client.fetchWonPage;
        sg.client.fetchWonPage = async (username, page) => {
            stop.abort(); // the worker starts shutting down while page 1 is read
            return fetchWonPage(username, page);
        };
        expect(await syncSteamgifts({...deps(sg.client), signal: stop.signal}, 1))
            .toEqual({state: 'interrupted', username: 'alice', added: 2, nextPage: 2});
        expect(await db.selectFrom('users').select('crawled_at').where('id', '=', 1).executeTakeFirstOrThrow()).toEqual({crawled_at: null});

        sg.client.fetchWonPage = fetchWonPage;
        sg.requests.length = 0;
        expect(await syncSteamgifts(deps(sg.client), 1, 2)).toEqual({state: 'linked', username: 'alice', added: 3});
        expect(sg.requests).toEqual(['alice/won/2', 'alice/won/3']);
    });

    it('shares a giveaway won by several users', async () => {
        const shared = giveaway('MULTI', 5, '2026-11-20T10:00:00Z');
        const sg = fakeSteamgifts({[ALICE]: 'alice', [BOB]: 'bob'}, {alice: [shared], bob: [shared]});
        await syncSteamgifts(deps(sg.client), 1);
        await syncSteamgifts(deps(sg.client), 2);
        expect(await db.selectFrom('giveaways').select('code').execute()).toEqual([{code: 'MULTI'}]);
        expect(await db.selectFrom('user_wins').selectAll().orderBy('user_id').execute())
            .toEqual([{user_id: 1, giveaway_code: 'MULTI'}, {user_id: 2, giveaway_code: 'MULTI'}]);
    });
});

describe('checkDlcs', () => {
    beforeEach(async () => {
        await db.insertInto('steam_items').values([1, 2, 3].map((id) =>
            ({kind: 'app' as const, steam_id: id, app_id: id, name: `App ${id}`, store_url: `https://store/app/${id}`}))).execute();
    });

    it('stops at the first refusal and leaves the rest for the next round', async () => {
        const asked: number[] = [];
        let refuse = true;
        const steam = async (appId: number) => {
            asked.push(appId);
            if (appId === 2 && refuse) {
                throw new Error('steam store returned HTTP 429 for app 2');
            }
            return appId === 3;
        };
        expect(await checkDlcs({...dlcDeps, isDlc: steam})).toEqual({checked: 1, dlcs: 0, pending: 2, failed: true});
        expect(asked).toEqual([1, 2]);

        refuse = false;
        expect(await checkDlcs({...dlcDeps, isDlc: steam})).toEqual({checked: 2, dlcs: 1, pending: 0, failed: false});
        expect(asked).toEqual([1, 2, 2, 3]);
        expect(await db.selectFrom('steam_items').select(['steam_id', 'is_dlc']).where('dlc_checked_at', 'is', null).execute()).toEqual([]);
    });
});

// BLAEO stand-in: games per steam id; no entry means no BLAEO account
function fakeBlaeo(libraries: Record<string, BlaeoGame[]>) {
    const requests: string[] = [];
    const client: BlaeoClient = {
        async fetchGames(steamId) {
            requests.push(steamId);
            return libraries[steamId] ?? null;
        },
    };
    return {client, requests};
}

describe('syncStatuses', () => {
    // a stand-in steamlib database with just the two tables the sync reads
    const NAME = 'sg_timeline_steamlib_test';
    const url = new URL(TEST_DATABASE_URL);
    url.pathname = `/${NAME}`;
    let steamlib: SteamlibDatabase;

    beforeAll(async () => {
        await sql`DROP DATABASE IF EXISTS ${sql.id(NAME)} WITH (FORCE)`.execute(db);
        await sql`CREATE DATABASE ${sql.id(NAME)}`.execute(db);
        steamlib = createSteamlibDatabase(url.toString());
        await sql`CREATE TABLE users (id integer PRIMARY KEY, steam_id text NOT NULL)`.execute(steamlib);
        await sql`CREATE TABLE user_games (user_id integer, app_id integer, status text, playtime_minutes integer)`.execute(steamlib);
        await steamlib.insertInto('users').values({id: 10, steam_id: ALICE}).execute();
        await steamlib.insertInto('user_games').values([
            {user_id: 10, app_id: 5, status: 'FINISHED', playtime_minutes: 120},
            {user_id: 10, app_id: 3, status: 'WONT_PLAY', playtime_minutes: 7},
            {user_id: 10, app_id: 1, status: 'PLAYING', playtime_minutes: 1},
            {user_id: 10, app_id: 99, status: 'PLAYED', playtime_minutes: 50},
            {user_id: 10, app_id: 1234, status: 'PLAYED', playtime_minutes: 9},
        ]).execute();
    });

    afterAll(async () => {
        await steamlib.destroy();
        await sql`DROP DATABASE IF EXISTS ${sql.id(NAME)} WITH (FORCE)`.execute(db);
    });

    it('copies the statuses of won games (not DLCs, not other games)', async () => {
        const sg = fakeSteamgifts({[ALICE]: 'alice'}, {alice: [
            giveaway('G5', 5, '2026-11-20T10:00:00Z'), giveaway('G3', 3, '2026-10-01T10:00:00Z', 'sub'),
            giveaway('G2', 2, '2026-09-01T10:00:00Z'), giveaway('D99', 99, '2026-08-01T10:00:00Z'),
        ]});
        await syncSteamgifts(deps(sg.client), 1);
        await checkDlcs(dlcDeps);
        const sources = {steamlib, blaeo: fakeBlaeo({}).client};

        // the package (sub 3) has no known games yet
        const dry = await syncStatuses(db, sources, 1, {dryRun: true});
        expect(dry).toMatchObject({source: 'steamlib', won: 2, found: 1});
        expect(await db.selectFrom('user_games').selectAll().execute()).toEqual([]);

        await syncStatuses(db, sources, 1);
        expect(await db.selectFrom('user_games').select(['app_id', 'status', 'playtime']).orderBy('app_id').execute()).toEqual([
            {app_id: 5, status: 'beaten', playtime: 120},
        ]);
        expect((await syncStatuses(db, sources, 1)).changed).toEqual([]); // nothing new the second time
    });

    it('gives a package the most common status of its games and their playtime added up', async () => {
        const sg = fakeSteamgifts({[ALICE]: 'alice'}, {alice: [giveaway('G3', 3, '2026-10-01T10:00:00Z', 'sub')]});
        await syncSteamgifts(deps(sg.client), 1);
        await db.insertInto('item_apps').values([3, 1].map((app) => ({item_kind: 'sub' as const, item_steam_id: 3, app_id: app}))).execute();

        // steamlib: app 3 won't play (7 min), app 1 playing (1 min)
        expect(await syncStatuses(db, {steamlib, blaeo: fakeBlaeo({}).client}, 1)).toMatchObject({won: 2, found: 2});
        const status = () => db.selectFrom('user_item_statuses').select(['status', 'playtime'])
            .where('user_id', '=', 1).where('item_kind', '=', 'sub').where('item_steam_id', '=', 3).executeTakeFirst();
        // one each: a tie goes to active over blacklisted
        expect(await status()).toEqual({status: 'active', playtime: 8});

        await db.insertInto('item_apps').values({item_kind: 'sub', item_steam_id: 3, app_id: 5}).execute();
        await db.insertInto('user_games').values({user_id: 1, app_id: 5, status: 'blacklisted', playtime: 2}).execute();
        expect(await status()).toEqual({status: 'blacklisted', playtime: 10});
    });

    it('reads BLAEO when the user picked it: one request, its progress mapped', async () => {
        const sg = fakeSteamgifts({[ALICE]: 'alice'}, {alice: [
            giveaway('G5', 5, '2026-11-20T10:00:00Z'), giveaway('G6', 6, '2026-11-19T10:00:00Z'),
            giveaway('G7', 7, '2026-11-18T10:00:00Z'), giveaway('G8', 8, '2026-11-17T10:00:00Z'),
            giveaway('G9', 9, '2026-11-16T10:00:00Z'),
        ]});
        await syncSteamgifts(deps(sg.client), 1);
        await db.updateTable('users').set({status_source: 'blaeo'}).where('id', '=', 1).execute();
        const blaeo = fakeBlaeo({[ALICE]: [
            {appId: 5, progress: 'completed', playtime: 300},
            {appId: 6, progress: 'wont play', playtime: 3},
            {appId: 7, progress: 'unfinished', playtime: 40},
            {appId: 8, progress: null, playtime: 0}, // uncategorized: backlog
            {appId: 9, progress: 'some new progress', playtime: 0}, // unknown to us: left alone
            {appId: 1234, progress: 'beaten', playtime: 9}, // not won
        ]});

        expect(await syncStatuses(db, {steamlib, blaeo: blaeo.client}, 1)).toMatchObject({source: 'blaeo', won: 5, found: 4});
        expect(blaeo.requests).toEqual([ALICE]);
        expect(await db.selectFrom('user_games').select(['app_id', 'status', 'playtime']).orderBy('app_id').execute()).toEqual([
            {app_id: 5, status: 'beaten', playtime: 300},
            {app_id: 6, status: 'blacklisted', playtime: 3},
            {app_id: 7, status: 'active', playtime: 40},
            {app_id: 8, status: 'backlog', playtime: 0},
        ]);
    });

    it('leaves statuses alone without a BLAEO account, or with the source "none"', async () => {
        const sg = fakeSteamgifts({[ALICE]: 'alice'}, {alice: [giveaway('G5', 5, '2026-11-20T10:00:00Z')]});
        await syncSteamgifts(deps(sg.client), 1);
        await db.insertInto('user_games').values({user_id: 1, app_id: 5, status: 'active', playtime: 1}).execute();
        const blaeo = fakeBlaeo({});

        await db.updateTable('users').set({status_source: 'blaeo'}).where('id', '=', 1).execute();
        expect(await syncStatuses(db, {steamlib, blaeo: blaeo.client}, 1)).toMatchObject({found: 0, changed: [], note: 'no BLAEO account'});

        await db.updateTable('users').set({status_source: 'none'}).where('id', '=', 1).execute();
        expect(await syncStatuses(db, {steamlib, blaeo: blaeo.client}, 1)).toMatchObject({source: 'none', changed: []});
        expect(blaeo.requests).toEqual([ALICE]); // none asks nobody
        expect(await db.selectFrom('user_games').select('status').execute()).toEqual([{status: 'active'}]);
    });

    it('prefers steamlib when the user has an account on both', async () => {
        const blaeo = fakeBlaeo({[ALICE]: [], [BOB]: []}).client;
        expect(await checkStatusSources({steamlib, blaeo}, ALICE)).toEqual({steamlib: 'found', blaeo: 'found', suggested: 'steamlib'});
        expect(await checkStatusSources({steamlib, blaeo}, BOB)).toEqual({steamlib: 'not_found', blaeo: 'found', suggested: 'blaeo'});
    });

    it('leaves users without a steamlib account alone', async () => {
        expect(await syncStatuses(db, {steamlib, blaeo: fakeBlaeo({}).client}, 2)).toEqual({source: 'steamlib', won: 0, found: 0, changed: []});
    });
});

describe('sync-user task', () => {
    it('queues the continuation when the worker stops it, and the DLC check for new wins', async () => {
        const sg = fakeSteamgifts({[ALICE]: 'alice'}, {alice: [giveaway('G5', 5, '2026-11-20T10:00:00Z'), giveaway('G4', 4, '2026-11-19T10:00:00Z'),
            giveaway('G3', 3, '2026-11-18T10:00:00Z')]});
        const queue = jobRecorder();
        const tasks = createTaskList({...deps(sg.client), statusSources: {steamlib: null, blaeo: fakeBlaeo({}).client}});
        const stop = new AbortController();
        const fetchWonPage = sg.client.fetchWonPage;
        sg.client.fetchWonPage = async (username, page) => {
            stop.abort();
            return fetchWonPage(username, page);
        };
        const helpers = {addJob: queue.addJob, logger: {info: () => {}}, abortSignal: stop.signal} as never;
        await tasks['sync-user']!({userId: 1}, helpers);
        expect(queue.jobs.map(({task, payload}) => ({task, payload}))).toEqual([
            {task: 'check-dlcs', payload: {}},
            {task: 'sync-user', payload: {userId: 1, fromPage: 2}},
        ]);
    });
});

describe('nightly-sync task', () => {
    it('queues users that have or may have a steamgifts account', async () => {
        await db.updateTable('users').set({sg_state: 'linked', sg_username: 'alice'}).where('id', '=', 1).execute();
        await db.insertInto('users').values([
            {id: 3, steam_id: '76561198000000003', display_name: 'recent', sg_state: 'not_found', sg_checked_at: new Date()},
            {id: 4, steam_id: '76561198000000004', display_name: 'old', sg_state: 'not_found', sg_checked_at: new Date('2026-01-01')},
        ]).execute();
        const queue = jobRecorder();
        const tasks = createTaskList({...deps(fakeSteamgifts({}, {}).client), statusSources: {steamlib: null, blaeo: fakeBlaeo({}).client}});
        const helpers = {addJob: queue.addJob, logger: {info: () => {}}} as never;
        await tasks['nightly-sync']!({}, helpers);
        expect(queue.jobs.map((job) => job.payload).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))))
            .toEqual([{userId: 1}, {userId: 2}, {userId: 4}]);
    });
});
