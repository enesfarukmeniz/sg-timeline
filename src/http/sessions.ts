import {createHash, randomBytes} from 'node:crypto';
import type {CookieOptions, NextFunction, Request, Response} from 'express';

import type {Database} from '../db/database.ts';
import {HttpError} from './errors.ts';

const SESSION_COOKIE = 'sg_session';
const SESSION_DAYS = 30;
const LAST_SEEN_EVERY_MS = 10 * 60 * 1000; // users.last_seen_at is refreshed at most this often

export interface CurrentUser {
    id: number;
    steam_id: string;
}

declare module 'express-serve-static-core' {
    interface Request {
        user?: CurrentUser;
    }
}

export const cookie = (req: Request, name: string): string | undefined => (req.cookies as Record<string, string | undefined>)[name];

// the browser holds a random token; only its SHA-256 is stored
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

export type Sessions = ReturnType<typeof createSessions>;

export function createSessions(db: Database, cookieOptions: CookieOptions, now: () => number) {
    // sets req.user for a valid, unexpired session
    async function middleware(req: Request, res: Response, next: NextFunction) {
        const token = cookie(req, SESSION_COOKIE);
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

    async function start(res: Response, userId: number) {
        const token = randomBytes(32).toString('base64url');
        const expiresAt = new Date(now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
        await db.insertInto('sessions').values({token_hash: hashToken(token), user_id: userId, expires_at: expiresAt}).execute();
        await db.deleteFrom('sessions').where('user_id', '=', userId).where('expires_at', '<=', new Date(now())).execute();
        res.cookie(SESSION_COOKIE, token, {...cookieOptions, expires: expiresAt});
    }

    async function end(req: Request, res: Response) {
        const token = cookie(req, SESSION_COOKIE);
        if (token) {
            await db.deleteFrom('sessions').where('token_hash', '=', hashToken(token)).execute();
        }
        res.clearCookie(SESSION_COOKIE, cookieOptions);
    }

    // every session of the user, on every device
    async function endAll(res: Response, userId: number) {
        await db.deleteFrom('sessions').where('user_id', '=', userId).execute();
        res.clearCookie(SESSION_COOKIE, cookieOptions);
    }

    return {middleware, start, end, endAll};
}

export function requireUser(req: Request, res: Response, next: NextFunction) {
    if (!req.user) {
        throw new HttpError(401, 'sign in first');
    }
    next();
}

// the signed-in user, in handlers behind requireUser
export function currentUser(req: Request): CurrentUser {
    if (!req.user) {
        throw new HttpError(401, 'sign in first');
    }
    return req.user;
}

// state-changing requests from another site are refused (on top of SameSite=Lax cookies)
export function sameOrigin(publicUrl: string) {
    const origin = new URL(publicUrl).origin;
    return (req: Request, res: Response, next: NextFunction) => {
        const from = req.get('origin');
        if (req.method !== 'GET' && req.method !== 'HEAD' && from && from !== origin) {
            throw new HttpError(403, 'cross-origin request');
        }
        next();
    };
}
