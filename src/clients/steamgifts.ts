import * as cheerio from 'cheerio';
import type {Element} from 'domhandler';

import type {ItemKind} from '../shared/api.ts';

const BASE_URL = 'https://www.steamgifts.com';

const HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,image/apng,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.8',
};

export interface ParsedGiveaway {
    // null when the row has no link: invite-only giveaways, for visitors who aren't signed in
    code: string | null;
    url: string | null;
    item: {
        kind: ItemKind;
        steam_id: number;
        name: string | null; // HTML, as steamgifts shows it
        image_url: string | null;
        store_url: string;
    };
    creator_name: string; // HTML
    creator_profile_url: string;
    creator_image_url: string | null;
    level: number;
    types: string[];
    ended_at: Date;
}

export interface ParsedPage {
    giveaways: ParsedGiveaway[];
    hasNextPage: boolean;
}

export interface SteamgiftsClient {
    // the username of a steam account, or null when it has no steamgifts account
    findUsername(steamId: string): Promise<string | null>;
    fetchWonPage(username: string, page: number): Promise<ParsedPage>;
}

export class SteamgiftsHttpError extends Error {
    readonly status: number;

    constructor(status: number, message: string) {
        super(message);
        this.status = status;
    }
}

const backgroundUrl = (value: string | undefined) => value?.replace(/^url\((.*)\)$/, '$1') ?? null;

// rows without a steam store link are skipped: there is nothing to show for them
function parseRow($: cheerio.CheerioAPI, el: Element): ParsedGiveaway | null {
    const $el = $(el);
    const $name = $('.giveaway__heading__name', $el);
    const path = $name.attr('href') ?? '';
    const code = path.match(/^\/giveaway\/([^/]+)/)?.[1] ?? null;

    const storeUrl = $('.giveaway__heading a[href*="store.steampowered.com"]', $el).first().attr('href') ?? '';
    const store = storeUrl.match(/\/(app|sub)\/([0-9]+)/);
    if (!store) {
        return null;
    }

    const has = (selector: string) => $(`.giveaway__columns ${selector}`, $el).length > 0;
    const types: string[] = [];
    if (has('.giveaway__column--whitelist')) types.push('whitelist');
    if (has('.giveaway__column--group')) types.push('group');
    if (has('.giveaway__column--invite-only')) types.push('private');
    if (!types.length) types.push('public');
    if (has('.giveaway__column--region-restricted')) types.push('region');

    const $thumbnail = $('.giveaway_image_thumbnail', $el);
    const $creator = $('.giveaway__username', $el);
    const level = $('.giveaway__column--contributor-level', $el).text().match(/([0-9]+)\+/)?.[1];

    return {
        code,
        url: code ? BASE_URL + path : null,
        item: {
            kind: store[1] as ItemKind,
            steam_id: Number(store[2]),
            name: $name.html(),
            image_url: $thumbnail.length ? backgroundUrl($thumbnail.css('background-image')) : null,
            store_url: storeUrl,
        },
        creator_name: $creator.html() ?? '',
        creator_profile_url: BASE_URL + ($creator.attr('href') ?? ''),
        creator_image_url: backgroundUrl($('.giveaway_image_avatar', $el).css('background-image')),
        level: level ? Number(level) : 0,
        types,
        ended_at: new Date(Number($('.giveaway__columns div:first-child span', $el).attr('data-timestamp')) * 1000),
    };
}

export function parseGiveawayList(html: string): ParsedPage {
    const $ = cheerio.load(html);
    return {
        giveaways: $('.giveaway__row-inner-wrap').toArray().map((el) => parseRow($, el))
            .filter((giveaway): giveaway is ParsedGiveaway => giveaway !== null),
        hasNextPage: $('.pagination__navigation a').filter((i, el) => $(el).find('span').text().trim() === 'Next').length > 0,
    };
}

export const steamgiftsClient: SteamgiftsClient = {
    // steamgifts.com/go/user/<steamid64> redirects to the profile when there is one
    async findUsername(steamId) {
        const response = await fetch(`${BASE_URL}/go/user/${steamId}`, {headers: HEADERS, redirect: 'manual'});
        if (response.status >= 300 && response.status < 400) {
            const location = response.headers.get('location') ?? '';
            const username = new URL(location, BASE_URL).pathname.match(/^\/user\/([^/]+)/)?.[1];
            return username ? decodeURIComponent(username) : null;
        }
        if (response.ok || response.status === 404) {
            return null;
        }
        throw new SteamgiftsHttpError(response.status, `steamgifts returned HTTP ${response.status} for /go/user/${steamId}`);
    },

    async fetchWonPage(username, page) {
        const url = `${BASE_URL}/user/${encodeURIComponent(username)}/giveaways/won/search?page=${page}`;
        const response = await fetch(url, {headers: HEADERS});
        if (!response.ok) {
            throw new SteamgiftsHttpError(response.status,
                `steamgifts returned HTTP ${response.status} (${response.headers.get('server')}) for ${url}`);
        }
        return parseGiveawayList(await response.text());
    },
};

// counts each request before it is made (shown on the admin page)
export function countingSteamgiftsClient(client: SteamgiftsClient, count: () => Promise<void>): SteamgiftsClient {
    return {
        async findUsername(steamId) {
            await count();
            return client.findUsername(steamId);
        },
        async fetchWonPage(username, page) {
            await count();
            return client.fetchWonPage(username, page);
        },
    };
}
