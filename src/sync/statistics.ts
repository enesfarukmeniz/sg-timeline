import {dayjs} from '../dates.ts';
import type {Database} from '../db/database.ts';
import type {PeriodName} from '../shared/api.ts';
import {computeStatistics, PERIODS, periodStart, winsPerPeriod} from '../statistics.ts';

const linkedUsers = (db: Database) => db.selectFrom('users').select('id').where('sg_state', '=', 'linked').execute();

// The previous, finished period of every user: its wins and the statuses of this moment. A period
// already stored keeps its statuses; one stored by rebuildWins (statuses unknown) gets them now.
export async function storeStatistics(db: Database, name: PeriodName, now = dayjs.utc()): Promise<{date: string; stored: number}> {
    const period = PERIODS[name];
    const start = periodStart(period, now.subtract(...period.length));
    let stored = 0;
    for (const user of await linkedUsers(db)) {
        const row = await computeStatistics(db, user.id, period, start);
        const result = await db.insertInto('statistics')
            .values({user_id: user.id, period: name, ...row})
            .onConflict((oc) => oc.columns(['user_id', 'period', 'statistics_date'])
                .doUpdateSet((eb) => ({
                    win: eb.ref('excluded.win'),
                    beaten: eb.ref('excluded.beaten'),
                    blacklisted: eb.ref('excluded.blacklisted'),
                    backlog: eb.ref('excluded.backlog'),
                    active: eb.ref('excluded.active'),
                }))
                .where('statistics.beaten', 'is', null))
            .executeTakeFirst();
        stored += Number(result.numInsertedOrUpdatedRows ?? 0);
    }
    return {date: start.format('YYYY-MM-DD'), stored};
}

// Every finished period of a user from their first win on, with its wins counted from the giveaway
// dates (wins can show up late). New periods get unknown statuses; stored statuses stay. Periods
// before the first win (it became a DLC) count none. Returns how many rows were added or changed.
export async function rebuildWins(db: Database, userId: number, name: PeriodName, now = dayjs.utc()): Promise<number> {
    const period = PERIODS[name];
    const wins = await winsPerPeriod(db, userId, period);
    const first = [...wins.keys()].sort()[0];
    const emptied = await db.updateTable('statistics').set({win: 0})
        .where('user_id', '=', userId).where('period', '=', name).where('win', '!=', 0)
        .$if(first !== undefined, (qb) => qb.where('statistics_date', '<', first!))
        .executeTakeFirst();
    let changed = Number(emptied.numUpdatedRows);
    if (!first) {
        return changed;
    }
    const current = periodStart(period, now);
    const rows = [];
    for (let start = dayjs.utc(first); start.isBefore(current); start = start.add(...period.length)) {
        const date = start.format('YYYY-MM-DD');
        rows.push({
            user_id: userId, period: name, statistics_date: date, win: wins.get(date) ?? 0,
            beaten: null, blacklisted: null, backlog: null, active: null,
        });
    }
    for (let i = 0; i < rows.length; i += 500) {
        const result = await db.insertInto('statistics')
            .values(rows.slice(i, i + 500))
            .onConflict((oc) => oc.columns(['user_id', 'period', 'statistics_date'])
                .doUpdateSet((eb) => ({win: eb.ref('excluded.win')}))
                .where((eb) => eb('statistics.win', 'is distinct from', eb.ref('excluded.win'))))
            .executeTakeFirst();
        changed += Number(result.numInsertedOrUpdatedRows ?? 0);
    }
    return changed;
}

// rebuildWins for every linked user
export async function fixWins(db: Database, name: PeriodName): Promise<number> {
    let changed = 0;
    for (const user of await linkedUsers(db)) {
        changed += await rebuildWins(db, user.id, name);
    }
    return changed;
}
