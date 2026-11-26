import express from 'express';
import {z} from 'zod';

import type {Database} from '../../db/database.ts';
import {type Me, STATUS_SOURCES} from '../../shared/api.ts';
import {addSyncStatusesJob, type AddJob} from '../../worker/tasks.ts';
import {HttpError} from '../errors.ts';
import {currentUser, requireUser, type Sessions} from '../sessions.ts';

const meUpdate = z.object({is_public: z.boolean(), status_source: z.enum(STATUS_SOURCES)})
    .partial().strict()
    .refine((update) => Object.keys(update).length > 0);

export function meRoutes(db: Database, sessions: Sessions, addJob: AddJob, adminSteamIds: readonly string[]) {
    const router = express.Router();
    router.use('/me', requireUser);

    router.get('/me', async (req, res) => {
        const user = await db.selectFrom('users')
            .select(['steam_id', 'display_name', 'avatar_url', 'is_public', 'status_source'])
            .where('id', '=', currentUser(req).id)
            .executeTakeFirstOrThrow();
        const me: Me = {...user, is_admin: adminSteamIds.includes(user.steam_id)};
        res.json(me);
    });

    router.patch('/me', async (req, res) => {
        const update = meUpdate.safeParse(req.body);
        if (!update.success) {
            throw new HttpError(400, 'invalid body');
        }
        const {id} = currentUser(req);
        await db.updateTable('users').set(update.data).where('id', '=', id).execute();
        // statuses from the new source right away (no steamgifts request)
        if (update.data.status_source) {
            await addSyncStatusesJob(addJob, id).catch((error: Error) => {
                console.error(`could not queue a status sync for user ${id}: ${error.message}`);
            });
        }
        res.status(204).end();
    });

    // the account with its wins, statuses and statistics; giveaways are shared and stay
    router.delete('/me', async (req, res) => {
        await db.deleteFrom('users').where('id', '=', currentUser(req).id).execute();
        await sessions.end(req, res);
        res.status(204).end();
    });

    return router;
}
