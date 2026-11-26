// BLAEO (Backlog Assassins Extraordinaire, backlog-assassins.net): a user's games with their
// progress, by steam id. A second source of game statuses, for users without steamlib.
import type {GameStatus} from './api-types.ts';

const BASE_URL = 'https://www.backlog-assassins.net';

export interface BlaeoGame {
    appId: number;
    progress: string | null; // completed, beaten, unfinished, never played, wont play; null: uncategorized (no progress field)
    playtime: number; // minutes
}

// what the status sync needs from BLAEO; tests replace it with a fake
export interface BlaeoClient {
    // the user's games, or null when there is no BLAEO account for that steam id
    fetchGames(steamId: string): Promise<BlaeoGame[] | null>;
}

// BLAEO progress -> sg-timeline status; uncategorized games (no progress) count as backlog
export const BLAEO_STATUS: Record<string, GameStatus> = {
    'completed': 'beaten',
    'beaten': 'beaten',
    'wont play': 'blacklisted',
    'unfinished': 'active',
    'never played': 'backlog',
    'uncategorized': 'backlog',
};

export const blaeoStatus = (progress: string | null): GameStatus | undefined => BLAEO_STATUS[progress ?? 'uncategorized'];

export const blaeoClient: BlaeoClient = {
    async fetchGames(steamId) {
        const url = `${BASE_URL}/users/+${steamId}/games.json`;
        const response = await fetch(url, {headers: {Accept: 'application/json'}});
        if (response.status === 404) {
            return null;
        }
        if (!response.ok) {
            throw new Error(`BLAEO returned HTTP ${response.status} for ${url}`);
        }
        const body = (await response.json()) as {games?: {steam_id?: number | string; progress?: string | null; playtime?: number}[]};
        return (body.games ?? [])
            .filter((game) => game.steam_id !== undefined)
            .map((game) => ({appId: Number(game.steam_id), progress: game.progress ?? null, playtime: game.playtime ?? 0}));
    },
};
