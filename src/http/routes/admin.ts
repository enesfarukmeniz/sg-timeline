import express, {type NextFunction, type Request, type Response} from 'express';

import {adminOverview, adminUsers} from '../../admin.ts';
import type {Database} from '../../db/database.ts';
import {notFound} from '../errors.ts';

// the admin pages answer 404 to everyone else, as if they didn't exist
export function adminRoutes(db: Database, adminSteamIds: readonly string[], now: () => number) {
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
    return router;
}
