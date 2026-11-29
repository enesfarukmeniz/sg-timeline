import cookieParser from 'cookie-parser';
import express, {type NextFunction, type Request, type Response} from 'express';
import {sql} from 'kysely';

import type {SteamClient} from '../clients/steam.ts';
import type {Database} from '../db/database.ts';
import type {StatusSources} from '../sync/statuses.ts';
import type {AddJob} from '../worker/tasks.ts';
import {HttpError, notFound} from './errors.ts';
import {adminRoutes} from './routes/admin.ts';
import {authRoutes} from './routes/auth.ts';
import {meRoutes} from './routes/me.ts';
import {userRoutes} from './routes/users.ts';
import {createSessions, sameOrigin} from './sessions.ts';

export interface AppOptions {
    steam: SteamClient;
    addJob: AddJob;
    statusSources: StatusSources;
    adminSteamIds?: readonly string[];
    publicUrl: string;
    steamOpenIdUrl: string;
    now?: () => number;
    steamStoreDelayMs?: number; // tests: no pause between Steam store lookups
}

// the API under /api; the frontend is served by src/server.ts
export function createApp(db: Database, options: AppOptions): express.Express {
    const {addJob, statusSources, adminSteamIds = [], publicUrl, now = Date.now} = options;
    const cookieOptions = {httpOnly: true, secure: publicUrl.startsWith('https://'), sameSite: 'lax' as const, path: '/'};
    const sessions = createSessions(db, cookieOptions, now);

    const api = express.Router();
    api.use(cookieParser(), express.json(), sameOrigin(publicUrl), sessions.middleware);
    api.use((req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        next();
    });
    // for the deploy script: the app runs and reaches its database
    api.get('/health', async (req, res) => {
        await sql`SELECT 1`.execute(db);
        res.json({ok: true});
    });
    api.use(authRoutes({...options, db, sessions, cookieOptions, now}));
    api.use(meRoutes({db, sessions, addJob, adminSteamIds, statusSources}));
    api.use(userRoutes(db));
    api.use(adminRoutes({db, adminSteamIds, addJob, steam: options.steam, now, steamStoreDelayMs: options.steamStoreDelayMs}));
    api.use(() => {
        throw notFound();
    });

    const app = express();
    app.use('/api', api);
    app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
        if (error instanceof HttpError) {
            res.status(error.status).json({error: error.message});
            return;
        }
        console.error(error);
        res.status(500).json({error: 'internal error'});
    });
    return app;
}
