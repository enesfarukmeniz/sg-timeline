import express from 'express';
import {z} from 'zod';

import type {Database} from '../../db/database.ts';
import {type Me, STATUS_SOURCES} from '../../shared/api.ts';
import {checkStatusSources, type StatusSources} from '../../sync/statuses.ts';
import {addSyncStatusesJob, type AddJob} from '../../worker/tasks.ts';
import {HttpError} from '../errors.ts';
import {currentUser, requireUser, type Sessions} from '../sessions.ts';

const meUpdate = z.object({is_public: z.boolean(), status_source: z.enum(STATUS_SOURCES)})
    .partial().strict()
    .refine((update) => Object.keys(update).length > 0);

export interface MeRouteOptions {
    db: Database;
    sessions: Sessions;
    addJob: AddJob;
    adminSteamIds: readonly string[];
    statusSources: StatusSources;
}

export function meRoutes({db, sessions, addJob, adminSteamIds, statusSources}: MeRouteOptions) {
    const router = express.Router();
    router.use('/me', requireUser);

    router.get('/me', async (req, res) => {
        const user = await db.selectFrom('users')
            .select(['steam_id', 'display_name', 'avatar_url', 'is_public', 'status_source', 'status_source_chosen_at'])
            .where('id', '=', currentUser(req).id)
            .executeTakeFirstOrThrow();
        const {status_source_chosen_at: chosenAt, ...rest} = user;
        const me: Me = {...rest, status_source_chosen: chosenAt !== null, is_admin: adminSteamIds.includes(user.steam_id)};
        res.json(me);
    });

    // for the source choice after the first sign-in (asks BLAEO once)
    router.get('/me/status-sources', async (req, res) => {
        res.json(await checkStatusSources(statusSources, currentUser(req).steam_id));
    });

    router.patch('/me', async (req, res) => {
        const update = meUpdate.safeParse(req.body);
        if (!update.success) {
            throw new HttpError(400, 'invalid body');
        }
        const {id} = currentUser(req);
        await db.updateTable('users')
            .set({...update.data, ...(update.data.status_source ? {status_source_chosen_at: new Date()} : {})})
            .where('id', '=', id)
            .execute();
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
