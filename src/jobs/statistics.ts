// Stores every user's statistics of the previous (finished) week, month or year.
// usage: node src/jobs/statistics.ts weekly|monthly|yearly
import {PERIOD_NAMES, type PeriodName} from '../api-types.ts';
import {storeStatistics} from '../sync/statistics-jobs.ts';
import {run} from './run.ts';

const name = process.argv[2] as PeriodName;

await run(`statistics-${name}`, async (db) => {
    if (!PERIOD_NAMES.includes(name)) {
        throw new Error(`usage: statistics.ts ${PERIOD_NAMES.join('|')}`);
    }
    const {date, stored} = await storeStatistics(db, name);
    console.log(`stored ${name} statistics of ${date} for ${stored} users`);
});
