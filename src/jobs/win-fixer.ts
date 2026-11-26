// Recounts the wins of every user's most recent stored periods.
// usage: node src/jobs/win-fixer.ts weekly|monthly|yearly
import {PERIOD_NAMES, type PeriodName} from '../api-types.ts';
import {fixWins} from '../sync/statistics-jobs.ts';
import {run} from './run.ts';

const name = process.argv[2] as PeriodName;

await run(`win-fixer-${name}`, async (db) => {
    if (!PERIOD_NAMES.includes(name)) {
        throw new Error(`usage: win-fixer.ts ${PERIOD_NAMES.join('|')}`);
    }
    await fixWins(db, name);
});
