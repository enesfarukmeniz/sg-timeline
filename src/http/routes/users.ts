import express, {type Request} from 'express';

import type {Database} from '../../db/database.ts';
import {PERIOD_NAMES, type PeriodName, type StatisticsResponse, type UserProfile, type Win} from '../../shared/api.ts';
import {computeStatistics, countedWins, PERIODS, periodStart} from '../../statistics.ts';
import {notFound} from '../errors.ts';

const HISTORY_LENGTH = 17;

const isPeriodName = (value: string): value is PeriodName => (PERIOD_NAMES as readonly string[]).includes(value);

export function userRoutes(db: Database) {
    // public profiles, and the signed-in user's own
    async function findUser(req: Request<{steamId: string}>) {
        const user = await db.selectFrom('users')
            .select(['id', 'steam_id', 'display_name', 'avatar_url', 'sg_username', 'sg_state', 'crawled_at', 'is_public'])
            .where('steam_id', '=', req.params.steamId)
            .executeTakeFirst();
        if (!user || (!user.is_public && req.user?.id !== user.id)) {
            throw notFound();
        }
        return user;
    }

    const router = express.Router();

    router.get('/users/:steamId', async (req, res) => {
        const user = await findUser(req);
        const profile: UserProfile = {
            steam_id: user.steam_id,
            display_name: user.display_name,
            avatar_url: user.avatar_url,
            sg_username: user.sg_username,
            sg_state: user.sg_state,
            crawled: user.crawled_at !== null,
            is_public: user.is_public,
            is_owner: req.user?.id === user.id,
        };
        res.json(profile);
    });

    router.get('/users/:steamId/wins', async (req, res) => {
        const user = await findUser(req);
        const rows = await countedWins(db, user.id)
            .leftJoin('user_item_statuses as ug', (join) => join.onRef('ug.user_id', '=', 'w.user_id')
                .onRef('ug.item_kind', '=', 'i.kind').onRef('ug.item_steam_id', '=', 'i.steam_id'))
            .select((eb) => [
                'g.code',
                // invite-only giveaways never get a link
                eb.case().when(eb(eb.val('private'), '=', eb.fn.any('g.types'))).then(eb.lit(null)).else(eb.ref('g.url')).end().as('url'),
                'i.name', 'i.image_url', 'i.store_url', 'g.creator_name', 'g.creator_profile_url',
                'g.creator_image_url', 'g.level', 'g.types', 'g.ended_at', 'ug.status', 'ug.playtime',
                'i.kind', 'i.steam_id',
            ])
            .orderBy('g.ended_at', 'desc')
            .orderBy('g.code')
            .execute();
        // packages of several games: each game with the user's status of it
        const games = await db.selectFrom('item_apps as a')
            .leftJoin('user_games as ug', (join) => join.onRef('ug.app_id', '=', 'a.app_id').on('ug.user_id', '=', user.id))
            .select(['a.item_steam_id', 'a.app_id', 'a.name', 'ug.status', 'ug.playtime'])
            .where('a.item_kind', '=', 'sub')
            .where('a.item_steam_id', 'in', [0, ...rows.filter((row) => row.kind === 'sub').map((row) => row.steam_id)])
            .orderBy('a.app_id')
            .execute();
        const wins: Win[] = rows.map(({kind, steam_id, ...row}) => {
            const own = kind === 'sub' ? games.filter((game) => game.item_steam_id === steam_id) : [];
            return {
                ...row,
                ended_at: row.ended_at.toISOString(),
                ...(own.length > 1 ? {games: own.map(({item_steam_id: _, ...game}) => game)} : {}),
            };
        });
        res.json(wins);
    });

    router.get('/users/:steamId/statistics/:period', async (req, res) => {
        const name = req.params.period;
        if (!isPeriodName(name)) {
            throw notFound();
        }
        const user = await findUser(req);
        const history = await db.selectFrom('statistics')
            .select(['statistics_date', 'win', 'beaten', 'blacklisted', 'backlog', 'active'])
            .where('user_id', '=', user.id)
            .where('period', '=', name)
            .orderBy('statistics_date', 'desc')
            .limit(HISTORY_LENGTH)
            .execute();
        const period = PERIODS[name];
        const response: StatisticsResponse = {
            current: await computeStatistics(db, user.id, period, periodStart(period)),
            history,
        };
        res.json(response);
    });

    return router;
}
