import type {PeriodName} from '../api-types.ts';
import type {Database} from '../db/database.ts';
import {computeStatistics, dayjs, PERIODS, periodEnd, periodStart, winsBetween} from '../statistics.ts';

// how many of the most recent stored periods get their wins recounted (wins can show up late)
const RECENT: Record<PeriodName, number> = {weekly: 5, monthly: 1, yearly: 1};

// stores the statistics of the previous (finished) period for every user that has wins
export async function storeStatistics(db: Database, name: PeriodName, now = dayjs.utc()): Promise<{date: string; stored: number}> {
    const period = PERIODS[name];
    const start = periodStart(period, now.subtract(...period.length));
    const users = await db.selectFrom('users').select('id').where('sg_state', '=', 'linked').execute();
    let stored = 0;
    for (const user of users) {
        const row = await computeStatistics(db, user.id, period, start);
        const result = await db.insertInto('statistics')
            .values({user_id: user.id, period: name, ...row})
            .onConflict((oc) => oc.doNothing()) // already stored
            .executeTakeFirst();
        stored += Number(result.numInsertedOrUpdatedRows ?? 0);
    }
    return {date: start.format('YYYY-MM-DD'), stored};
}

export async function fixWins(db: Database, name: PeriodName): Promise<void> {
    const period = PERIODS[name];
    const users = await db.selectFrom('users').select('id').where('sg_state', '=', 'linked').execute();
    for (const user of users) {
        const rows = await db.selectFrom('statistics').select('statistics_date')
            .where('user_id', '=', user.id).where('period', '=', name)
            .orderBy('statistics_date', 'desc').limit(RECENT[name])
            .execute();
        for (const row of rows) {
            const start = dayjs.utc(row.statistics_date);
            await db.updateTable('statistics')
                .set({win: await winsBetween(db, user.id, start, periodEnd(period, start))})
                .where('user_id', '=', user.id).where('period', '=', name).where('statistics_date', '=', row.statistics_date)
                .execute();
        }
    }
}
