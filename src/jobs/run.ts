import {loadConfig, type Config} from '../config.ts';
import {createDatabase, type Database} from '../db/database.ts';
import {PERIOD_NAMES, type PeriodName} from '../shared/api.ts';

// for the manual jobs: logs the start, closes the database, exits non-zero on failure
export async function run(name: string, main: (db: Database, config: Config) => Promise<void>): Promise<void> {
    console.log(name, new Date());
    const config = loadConfig();
    const db = createDatabase(config.DATABASE_URL);
    try {
        await main(db, config);
    } catch (error) {
        console.error(name, 'failed:', error);
        process.exitCode = 1;
    } finally {
        await db.destroy();
    }
}

export function periodArgument(script: string): PeriodName {
    const name = process.argv[2];
    const period = PERIOD_NAMES.find((period) => period === name);
    if (!period) {
        console.error(`usage: ${script} ${PERIOD_NAMES.join('|')}`);
        process.exit(2);
    }
    return period;
}
