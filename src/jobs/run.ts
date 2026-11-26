import {loadConfig, type Config} from '../config.ts';
import {createDatabase, type Database} from '../db/database.ts';

// Shared wrapper for the cron jobs: log start, close the database, exit non-zero on failure.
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


