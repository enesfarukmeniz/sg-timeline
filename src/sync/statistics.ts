import {dayjs} from '../dates.ts';
import type {Database} from '../db/database.ts';
import type {PeriodName} from '../shared/api.ts';
import {computeStatistics, PERIODS, periodEnd, periodStart, winsBetween} from '../statistics.ts';

// how many of the latest stored periods get their wins recounted (wins can show up late)
const RECOUNT: Record<PeriodName, number> = {weekly: 5, monthly: 1, yearly: 1};

const linkedUsers = (db: Database) => db.selectFrom('users').select('id').where('sg_state', '=', 'linked').execute();

// the statistics of the previous, finished period of every user; returns how many were stored
export async function storeStatistics(db: Database, name: PeriodName, now = dayjs.utc()): Promise<{date: string; stored: number}> {
    const period = PERIODS[name];
    const start = periodStart(period, now.subtract(...period.length));
    let stored = 0;
    for (const user of await linkedUsers(db)) {
        const row = await computeStatistics(db, user.id, period, start);
        const result = await db.insertInto('statistics')
            .values({user_id: user.id, period: name, ...row})
            .onConflict((oc) => oc.doNothing())
            .executeTakeFirst();
        stored += Number(result.numInsertedOrUpdatedRows ?? 0);
    }
    return {date: start.format('YYYY-MM-DD'), stored};
}

export async function fixWins(db: Database, name: PeriodName): Promise<void> {
    const period = PERIODS[name];
    for (const user of await linkedUsers(db)) {
        const rows = await db.selectFrom('statistics').select('statistics_date')
            .where('user_id', '=', user.id)
            .where('period', '=', name)
            .orderBy('statistics_date', 'desc')
            .limit(RECOUNT[name])
            .execute();
        for (const {statistics_date: date} of rows) {
            const start = dayjs.utc(date);
            await db.updateTable('statistics')
                .set({win: await winsBetween(db, user.id, start, periodEnd(period, start))})
                .where('user_id', '=', user.id)
                .where('period', '=', name)
                .where('statistics_date', '=', date)
                .execute();
        }
    }
}
