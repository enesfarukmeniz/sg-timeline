import {blaeoClient} from '../clients/blaeo.ts';
import {isDlc} from '../clients/steam.ts';
import {countingSteamgiftsClient, steamgiftsClient} from '../clients/steamgifts.ts';
import {createSteamlibDatabase} from '../clients/steamlib.ts';
import type {Config} from '../config.ts';
import type {Database} from '../db/database.ts';
import {countSteamgiftsRequest} from '../sync/request-counter.ts';
import type {TaskDeps} from './tasks.ts';

// the real clients, for the worker and the manual jobs; close() ends the steamlib connection
export function createTaskDeps(db: Database, config: Config): TaskDeps & {close: () => Promise<void>} {
    const steamlib = config.STEAMLIB_DATABASE_URL ? createSteamlibDatabase(config.STEAMLIB_DATABASE_URL) : null;
    if (!steamlib) {
        console.warn('STEAMLIB_DATABASE_URL is not set: statuses of users who picked steamlib are not synced');
    }
    return {
        db,
        steamgifts: countingSteamgiftsClient(steamgiftsClient, () => countSteamgiftsRequest(db)),
        isDlc,
        statusSources: {steamlib, blaeo: blaeoClient},
        delayMs: config.STEAMGIFTS_DELAY_MS,
        close: async () => {
            await steamlib?.destroy();
        },
    };
}
