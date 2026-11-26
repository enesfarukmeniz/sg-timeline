// Manual sync, the same work the worker does: steamgifts account, won giveaways and statuses.
// usage: node src/jobs/sync.ts [steamid64]   (no id: every user the nightly sync would take)
// Don't run it while the worker is syncing: steamgifts should see one request stream at a time.
import pg from 'pg';

import {isDlc} from '../steam.ts';
import {countingSteamgiftsClient, steamgiftsClient} from '../steamgifts.ts';
import {countSteamgiftsRequest} from '../sync/request-counter.ts';
import {syncSteamgifts} from '../sync/steamgifts-sync.ts';
import {syncStatuses} from '../sync/steamlib-sync.ts';
import {run} from './run.ts';

const steamId = process.argv[2];

await run('sync', async (db, config) => {
    const users = await db.selectFrom('users').select(['id', 'steam_id'])
        .$if(Boolean(steamId), (qb) => qb.where('steam_id', '=', steamId!))
        .$if(!steamId, (qb) => qb.where('sg_state', 'in', ['linked', 'pending']))
        .orderBy('id').execute();
    if (steamId && !users.length) {
        throw new Error(`no user with steam id ${steamId}`);
    }
    const steamlib = config.STEAMLIB_DATABASE_URL ? new pg.Pool({connectionString: config.STEAMLIB_DATABASE_URL}) : null;
    const log = (message: string) => console.log(`  ${message}`);
    const steamgifts = countingSteamgiftsClient(steamgiftsClient, () => countSteamgiftsRequest(db));
    try {
        for (const user of users) {
            const result = await syncSteamgifts({db, steamgifts, isDlc, delayMs: config.STEAMGIFTS_DELAY_MS, log}, user.id);
            if (result?.state === 'linked' && steamlib) {
                const statuses = await syncStatuses(db, steamlib, user.id);
                log(`${user.steam_id}: ${statuses.inSteamlib} of ${statuses.won} won games in steamlib, ${statuses.changed.length} statuses changed`);
            }
        }
    } finally {
        await steamlib?.end();
    }
});
