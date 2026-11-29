import type {PlayerSummary, SteamClient} from '../src/clients/steam.ts';
import type {BlaeoClient} from '../src/clients/blaeo.ts';
import type {StatusSources} from '../src/sync/statuses.ts';
import type {AddJob} from '../src/worker/tasks.ts';

export const PUBLIC_URL = 'http://sg.test';
export const STEAM_OPENID_URL = 'https://steamcommunity.com/openid/login';

export interface FakeSteam {
    valid: boolean;
    players: Map<string, PlayerSummary>;
    apps: Map<number, string>;
    verified: Record<string, string>[];
    client: SteamClient;
}

// Steam stand-in: assertions are valid unless `valid` is turned off; players come from `players`
export function fakeSteam(): FakeSteam {
    const fake: FakeSteam = {
        valid: true,
        players: new Map<string, PlayerSummary>(),
        apps: new Map<number, string>(),
        verified: [] as Record<string, string>[],
        client: {
            async verifyOpenIdAssertion(params: Record<string, string>) {
                fake.verified.push(params);
                return fake.valid;
            },
            async getPlayerSummary(steamId: string) {
                return fake.players.get(steamId) ?? null;
            },
            async getAppName(appId: number) {
                return fake.apps.get(appId) ?? null;
            },
        },
    };
    return fake;
}

export interface QueuedJob {
    task: string;
    payload: unknown;
    options: unknown;
}

// an addJob that only records the jobs
export function jobRecorder() {
    const jobs: QueuedJob[] = [];
    const addJob: AddJob = async (task, payload, options) => {
        jobs.push({task, payload, options});
    };
    return {jobs, addJob};
}

// no steamlib, and nobody on BLAEO unless given
export const noStatusSources = (blaeo: BlaeoClient = {fetchGames: async () => null}): StatusSources => ({steamlib: null, blaeo});

export const appOptions = (steam: SteamClient, now?: () => number, addJob: AddJob = jobRecorder().addJob,
    statusSources: StatusSources = noStatusSources()) =>
    ({steam, addJob, statusSources, publicUrl: PUBLIC_URL, steamOpenIdUrl: STEAM_OPENID_URL, ...(now ? {now} : {})});
