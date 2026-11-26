// Copies game statuses from steamlib for every linked user (the worker also does this per sync).
// usage: node src/jobs/steamlib-sync.ts [--dry-run]
import pg from 'pg';

import {syncStatuses} from '../sync/steamlib-sync.ts';
import {run} from './run.ts';

const dryRun = process.argv.includes('--dry-run');

await run('steamlib-sync', async (db, config) => {
    if (!config.STEAMLIB_DATABASE_URL) {
        throw new Error('STEAMLIB_DATABASE_URL is not set');
    }
    const steamlib = new pg.Pool({connectionString: config.STEAMLIB_DATABASE_URL});
    try {
        const users = await db.selectFrom('users').select(['id', 'display_name']).where('sg_state', '=', 'linked').execute();
        for (const user of users) {
            const {won, inSteamlib, changed} = await syncStatuses(db, steamlib, user.id, {dryRun});
            console.log(`  ${user.display_name}: ${inSteamlib} of ${won} won games in steamlib, `
                + `${changed.length} ${dryRun ? 'would change (dry run)' : 'changed'}`);
            for (const row of changed) {
                console.log(`    app ${row.app_id}: ${row.status}, ${row.playtime} min`);
            }
        }
    } finally {
        await steamlib.end();
    }
});
