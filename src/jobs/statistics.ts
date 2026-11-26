// Stores every user's statistics of the previous, finished week, month or year.
// usage: node dist/jobs/statistics.js weekly|monthly|yearly
import {storeStatistics} from '../sync/statistics.ts';
import {periodArgument, run} from './run.ts';

const period = periodArgument('statistics');

await run(`statistics-${period}`, async (db) => {
    const {date, stored} = await storeStatistics(db, period);
    console.log(`stored ${period} statistics of ${date} for ${stored} users`);
});
