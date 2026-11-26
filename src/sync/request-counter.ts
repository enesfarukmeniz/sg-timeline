import {utcDay} from '../dates.ts';
import type {Database} from '../db/database.ts';

// one more request to steamgifts today (UTC)
export async function countSteamgiftsRequest(db: Database): Promise<void> {
    await db.insertInto('steamgifts_requests')
        .values({day: utcDay(Date.now()), requests: 1})
        .onConflict((oc) => oc.column('day').doUpdateSet((eb) => ({requests: eb('steamgifts_requests.requests', '+', 1)})))
        .execute();
}
