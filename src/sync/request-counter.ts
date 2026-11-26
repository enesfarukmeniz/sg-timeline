import {sql} from 'kysely';

import type {Database} from '../db/database.ts';

// one more steamgifts request today (UTC)
export async function countSteamgiftsRequest(db: Database): Promise<void> {
    await db.insertInto('steamgifts_requests')
        .values({day: sql<string>`(now() AT TIME ZONE 'UTC')::date`, requests: 1})
        .onConflict((oc) => oc.column('day').doUpdateSet((eb) => ({requests: eb('steamgifts_requests.requests', '+', 1)})))
        .execute();
}
