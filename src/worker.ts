// Background worker: syncs new users right after their first login, runs the nightly jobs.
// Installs / upgrades its own `graphile_worker` schema on start.
import {parseCrontab, run} from 'graphile-worker';
import pg from 'pg';

import {loadConfig} from './config.ts';
import {createDatabase} from './db/database.ts';
import {blaeoClient} from './blaeo.ts';
import {isDlc} from './steam.ts';
import {countingSteamgiftsClient, steamgiftsClient} from './steamgifts.ts';
import {countSteamgiftsRequest} from './sync/request-counter.ts';
import {createTaskList, crontab} from './worker/tasks.ts';

const config = loadConfig();
const db = createDatabase(config.DATABASE_URL);
const steamlib = config.STEAMLIB_DATABASE_URL ? new pg.Pool({connectionString: config.STEAMLIB_DATABASE_URL, max: 2}) : null;
if (!steamlib) {
    console.warn('STEAMLIB_DATABASE_URL is not set: statuses of users who picked steamlib are not synced');
}

const runner = await run({
    connectionString: config.DATABASE_URL,
    concurrency: 2,
    taskList: createTaskList({db, steamgifts: countingSteamgiftsClient(steamgiftsClient, () => countSteamgiftsRequest(db)), isDlc, statusSources: {steamlib, blaeo: blaeoClient}, delayMs: config.STEAMGIFTS_DELAY_MS}),
    // always pass parsed items: an empty crontab string would make Graphile look for a crontab file
    parsedCronItems: parseCrontab(crontab),
    noHandleSignals: true,
});
console.log('sg-timeline worker started');

let stopping = false;
async function shutdown(signal: NodeJS.Signals) {
    if (stopping) return;
    stopping = true;
    console.log(`${signal}: stopping the worker`);
    setTimeout(() => process.exit(1), 30_000).unref();
    await runner.stop(); // lets running jobs finish
    await steamlib?.end();
    await db.destroy();
    process.exit(0);
}
process.on('SIGTERM', (signal) => void shutdown(signal));
process.on('SIGINT', (signal) => void shutdown(signal));
