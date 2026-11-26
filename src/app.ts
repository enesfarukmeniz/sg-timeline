import cookieParser from 'cookie-parser';
import express, {type NextFunction, type Request, type Response} from 'express';
import {sql} from 'kysely';
import {z} from 'zod';

import {
    PERIOD_NAMES, STATUS_SOURCES, type GameStatus, type Me, type PeriodName, type StatusSource, type StatisticsResponse, type SteamgiftsState,
    type UserProfile, type Win,
} from './api-types.ts';
import {adminRouter} from './admin.ts';
import {createAuth, requireUser} from './auth.ts';
import type {Database} from './db/database.ts';
import type {SteamClient} from './steam.ts';
import {addSyncStatusesJob, type AddJob} from './worker/tasks.ts';
import {computeStatistics, countedWins, PERIODS, periodStart} from './statistics.ts';

const HISTORY_LENGTH = 17;

class NotFound extends Error {}

export interface AppOptions {
    steam: SteamClient;
    addJob: AddJob;
    adminSteamIds?: readonly string[];
    publicUrl: string;
    steamOpenIdUrl: string;
    now?: () => number;
}

const meUpdate = z.object({is_public: z.boolean(), status_source: z.enum(STATUS_SOURCES)})
    .partial().strict()
    .refine((update) => Object.keys(update).length > 0);

export function createApp(db: Database, options: AppOptions): express.Express {
    const app = express();
    const auth = createAuth({db, ...options});
    const api = express.Router();

    api.use(cookieParser(), express.json(), auth.sameOrigin, auth.session);
    api.use((req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        next();
    });
    // for the deploy script and monitoring: the app runs and reaches its database
    api.get('/health', async (req, res) => {
        await sql`SELECT 1`.execute(db);
        res.json({ok: true});
    });

    api.use(auth.router);
    api.use(adminRouter(db, options.adminSteamIds ?? [], options.now ?? Date.now));

    // a profile, if it is public or the signed-in user's own; 404 otherwise
    async function findUser(req: Request, steamId: string) {
        const user = await db
            .selectFrom('users')
            .select(['id', 'steam_id', 'display_name', 'avatar_url', 'sg_username', 'sg_state', 'crawled_at', 'is_public'])
            .where('steam_id', '=', steamId)
            .executeTakeFirst();
        if (!user || (!user.is_public && req.user?.id !== user.id)) {
            throw new NotFound();
        }
        return user;
    }

    api.get('/me', requireUser, async (req, res) => {
        const user = await db.selectFrom('users')
            .select(['steam_id', 'display_name', 'avatar_url', 'is_public', 'status_source'])
            .where('id', '=', req.user!.id)
            .executeTakeFirstOrThrow();
        const me: Me = {
            ...user,
            status_source: user.status_source as StatusSource,
            is_admin: (options.adminSteamIds ?? []).includes(user.steam_id),
        };
        res.json(me);
    });

    api.patch('/me', requireUser, async (req, res) => {
        const update = meUpdate.safeParse(req.body);
        if (!update.success) {
            res.status(400).json({error: 'invalid body'});
            return;
        }
        await db.updateTable('users').set(update.data).where('id', '=', req.user!.id).execute();
        // another status source: read the statuses from it now (no steamgifts request)
        if (update.data.status_source) {
            await addSyncStatusesJob(options.addJob, req.user!.id).catch((error: Error) => {
                console.error(`could not queue a status sync for user ${req.user!.id}: ${error.message}`);
            });
        }
        res.status(204).end();
    });

    // deletes the account with its wins, statuses and statistics (giveaways are shared, they stay)
    api.delete('/me', requireUser, async (req, res) => {
        await db.deleteFrom('users').where('id', '=', req.user!.id).execute();
        await auth.endSession(req, res);
        res.status(204).end();
    });

    api.get('/users/:steamId', async (req, res) => {
        const user = await findUser(req, req.params.steamId);
        const profile: UserProfile = {
            steam_id: user.steam_id,
            display_name: user.display_name,
            avatar_url: user.avatar_url,
            sg_username: user.sg_username,
            sg_state: user.sg_state as SteamgiftsState,
            crawled: user.crawled_at !== null,
            is_public: user.is_public,
            is_owner: req.user?.id === user.id,
        };
        res.json(profile);
    });

    api.get('/users/:steamId/wins', async (req, res) => {
        const user = await findUser(req, req.params.steamId);
        const rows = await countedWins(db, user.id)
            .leftJoin('user_games as ug', (join) =>
                join.onRef('ug.user_id', '=', 'w.user_id').onRef('ug.app_id', '=', 'i.app_id'))
            .select((eb) => [
                'g.code',
                // invite-only giveaways never get a link (they are stored without one anyway)
                eb.case().when(sql<boolean>`'private' = ANY(g.types)`).then(sql<null>`NULL`).else(eb.ref('g.url')).end().as('url'),
                'i.name', 'i.image_url', 'i.store_url', 'g.creator_name', 'g.creator_profile_url',
                'g.creator_image_url', 'g.level', 'g.types', 'g.ended_at', 'ug.status', 'ug.playtime',
            ])
            .orderBy('g.ended_at', 'desc')
            .orderBy('g.code')
            .execute();
        const wins: Win[] = rows.map((row) => ({
            ...row,
            ended_at: row.ended_at.toISOString(),
            status: row.status as GameStatus | null,
        }));
        res.json(wins);
    });

    api.get('/users/:steamId/statistics/:period', async (req, res) => {
        const name = req.params.period as PeriodName;
        if (!PERIOD_NAMES.includes(name)) {
            throw new NotFound();
        }
        const user = await findUser(req, req.params.steamId);
        const history = await db
            .selectFrom('statistics')
            .select(['statistics_date', 'win', 'beaten', 'blacklisted', 'backlog', 'active'])
            .where('user_id', '=', user.id)
            .where('period', '=', name)
            .orderBy('statistics_date', 'desc')
            .limit(HISTORY_LENGTH)
            .execute();
        const period = PERIODS[name];
        const response: StatisticsResponse = {
            current: await computeStatistics(db, user.id, period, periodStart(period)),
            history,
        };
        res.json(response);
    });

    api.use((req, res) => {
        res.status(404).json({error: 'not found'});
    });

    app.use('/api', api);

    app.use((error: unknown, req: Request, res: Response, next: NextFunction) => {
        if (error instanceof NotFound) {
            res.status(404).json({error: 'not found'});
            return;
        }
        console.error(error);
        res.status(500).json({error: 'internal error'});
    });

    return app;
}
