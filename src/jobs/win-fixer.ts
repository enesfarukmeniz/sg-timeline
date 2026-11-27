// Stores every finished period of every user with its wins counted again (statuses stay).
// usage: node dist/jobs/win-fixer.js weekly|monthly|yearly
import {fixWins} from '../sync/statistics.ts';
import {periodArgument, run} from './run.ts';

const period = periodArgument('win-fixer');

await run(`win-fixer-${period}`, async (db) => {
    console.log(`${await fixWins(db, period)} ${period} periods added or recounted`);
});
