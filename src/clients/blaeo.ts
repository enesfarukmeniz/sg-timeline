// BLAEO (Backlog Assassins Extraordinaire, backlog-assassins.net): a user's games and their
// progress, by steam id.
import type {GameStatus} from '../shared/api.ts';

const BASE_URL = 'https://www.backlog-assassins.net';

export interface BlaeoGame {
    appId: number;
    progress: string | null; // null: uncategorized
    playtime: number; // minutes
}

export interface BlaeoClient {
    // the user's games, or null when there is no BLAEO account for that steam id
    fetchGames(steamId: string): Promise<BlaeoGame[] | null>;
}

const BLAEO_STATUS: Record<string, GameStatus> = {
    'completed': 'beaten',
    'beaten': 'beaten',
    'wont play': 'blacklisted',
    'unfinished': 'active',
    'never played': 'backlog',
    'uncategorized': 'backlog',
};

// undefined for a progress BLAEO may add later: such games keep their status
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
        const body = (await response.json()) as {games?: {steam_id?: number; progress?: string | null; playtime?: number}[]};
        return (body.games ?? [])
            .filter((game) => game.steam_id !== undefined)
            .map((game) => ({appId: Number(game.steam_id), progress: game.progress ?? null, playtime: game.playtime ?? 0}));
    },
};
