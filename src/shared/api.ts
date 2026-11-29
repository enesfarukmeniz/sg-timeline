// Types of the HTTP API, shared by the server and the frontend (web/), and the value sets the
// database columns use (see .kysely-codegenrc.json).

export const GAME_STATUSES = ['beaten', 'blacklisted', 'backlog', 'active'] as const;
export type GameStatus = (typeof GAME_STATUSES)[number];

export const PERIOD_NAMES = ['weekly', 'monthly', 'yearly'] as const;
export type PeriodName = (typeof PERIOD_NAMES)[number];

export type SteamgiftsState = 'pending' | 'linked' | 'not_found';

export type ItemKind = 'app' | 'sub';

export interface UserProfile {
    steam_id: string;
    display_name: string;
    avatar_url: string | null;
    sg_username: string | null;
    sg_state: SteamgiftsState; // pending: the account is looked up by the next nightly crawl
    crawled: boolean; // false until the first crawl of the won giveaways is done
    is_public: boolean; // a private profile is only returned to its owner
    is_owner: boolean; // the signed-in user is looking at their own profile
}

// GET /api/me
// where game statuses come from: steamlib, BLAEO, or none (left as they are)
export const STATUS_SOURCES = ['steamlib', 'blaeo', 'none'] as const;
export type StatusSource = (typeof STATUS_SOURCES)[number];

export interface Me {
    steam_id: string;
    display_name: string;
    avatar_url: string | null;
    is_public: boolean;
    status_source: StatusSource;
    status_source_chosen: boolean; // false until the user picked a source (right after the first sign-in)
    is_admin: boolean;
}

// GET /api/me/status-sources: whether the user has an account on each source, and the one to
// suggest (steamlib first, then BLAEO, else none). unavailable: steamlib isn't set up on this
// server; unknown: BLAEO didn't answer.
export interface StatusSourceCheck {
    steamlib: 'found' | 'not_found' | 'unavailable';
    blaeo: 'found' | 'not_found' | 'unknown';
    suggested: StatusSource;
}

// PATCH /api/me: any of these
export interface MeUpdate {
    is_public?: boolean;
    status_source?: StatusSource;
}

export interface Win {
    code: string;
    url: string | null; // null: unknown (invite-only giveaways hide their link)
    name: string | null; // HTML from steamgifts, may contain entities
    image_url: string | null;
    store_url: string;
    creator_name: string; // HTML from steamgifts, may contain entities
    creator_profile_url: string;
    creator_image_url: string | null;
    level: number;
    types: string[];
    ended_at: string; // ISO timestamp
    status: GameStatus | null; // null: unknown (no status source for this game)
    playtime: number | null; // minutes
    games?: PackageGame[]; // a package of several games: each of them (its status and playtime are theirs combined)
}

export interface PackageGame {
    app_id: number;
    name: string | null; // null: the Steam store doesn't have it
    status: GameStatus | null;
    playtime: number | null;
}

// the statuses are null (unknown) for periods before the user's first nightly snapshot
export interface StatisticsRow {
    statistics_date: string; // 'YYYY-MM-DD', first day of the period
    win: number;
    beaten: number | null;
    blacklisted: number | null;
    backlog: number | null;
    active: number | null;
}

export interface StatisticsResponse {
    current: StatisticsRow; // the running period, computed now
    history: StatisticsRow[]; // finished periods, newest first
}

// GET /api/admin/overview (admins only): everything the admin page shows
export interface AdminOverview {
    generated_at: string;
    users: {
        total: number; active24h: number; active7d: number; private: number;
        statusesSteamlib: number; statusesBlaeo: number; statusesNone: number; // where their statuses come from
    };
    steamgifts: {
        linked: number; // account found and read
        notCrawled: number; // account found, first read still to come
        pending: number; // account not looked up yet
        notFound: number;
        today: number; // requests to steamgifts today (UTC)
        days: {day: string; requests: number}[]; // last 14 UTC days, oldest first
    };
    data: {giveaways: number; wins: number; dlc_wins: number; invite_only: number; with_status: number};
    worker: {
        // working: a job runs; idle: nothing ready; stalled: ready jobs wait over 5 minutes; unknown: no tables yet
        state: 'working' | 'idle' | 'stalled' | 'unknown';
        tasks: {task: string; queued: number; running: number; failed: number}[];
        oldest_queued_at: string | null;
        schedules: {task: string; period: string | null; last_run_at: string | null; next_run_at: string | null}[];
    };
    failed_syncs: {steam_id: string; display_name: string; message: string | null; at: string | null}[];
}

// GET /api/admin/users (admins only): every user, most recently seen first
// GET /api/admin/packages: the packages (subs) people won, with their games (empty: not set yet)
export interface AdminPackage {
    steam_id: number;
    name: string | null; // HTML from steamgifts
    store_url: string;
    wins: number;
    apps: {app_id: number; name: string | null}[];
}

// PUT /api/admin/packages/:steamId
export interface AdminPackageUpdate {
    app_ids: number[];
}

export interface AdminUser {
    steam_id: string;
    display_name: string;
    avatar_url: string | null;
    is_public: boolean;
    sg_state: SteamgiftsState;
    sg_username: string | null;
    status_source: StatusSource;
    wins: number; // without DLCs
    created_at: string;
    last_seen_at: string | null;
    crawled_at: string | null;
}
