// The background worker: syncs new users right after their first login and runs the nightly
// jobs. Installs or upgrades its own `graphile_worker` schema on start.
import {parseCrontab, run} from 'graphile-worker';

import {loadConfig} from './config.ts';
import {createDatabase} from './db/database.ts';
import {createTaskDeps} from './worker/deps.ts';
import {createTaskList, crontab} from './worker/tasks.ts';

const config = loadConfig();
const db = createDatabase(config.DATABASE_URL);
const deps = createTaskDeps(db, config);

const runner = await run({
    connectionString: config.DATABASE_URL,
    concurrency: 2,
    taskList: createTaskList(deps),
    // parsed items always: an empty crontab string would make Graphile look for a crontab file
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
    await runner.stop(); // running jobs finish first
    await deps.close();
    await db.destroy();
    process.exit(0);
}
process.on('SIGTERM', (signal) => void shutdown(signal));
process.on('SIGINT', (signal) => void shutdown(signal));
