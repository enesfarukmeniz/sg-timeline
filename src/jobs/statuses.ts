// Copies game statuses from each user's source (steamlib or BLAEO), as the worker does after every
// sync. No steamgifts request.
// usage: node dist/jobs/statuses.js [steamid64] [--dry-run]
import {describeStatusSync, syncStatuses} from '../sync/statuses.ts';
import {createTaskDeps} from '../worker/deps.ts';
import {run} from './run.ts';

const dryRun = process.argv.includes('--dry-run');
const steamId = process.argv.slice(2).find((arg) => !arg.startsWith('--'));

await run('statuses', async (db, config) => {
    const {statusSources, close} = createTaskDeps(db, config);
    try {
        const users = await db.selectFrom('users').select(['id', 'display_name'])
            .where('sg_state', '=', 'linked')
            .$if(Boolean(steamId), (qb) => qb.where('steam_id', '=', steamId!))
            .execute();
        for (const user of users) {
            const result = await syncStatuses(db, statusSources, user.id, {dryRun});
            console.log(`  ${user.display_name}: ${describeStatusSync(result, dryRun)}`);
            for (const row of result.changed) {
                console.log(`    app ${row.app_id}: ${row.status}, ${row.playtime} min`);
            }
        }
    } finally {
        await close();
    }
});
