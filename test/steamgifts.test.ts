import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';

import {parseGiveawayList} from '../src/clients/steamgifts.ts';

const html = readFileSync(new URL('./fixtures/giveaway-list.html', import.meta.url), 'utf8');

describe('parseGiveawayList', () => {
    const page = parseGiveawayList(html);

    it('reads every giveaway row and the next page link', () => {
        expect(page.giveaways.map((g) => g.code)).toEqual(['C3Jrc', 'xMuOz', 'x8v8Y', 'fesJ9']);
        expect(page.hasNextPage).toBe(true);
    });

    it('reads a giveaway', () => {
        expect(page.giveaways[0]).toEqual({
            code: 'C3Jrc',
            url: 'https://www.steamgifts.com/giveaway/C3Jrc/suicide-guy-deluxe-plus',
            item: {
                kind: 'app',
                steam_id: 1972820,
                name: 'Suicide Guy Deluxe Plus',
                image_url: expect.stringContaining('1972820'),
                store_url: expect.stringContaining('/app/1972820'),
            },
            creator_name: 'MalboM',
            creator_profile_url: 'https://www.steamgifts.com/user/MalboM',
            creator_image_url: expect.stringMatching(/^https:\/\//),
            level: 0,
            types: ['public'],
            ended_at: new Date(1741721940 * 1000),
        });
    });

    it('reads the contributor level', () => {
        expect(page.giveaways[1]?.level).toBeGreaterThan(0);
    });

    it('reads a row without a giveaway link (invite-only, not signed in)', () => {
        const withoutLink = html.replace('class="giveaway__heading__name" href="/giveaway/C3Jrc/suicide-guy-deluxe-plus"', 'class="giveaway__heading__name"');
        expect(parseGiveawayList(withoutLink).giveaways[0]).toMatchObject({
            code: null, url: null, item: {kind: 'app', steam_id: 1972820}, ended_at: new Date(1741721940 * 1000),
        });
    });

    it('sees the last page', () => {
        expect(parseGiveawayList(html.replace(/<div class="pagination__navigation">[\s\S]*?<\/div>/, '')).hasNextPage).toBe(false);
    });
});
