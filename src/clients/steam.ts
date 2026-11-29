// Steam store API: is this app an add-on rather than a game (a DLC or a soundtrack)?
export async function isDlc(appId: number): Promise<boolean> {
    const response = await fetch(`https://store.steampowered.com/api/appdetails?appids=${appId}&filters=basic`);
    if (!response.ok) {
        throw new Error(`steam store returned HTTP ${response.status} for app ${appId}`);
    }
    const body = (await response.json()) as Record<string, {success: boolean; data?: {type?: string}}> | null;
    const details = body?.[appId];
    return details?.success === true && ['dlc', 'music'].includes(details.data?.type ?? '');
}

export interface PlayerSummary {
    name: string;
    avatarUrl: string | null;
}

export interface SteamClient {
    // asks Steam whether an OpenID assertion it issued is genuine (check_authentication)
    verifyOpenIdAssertion(params: Record<string, string>): Promise<boolean>;
    getPlayerSummary(steamId: string): Promise<PlayerSummary | null>;
    // a game's name on the Steam store; null when the store doesn't have it (anymore)
    getAppName(appId: number): Promise<string | null>;
}

export function createSteamClient(options: {apiKey: string; openIdUrl: string}): SteamClient {
    return {
        async verifyOpenIdAssertion(params) {
            const response = await fetch(options.openIdUrl, {
                method: 'POST',
                headers: {'Content-Type': 'application/x-www-form-urlencoded'},
                body: new URLSearchParams({...params, 'openid.mode': 'check_authentication'}),
            });
            if (!response.ok) {
                throw new Error(`steam openid returned HTTP ${response.status}`);
            }
            return (await response.text()).split('\n').some((line) => line.trim() === 'is_valid:true');
        },

        async getAppName(appId) {
            const response = await fetch(`https://store.steampowered.com/api/appdetails?appids=${appId}&filters=basic`);
            if (!response.ok) {
                throw new Error(`steam store returned HTTP ${response.status} for app ${appId}`);
            }
            const body = (await response.json()) as Record<string, {success: boolean; data?: {name?: string}}> | null;
            return body?.[appId]?.data?.name ?? null;
        },

        async getPlayerSummary(steamId) {
            const url = new URL('https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/');
            url.search = new URLSearchParams({key: options.apiKey, steamids: steamId}).toString();
            const response = await fetch(url);
            if (!response.ok) {
                throw new Error(`steam GetPlayerSummaries returned HTTP ${response.status}`);
            }
            const body = (await response.json()) as {response?: {players?: {personaname?: string; avatarfull?: string}[]}};
            const player = body.response?.players?.[0];
            return player?.personaname ? {name: player.personaname, avatarUrl: player.avatarfull ?? null} : null;
        },
    };
}
