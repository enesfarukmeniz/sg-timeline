import dayjs, {type Dayjs, type ManipulateType, type OpUnitType} from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek.js';
import utc from 'dayjs/plugin/utc.js';
import {sql} from 'kysely';

import {GAME_STATUSES, type GameStatus, type PeriodName, type StatisticsRow} from './api-types.ts';
import type {Database} from './db/database.ts';

dayjs.extend(utc);
dayjs.extend(isoWeek);

export {dayjs};

interface Period {
    unit: OpUnitType | 'isoWeek';
    length: [number, ManipulateType];
}

// weekly periods start on Monday (ISO week), monthly on the 1st, yearly on January 1st; all in UTC
export const PERIODS: Record<PeriodName, Period> = {
    weekly: {unit: 'isoWeek', length: [7, 'day']},
    monthly: {unit: 'month', length: [1, 'month']},
    yearly: {unit: 'year', length: [1, 'year']},
};

export function periodStart(period: Period, date: Dayjs = dayjs.utc()): Dayjs {
    return dayjs.utc(date).startOf(period.unit as OpUnitType);
}

export function periodEnd(period: Period, start: Dayjs): Dayjs {
    return start.add(...period.length);
}

// Wins of a user that count: DLCs are stored as wins but never shown or counted.
export function countedWins(db: Database, userId: number) {
    return db
        .selectFrom('user_wins as w')
        .innerJoin('giveaways as g', 'g.code', 'w.giveaway_code')
        .innerJoin('steam_items as i', (join) =>
            join.onRef('i.kind', '=', 'g.item_kind').onRef('i.steam_id', '=', 'g.item_steam_id'))
        .where('w.user_id', '=', userId)
        .where('i.is_dlc', '=', false);
}

// status of every counted win (a game won twice counts twice); unknown statuses are left out
export async function statusCounts(db: Database, userId: number): Promise<Record<GameStatus, number>> {
    const rows = await countedWins(db, userId)
        .innerJoin('user_games as ug', (join) =>
            join.onRef('ug.user_id', '=', 'w.user_id').onRef('ug.app_id', '=', 'i.app_id'))
        .select(['ug.status', sql<number>`count(*)::int`.as('count')])
        .groupBy('ug.status')
        .execute();
    const counts = Object.fromEntries(GAME_STATUSES.map((status) => [status, 0])) as Record<GameStatus, number>;
    for (const row of rows) {
        counts[row.status as GameStatus] = row.count;
    }
    return counts;
}

export async function winsBetween(db: Database, userId: number, start: Dayjs, end: Dayjs): Promise<number> {
    const row = await countedWins(db, userId)
        .where('g.ended_at', '>=', start.toDate())
        .where('g.ended_at', '<=', end.toDate())
        .select(sql<number>`count(*)::int`.as('count'))
        .executeTakeFirstOrThrow();
    return row.count;
}

export async function computeStatistics(db: Database, userId: number, period: Period, start: Dayjs): Promise<StatisticsRow> {
    return {
        statistics_date: start.format('YYYY-MM-DD'),
        win: await winsBetween(db, userId, start, periodEnd(period, start)),
        ...await statusCounts(db, userId),
    };
}
