// The worker's sync by hand: steamgifts account, won giveaways and statuses.
// usage: node dist/jobs/sync.js [steamid64]   (without an id: everyone the nightly sync takes)
// Not while the worker is syncing: steamgifts should see one request stream at a time.
import {PERIOD_NAMES} from '../shared/api.ts';
import {checkDlcs, describeDlcCheck} from '../sync/dlcs.ts';
import {rebuildWins} from '../sync/statistics.ts';
import {syncSteamgifts} from '../sync/steamgifts.ts';
import {describeStatusSync, syncStatuses} from '../sync/statuses.ts';
import {createTaskDeps} from '../worker/deps.ts';
import {run} from './run.ts';

const steamId = process.argv[2];

await run('sync', async (db, config) => {
    const users = await db.selectFrom('users').select(['id', 'steam_id'])
        .$if(Boolean(steamId), (qb) => qb.where('steam_id', '=', steamId!))
        .$if(!steamId, (qb) => qb.where('sg_state', 'in', ['linked', 'pending']))
        .orderBy('id')
        .execute();
    if (steamId && !users.length) {
        throw new Error(`no user with steam id ${steamId}`);
    }
    const deps = createTaskDeps(db, config);
    const log = (message: string) => console.log(`  ${message}`);
    try {
        for (const user of users) {
            const result = await syncSteamgifts({...deps, log}, user.id);
            if (result?.state === 'linked') {
                log(describeDlcCheck(await checkDlcs({db, isDlc: deps.isDlc, log})));
                for (const name of PERIOD_NAMES) {
                    await rebuildWins(db, user.id, name);
                }
                log(`${user.steam_id}: ${describeStatusSync(await syncStatuses(db, deps.statusSources, user.id))}`);
            }
        }
    } finally {
        await deps.close();
    }
});
