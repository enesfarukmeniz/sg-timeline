import type {ManipulateType, OpUnitType} from 'dayjs';
import {sql} from 'kysely';

import {type Dayjs, dayjs} from './dates.ts';
import type {Database} from './db/database.ts';
import {GAME_STATUSES, type GameStatus, type PeriodName, type StatisticsRow} from './shared/api.ts';

export interface Period {
    unit: OpUnitType | 'isoWeek';
    length: [number, ManipulateType];
    trunc: 'week' | 'month' | 'year'; // PostgreSQL's date_trunc for the same start
}

// all in UTC: weeks start on Monday (ISO), months on the 1st, years on January 1st
export const PERIODS: Record<PeriodName, Period> = {
    weekly: {unit: 'isoWeek', length: [7, 'day'], trunc: 'week'},
    monthly: {unit: 'month', length: [1, 'month'], trunc: 'month'},
    yearly: {unit: 'year', length: [1, 'year'], trunc: 'year'},
};

export function periodStart(period: Period, date: Dayjs = dayjs.utc()): Dayjs {
    return dayjs.utc(date).startOf(period.unit as OpUnitType);
}

export function periodEnd(period: Period, start: Dayjs): Dayjs {
    return start.add(...period.length);
}

// the wins of a user that count: DLC wins are stored, but never shown or counted
export function countedWins(db: Database, userId: number) {
    return db.selectFrom('user_wins as w')
        .innerJoin('giveaways as g', 'g.code', 'w.giveaway_code')
        .innerJoin('steam_items as i', (join) =>
            join.onRef('i.kind', '=', 'g.item_kind').onRef('i.steam_id', '=', 'g.item_steam_id'))
        .where('w.user_id', '=', userId)
        .where('i.is_dlc', '=', false);
}

// statuses of the counted wins (a game won twice counts twice; a package counts its games' most
// common status); unknown statuses are left out
export async function statusCounts(db: Database, userId: number): Promise<Record<GameStatus, number>> {
    const rows = await countedWins(db, userId)
        .innerJoin('user_item_statuses as ug', (join) => join.onRef('ug.user_id', '=', 'w.user_id')
            .onRef('ug.item_kind', '=', 'i.kind').onRef('ug.item_steam_id', '=', 'i.steam_id'))
        .select((eb) => ['ug.status', eb.fn.countAll<number>().as('count')])
        .groupBy('ug.status')
        .execute();
    const counts = Object.fromEntries(GAME_STATUSES.map((status) => [status, 0])) as Record<GameStatus, number>;
    for (const row of rows) {
        counts[row.status] = row.count;
    }
    return counts;
}

// wins from start up to (not including) end
export async function winsBetween(db: Database, userId: number, start: Dayjs, end: Dayjs): Promise<number> {
    const row = await countedWins(db, userId)
        .where('g.ended_at', '>=', start.toDate())
        .where('g.ended_at', '<', end.toDate())
        .select((eb) => eb.fn.countAll<number>().as('count'))
        .executeTakeFirstOrThrow();
    return row.count;
}

// wins per period start ('YYYY-MM-DD'), for the periods with any
export async function winsPerPeriod(db: Database, userId: number, period: Period): Promise<Map<string, number>> {
    // a literal (one of three fixed units), so SELECT and GROUP BY are the same expression
    const start = sql<string>`to_char(date_trunc(${sql.lit(period.trunc)}, g.ended_at AT TIME ZONE 'UTC'), 'YYYY-MM-DD')`;
    const rows = await countedWins(db, userId)
        .select((eb) => [start.as('start'), eb.fn.countAll<number>().as('wins')])
        .groupBy(start)
        .execute();
    return new Map(rows.map((row) => [row.start, row.wins]));
}

export async function computeStatistics(db: Database, userId: number, period: Period, start: Dayjs): Promise<StatisticsRow> {
    return {
        statistics_date: start.format('YYYY-MM-DD'),
        win: await winsBetween(db, userId, start, periodEnd(period, start)),
        ...await statusCounts(db, userId),
    };
}
