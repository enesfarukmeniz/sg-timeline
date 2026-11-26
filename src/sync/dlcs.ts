// Whether won apps are DLCs (DLC wins are stored but never shown or counted). Each app is asked
// once, whoever won it. The Steam store allows about 200 requests per 5 minutes, so the checks are
// paced, and the first failure (usually HTTP 429) ends the round: the rest stay pending for the
// next one.
import type {Database} from '../db/database.ts';
import {sleep} from './sleep.ts';

export const STEAM_STORE_DELAY_MS = 1500;

export interface DlcCheckDeps {
    db: Database;
    isDlc: (appId: number) => Promise<boolean>;
    log: (message: string) => void;
    delayMs?: number;
    signal?: AbortSignal;
}

export interface DlcCheckResult {
    checked: number;
    dlcs: number;
    pending: number; // still unchecked after this round
    failed: boolean;
}

export async function checkDlcs({db, isDlc, log, delayMs = STEAM_STORE_DELAY_MS, signal}: DlcCheckDeps): Promise<DlcCheckResult> {
    const apps = await db.selectFrom('steam_items').select(['steam_id', 'name'])
        .where('kind', '=', 'app')
        .where('dlc_checked_at', 'is', null)
        .orderBy('steam_id')
        .execute();
    let checked = 0;
    let dlcs = 0;
    let failed = false;
    for (const app of apps) {
        if (signal?.aborted) {
            break;
        }
        if (checked > 0) {
            await sleep(delayMs, signal);
        }
        let dlc: boolean;
        try {
            dlc = await isDlc(app.steam_id);
        } catch (error) {
            log(`DLC check stopped at app ${app.steam_id}: ${(error as Error).message}`);
            failed = true;
            break;
        }
        await db.updateTable('steam_items').set({is_dlc: dlc, dlc_checked_at: new Date()})
            .where('kind', '=', 'app').where('steam_id', '=', app.steam_id)
            .execute();
        checked++;
        if (dlc) {
            dlcs++;
            log(`dlc: ${app.name} (${app.steam_id})`);
        }
    }
    return {checked, dlcs, pending: apps.length - checked, failed};
}

export const describeDlcCheck = (result: DlcCheckResult) =>
    `DLC check: ${result.checked} apps checked, ${result.dlcs} DLCs, ${result.pending} pending`;
