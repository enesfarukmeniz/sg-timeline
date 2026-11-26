// A user's won giveaways from steamgifts: the account is found once from the steam id, then the
// won pages are read. They are newest first: after the first full read a sync stops at the first
// page without anything new, so a normal night costs one request per user.
import {createHash} from 'node:crypto';

import {type ParsedGiveaway, type SteamgiftsClient, SteamgiftsHttpError} from '../clients/steamgifts.ts';
import type {Database} from '../db/database.ts';
import {sleep} from './sleep.ts';

export interface SteamgiftsSyncDeps {
    db: Database;
    steamgifts: SteamgiftsClient;
    delayMs: number; // between two requests to steamgifts
    log: (message: string) => void;
    // aborted when the worker shuts down: the sync stops before the next page
    signal?: AbortSignal;
}

export type SyncResult =
    | {state: 'not_found'}
    | {state: 'linked'; username: string; added: number}
    // stopped early; a sync from nextPage continues it
    | {state: 'interrupted'; username: string; added: number; nextPage: number};

type CrawlResult = {added: number; nextPage: number | null};

// links the account if needed and reads the won pages, from fromPage when continuing an
// interrupted sync; does nothing for unknown users
export async function syncSteamgifts(deps: SteamgiftsSyncDeps, userId: number, fromPage = 1): Promise<SyncResult | null> {
    const {db, log} = deps;
    const user = await db.selectFrom('users').select(['id', 'steam_id', 'sg_state', 'sg_username', 'crawled_at'])
        .where('id', '=', userId).executeTakeFirst();
    if (!user) {
        return null;
    }
    const lookUp = () => lookUpAccount(deps, user);

    let username = user.sg_state === 'linked' ? user.sg_username : null;
    if (!username) {
        username = await lookUp();
        if (!username) {
            return {state: 'not_found'};
        }
    }

    let result: CrawlResult;
    try {
        result = await crawl(deps, user, username, fromPage);
    } catch (error) {
        // a 404 may mean a renamed account: one more lookup, one more try with the new name
        if (!(error instanceof SteamgiftsHttpError && error.status === 404) || user.sg_state !== 'linked') {
            throw error;
        }
        log(`${username}: won giveaways not found, looking the account up again`);
        const renamed = await lookUp();
        if (!renamed) {
            return {state: 'not_found'};
        }
        if (renamed === username) {
            throw error;
        }
        username = renamed;
        result = await crawl(deps, user, username, 1);
    }
    const {added, nextPage} = result;
    if (nextPage !== null) {
        log(`${username}: ${added} new wins, interrupted before page ${nextPage}`);
        return {state: 'interrupted', username, added, nextPage};
    }
    await db.updateTable('users').set({crawled_at: new Date()}).where('id', '=', user.id).execute();
    log(`${username}: ${added} new wins`);
    return {state: 'linked', username, added};
}

// one request; stores whether the account exists and its name
async function lookUpAccount({db, steamgifts, log, delayMs, signal}: SteamgiftsSyncDeps, user: {id: number; steam_id: string}) {
    const username = await steamgifts.findUsername(user.steam_id);
    await db.updateTable('users')
        .set({sg_username: username, sg_state: username ? 'linked' : 'not_found', sg_checked_at: new Date()})
        .where('id', '=', user.id)
        .execute();
    log(`${user.steam_id}: ${username ? `steamgifts user ${username}` : 'no steamgifts account'}`);
    await sleep(delayMs, signal);
    return username;
}

// reads the won pages; nextPage is where an aborted crawl stopped
async function crawl(deps: SteamgiftsSyncDeps, user: {id: number; crawled_at: Date | null}, username: string, fromPage: number): Promise<CrawlResult> {
    let added = 0;
    for (let page = fromPage; ; page++) {
        if (deps.signal?.aborted) {
            return {added, nextPage: page};
        }
        const {giveaways, hasNextPage} = await deps.steamgifts.fetchWonPage(username, page);
        const fresh = await saveWins(deps, user.id, giveaways);
        added += fresh;
        // a first crawl reads every page, later ones stop at the first page without anything new
        if (!hasNextPage || (user.crawled_at && fresh === 0)) {
            return {added, nextPage: null};
        }
        await sleep(deps.delayMs, deps.signal);
    }
}

// the same giveaway has the same game, end time and creator; used when steamgifts shows no link
const giveawayKey = (kind: string, steamId: number, endedAt: Date) => `${kind}:${steamId}:${endedAt.toISOString()}`;

// Invite-only giveaways are stored without their link (also when steamgifts shows it): their
// address is not ours to publish.
const isInviteOnly = (giveaway: ParsedGiveaway) => giveaway.types.includes('private');

// the steamgifts code, or for invite-only / link-less giveaways a stable stand-in that is the same
// for every winner (migration 20261126_04 computes the same in SQL)
export function codeFor(giveaway: ParsedGiveaway): string {
    if (giveaway.code && !isInviteOnly(giveaway)) {
        return giveaway.code;
    }
    const {item, ended_at, creator_name} = giveaway;
    const hash = createHash('sha256').update(`${giveawayKey(item.kind, item.steam_id, ended_at)}:${creator_name}`).digest('hex');
    return `x-${hash.slice(0, 12)}`;
}

// stores the giveaways and the user's wins; returns how many wins are new for the user
async function saveWins({db}: SteamgiftsSyncDeps, userId: number, giveaways: ParsedGiveaway[]): Promise<number> {
    if (!giveaways.length) {
        return 0;
    }
    // a win is known by its code, or (when steamgifts hides the link) by game and end time
    const existing = await db.selectFrom('user_wins as w')
        .innerJoin('giveaways as g', 'g.code', 'w.giveaway_code')
        .select(['g.code', 'g.item_kind', 'g.item_steam_id', 'g.ended_at'])
        .where('w.user_id', '=', userId)
        .where((eb) => eb.or([
            eb('g.code', 'in', giveaways.map(codeFor)),
            eb('g.ended_at', 'in', giveaways.map((g) => g.ended_at)),
        ]))
        .execute();
    const knownCodes = new Set(existing.map((row) => row.code));
    const knownKeys = new Set(existing.map((row) => giveawayKey(row.item_kind, row.item_steam_id, row.ended_at)));
    const fresh = giveaways.filter((g) =>
        !knownCodes.has(codeFor(g)) && !knownKeys.has(giveawayKey(g.item.kind, g.item.steam_id, g.ended_at)));

    for (const giveaway of fresh) {
        const {item} = giveaway;
        // apps are checked for being a DLC later (sync/dlcs.ts); packages (subs) never are one
        await db.insertInto('steam_items')
            .values({...item, app_id: item.steam_id, is_dlc: false, dlc_checked_at: item.kind === 'sub' ? new Date() : null})
            .onConflict((oc) => oc.doNothing())
            .execute();

        const code = codeFor(giveaway);
        await db.insertInto('giveaways')
            .values({
                code,
                url: isInviteOnly(giveaway) ? null : giveaway.url,
                item_kind: item.kind,
                item_steam_id: item.steam_id,
                creator_name: giveaway.creator_name,
                creator_profile_url: giveaway.creator_profile_url,
                creator_image_url: giveaway.creator_image_url,
                level: giveaway.level,
                types: giveaway.types,
                ended_at: giveaway.ended_at,
            })
            .onConflict((oc) => oc.doNothing()) // won by someone else too (multiple copies)
            .execute();
        // DLC wins are stored as well (and hidden), so later crawls see them as known
        await db.insertInto('user_wins').values({user_id: userId, giveaway_code: code})
            .onConflict((oc) => oc.doNothing())
            .execute();
    }
    return fresh.length;
}
