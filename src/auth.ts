import {createHash, randomBytes} from 'node:crypto';
import express, {type NextFunction, type Request, type Response} from 'express';

import type {Database} from './db/database.ts';
import type {SteamClient} from './steam.ts';
import {addSyncUserJob, type AddJob} from './worker/tasks.ts';

const SESSION_COOKIE = 'sg_session';
const LOGIN_COOKIE = 'sg_login'; // state and return path while the browser is at Steam
const SESSION_DAYS = 30;
const LOGIN_MINUTES = 10;
const LAST_SEEN_EVERY_MS = 10 * 60 * 1000; // users.last_seen_at is refreshed at most this often

const OPENID_NS = 'http://specs.openid.net/auth/2.0';
const IDENTIFIER_SELECT = 'http://specs.openid.net/auth/2.0/identifier_select';
const CLAIMED_ID = /^https:\/\/steamcommunity\.com\/openid\/id\/(7656119\d{10})$/;
const NONCE_MAX_AGE_MS = 5 * 60 * 1000;
const NONCE_MAX_SKEW_MS = 60 * 1000;
export const RETURN_PATH = '/api/auth/steam/return';

export interface CurrentUser {
    id: number;
    steam_id: string;
}

declare module 'express-serve-static-core' {
    interface Request {
        user?: CurrentUser;
    }
}

export interface AuthOptions {
    db: Database;
    steam: SteamClient;
    addJob: AddJob;
    publicUrl: string;
    steamOpenIdUrl: string;
    now?: () => number;
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

// Only same-origin app paths are allowed as a return target; anything else becomes the start page.
export function safeReturnTo(value: unknown, publicUrl: string): string {
    if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u001f]/.test(value)) {
        return '/';
    }
    try {
        const url = new URL(value, publicUrl);
        if (url.origin !== new URL(publicUrl).origin || url.pathname.startsWith('/api')) {
            return '/';
        }
        return `${url.pathname}${url.search}${url.hash}`;
    } catch {
        return '/';
    }
}

// `2026-11-26T12:00:00Zxyz` -> its timestamp, or NaN
function nonceTime(nonce: string): number {
    const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)/.exec(nonce);
    return match?.[1] ? Date.parse(match[1]) : NaN;
}

export function createAuth({db, steam, addJob, publicUrl, steamOpenIdUrl, now = Date.now}: AuthOptions) {
    const secure = publicUrl.startsWith('https://');
    const cookieOptions = {httpOnly: true, secure, sameSite: 'lax' as const, path: '/'};

    // reads the session cookie; sets req.user for a valid, unexpired session
    async function session(req: Request, res: Response, next: NextFunction) {
        const token = (req.cookies as Record<string, string | undefined>)[SESSION_COOKIE];
        if (token) {
            const row = await db.selectFrom('sessions')
                .innerJoin('users', 'users.id', 'sessions.user_id')
                .select(['users.id', 'users.steam_id', 'users.last_seen_at'])
                .where('sessions.token_hash', '=', hashToken(token))
                .where('sessions.expires_at', '>', new Date(now()))
                .executeTakeFirst();
            if (row) {
                req.user = {id: row.id, steam_id: row.steam_id};
                if (!row.last_seen_at || now() - row.last_seen_at.getTime() > LAST_SEEN_EVERY_MS) {
                    await db.updateTable('users').set({last_seen_at: new Date(now())}).where('id', '=', row.id).execute();
                }
            } else {
                res.clearCookie(SESSION_COOKIE, cookieOptions);
            }
        }
        next();
    }

    // state-changing requests from another site are refused (on top of SameSite=Lax cookies)
    function sameOrigin(req: Request, res: Response, next: NextFunction) {
        const origin = req.get('origin');
        if (req.method !== 'GET' && req.method !== 'HEAD' && origin && origin !== new URL(publicUrl).origin) {
            res.status(403).json({error: 'cross-origin request'});
            return;
        }
        next();
    }

    async function startSession(res: Response, userId: number) {
        const token = randomBytes(32).toString('base64url');
        const expiresAt = new Date(now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
        await db.insertInto('sessions').values({token_hash: hashToken(token), user_id: userId, expires_at: expiresAt}).execute();
        await db.deleteFrom('sessions').where('user_id', '=', userId).where('expires_at', '<=', new Date(now())).execute();
        res.cookie(SESSION_COOKIE, token, {...cookieOptions, expires: expiresAt});
    }

    async function endSession(req: Request, res: Response) {
        const token = (req.cookies as Record<string, string | undefined>)[SESSION_COOKIE];
        if (token) {
            await db.deleteFrom('sessions').where('token_hash', '=', hashToken(token)).execute();
        }
        res.clearCookie(SESSION_COOKIE, cookieOptions);
    }

    // first login creates the user; every login refreshes name and avatar
    async function recordLogin(steamId: string) {
        const summary = await steam.getPlayerSummary(steamId).catch((error) => {
            console.warn(`could not read the steam profile of ${steamId}: ${error.message}`);
            return null;
        });
        const user = await db.insertInto('users')
            .values({steam_id: steamId, display_name: summary?.name ?? steamId, avatar_url: summary?.avatarUrl ?? null,
                last_login_at: new Date(now()), last_seen_at: new Date(now())})
            .onConflict((oc) => oc.column('steam_id').doUpdateSet((eb) => ({
                display_name: summary ? eb.ref('excluded.display_name') : eb.ref('users.display_name'),
                avatar_url: summary ? eb.ref('excluded.avatar_url') : eb.ref('users.avatar_url'),
                last_login_at: eb.ref('excluded.last_login_at'),
                last_seen_at: eb.ref('excluded.last_seen_at'),
            })))
            .returning(['id', 'sg_state', 'crawled_at'])
            .executeTakeFirstOrThrow();

        // a new user (or one whose steamgifts account was not found or not read yet) is synced
        // right away by the worker, instead of waiting for the night
        if (user.sg_state !== 'linked' || !user.crawled_at) {
            await addSyncUserJob(addJob, user.id).catch((error: Error) => {
                console.error(`could not queue a sync for user ${user.id}: ${error.message}`);
            });
        }
        return user.id;
    }

    const router = express.Router();

    // start: remember a random state and where to come back to, then send the browser to Steam
    router.get('/auth/steam', (req, res) => {
        const state = randomBytes(24).toString('base64url');
        const returnTo = safeReturnTo(req.query.returnTo, publicUrl);
        res.cookie(LOGIN_COOKIE, JSON.stringify({state, returnTo}), {...cookieOptions, maxAge: LOGIN_MINUTES * 60 * 1000});

        const url = new URL(steamOpenIdUrl);
        url.search = new URLSearchParams({
            'openid.ns': OPENID_NS,
            'openid.mode': 'checkid_setup',
            'openid.return_to': `${publicUrl}${RETURN_PATH}?state=${state}`,
            'openid.realm': publicUrl,
            'openid.identity': IDENTIFIER_SELECT,
            'openid.claimed_id': IDENTIFIER_SELECT,
        }).toString();
        res.redirect(302, url.toString());
    });

    // return from Steam: accept the answer only if every check passes
    router.get('/auth/steam/return', async (req, res) => {
        let login: {state?: unknown; returnTo?: unknown} | null = null;
        try {
            login = JSON.parse((req.cookies as Record<string, string | undefined>)[LOGIN_COOKIE] ?? 'null');
        } catch {
            // a broken cookie fails the state check below
        }
        res.clearCookie(LOGIN_COOKIE, cookieOptions);
        const returnTo = safeReturnTo(login?.returnTo, publicUrl);
        const params = Object.fromEntries(Object.entries(req.query)
            .filter((entry): entry is [string, string] => entry[0].startsWith('openid.') && typeof entry[1] === 'string'));

        const fail = (reason: string) => {
            console.warn(`steam sign-in rejected: ${reason}`);
            const url = new URL(returnTo, publicUrl);
            url.searchParams.set('signin', 'failed');
            res.redirect(302, `${url.pathname}${url.search}`);
        };

        if (typeof login?.state !== 'string' || req.query.state !== login.state) return fail('login state missing or does not match');
        if (params['openid.mode'] !== 'id_res') return fail(`openid.mode is ${params['openid.mode'] ?? 'missing'}`);
        if (params['openid.return_to'] !== `${publicUrl}${RETURN_PATH}?state=${login.state}`) return fail('openid.return_to is not ours');
        if (params['openid.op_endpoint'] !== steamOpenIdUrl) return fail('openid.op_endpoint is not Steam');
        const steamId = CLAIMED_ID.exec(params['openid.claimed_id'] ?? '')?.[1];
        if (!steamId) return fail('openid.claimed_id is not a Steam identity');
        const issued = nonceTime(params['openid.response_nonce'] ?? '');
        if (!(now() - issued <= NONCE_MAX_AGE_MS && issued - now() <= NONCE_MAX_SKEW_MS)) return fail('openid.response_nonce is too old or invalid');
        if (!(await steam.verifyOpenIdAssertion(params))) return fail('Steam did not confirm the assertion');

        await startSession(res, await recordLogin(steamId));
        res.redirect(302, returnTo === '/' ? `/u/${steamId}` : returnTo);
    });

    router.post('/auth/logout', async (req, res) => {
        await endSession(req, res);
        res.status(204).end();
    });

    // ends every session of the user, on every device
    router.post('/auth/logout-everywhere', requireUser, async (req, res) => {
        await db.deleteFrom('sessions').where('user_id', '=', req.user!.id).execute();
        res.clearCookie(SESSION_COOKIE, cookieOptions);
        res.status(204).end();
    });

    return {session, sameOrigin, router, endSession};
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
    if (!req.user) {
        res.status(401).json({error: 'sign in first'});
        return;
    }
    next();
}
