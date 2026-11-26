// Recounts the wins of every user's latest stored periods.
// usage: node dist/jobs/win-fixer.js weekly|monthly|yearly
import {fixWins} from '../sync/statistics.ts';
import {periodArgument, run} from './run.ts';

const period = periodArgument('win-fixer');

await run(`win-fixer-${period}`, async (db) => {
    await fixWins(db, period);
});
