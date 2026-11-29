import express, {type NextFunction, type Request, type Response} from 'express';
import {z} from 'zod';

import {adminOverview, adminPackages, adminUsers, markPackageDlc, setPackageApps} from '../../admin.ts';
import type {SteamClient} from '../../clients/steam.ts';
import type {Database} from '../../db/database.ts';
import {PERIOD_NAMES} from '../../shared/api.ts';
import {rebuildWins} from '../../sync/statistics.ts';
import {addSyncStatusesJob, type AddJob} from '../../worker/tasks.ts';
import {HttpError, notFound} from '../errors.ts';

const packageUpdate = z.object({app_ids: z.array(z.number().int().positive()).max(50)});

// the admin pages answer 404 to everyone else, as if they didn't exist
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface AdminRouteOptions {
    db: Database;
    adminSteamIds: readonly string[];
    addJob: AddJob;
    steam: SteamClient;
    now: () => number;
    steamStoreDelayMs?: number; // between two name lookups
}

export function adminRoutes({db, adminSteamIds, addJob, steam, now, steamStoreDelayMs = 1500}: AdminRouteOptions) {
    const admins = new Set(adminSteamIds);
    const router = express.Router();
    router.use('/admin', (req: Request, res: Response, next: NextFunction) => {
        if (!req.user || !admins.has(req.user.steam_id)) {
            throw notFound();
        }
        next();
    });
    router.get('/admin/overview', async (req, res) => {
        res.json(await adminOverview(db, now()));
    });
    router.get('/admin/users', async (req, res) => {
        res.json(await adminUsers(db));
    });
    router.get('/admin/packages', async (req, res) => {
        res.json(await adminPackages(db));
    });
    // the games of a package; the statuses of its winners are read again (no steamgifts request)
    router.put('/admin/packages/:steamId', async (req, res) => {
        const body = packageUpdate.safeParse(req.body);
        const steamId = Number(req.params.steamId);
        if (!body.success || !Number.isInteger(steamId)) {
            throw new HttpError(400, 'invalid body');
        }
        // the games' names from the Steam store, a few seconds for a big package
        const apps = [];
        for (const appId of new Set(body.data.app_ids)) {
            if (apps.length) await sleep(steamStoreDelayMs);
            const name = await steam.getAppName(appId).catch(() => null);
            apps.push({app_id: appId, name});
        }
        const winners = await setPackageApps(db, steamId, apps);
        if (!winners) {
            throw notFound();
        }
        for (const userId of winners) {
            await addSyncStatusesJob(addJob, userId).catch((error: Error) => {
                console.error(`could not queue a status sync for user ${userId}: ${error.message}`);
            });
        }
        res.status(204).end();
    });
    // a package holding only DLCs or soundtracks becomes a DLC; its winners' chart history is recounted
    router.post('/admin/packages/:steamId/dlc', async (req, res) => {
        const steamId = Number(req.params.steamId);
        if (!Number.isInteger(steamId)) {
            throw new HttpError(400, 'invalid package');
        }
        const winners = await markPackageDlc(db, steamId);
        if (!winners) {
            throw notFound();
        }
        for (const userId of winners) {
            for (const name of PERIOD_NAMES) {
                await rebuildWins(db, userId, name);
            }
        }
        res.status(204).end();
    });
    return router;
}
