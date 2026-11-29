# Design

How sg-timeline works and why. The code layout is in the [README](../README.md).

## Users and profiles

- Anyone can sign in with Steam. The first sign-in creates the user and queues a sync right away;
  everyone is synced again every night. There is no manual "update now" button.
- Right after the first sign-in the user picks where their game statuses come from (see below).
- Profiles live at `/u/<steamid64>` and are public by default. A private profile answers 404 to
  everyone but its owner.
- Deleting the account removes the user's wins, statuses, statistics and sessions. Giveaways and
  Steam items are shared between users and stay.
- Admins are the steamid64s in `ADMIN_STEAM_IDS`. For everyone else `/admin` does not exist.

## Data model

```
users                id, steam_id (unique), display_name, avatar_url, is_public,
                     sg_username, sg_state (pending | linked | not_found), sg_checked_at, crawled_at,
                     status_source (steamlib | blaeo | none), status_source_chosen_at,
                     created_at, last_login_at, last_seen_at
sessions             token_hash (sha256 of the cookie token), user_id, created_at, expires_at
steam_items          (kind: app | sub, steam_id), app_id, name, image_url, store_url, is_dlc, dlc_checked_at
giveaways            code, url, (item_kind, item_steam_id) -> steam_items, creator_name,
                     creator_profile_url, creator_image_url, level, types text[], ended_at
user_wins            (user_id, giveaway_code)
user_games           (user_id, app_id), status (beaten | blacklisted | backlog | active), playtime, synced_at
statistics           (user_id, period: weekly | monthly | yearly, statistics_date),
                     win, beaten, blacklisted, backlog, active
steamgifts_requests  day (UTC), requests
```

- A giveaway with several copies has several winners: the giveaway is stored once, and each win
  links a user to it.
- A status belongs to a game, not to a giveaway: a game won twice shows the same status twice.
- DLC wins are stored, so later syncs recognise them, but they are never shown or counted. The
  Steam store is asked once per app whether it is a DLC (soundtracks count as one too), however
  many users won it. It allows about 200 requests per 5 minutes, so the checks are paced and run
  in their own queue; an app the store refused to answer for is asked again later, and counts as a
  game until then.
- The first migration turns a database of the old single-user app into user #1.

Migrations are Kysely migrations in `src/db/migrations/`. `src/db/types.generated.ts` is generated
from the database by kysely-codegen (`npm run db:codegen`). Columns that hold a fixed set of values
are typed with the unions in `src/shared/api.ts` (see `.kysely-codegenrc.json`).

## Steamgifts

- **Account:** `steamgifts.com/go/user/<steamid64>` redirects to the user's steamgifts profile, which
  gives the username. Without a redirect the user is `not_found` and is looked up again a week later.
- **Wins:** the user's won giveaways (`/user/<name>/giveaways/won/search?page=N`) can be read
  without a steamgifts session. The list is newest first: the first sync reads every page, and later
  ones stop at the first page with nothing new, so a normal night costs one request per user.
- **Renamed accounts:** a 404 on the stored username triggers one more lookup, and one more try with
  the new name.
- **Invite-only giveaways** show no link to visitors who aren't signed in, and their address isn't
  ours to publish anyway. They are stored without a link under a stand-in code (`x-` and 12 hex
  characters of a hash of the item, end time and creator) that is the same for every winner, and
  are recognised by item and end time.
- **Pace:** every task that talks to steamgifts runs in one Graphile Worker queue, with
  `STEAMGIFTS_DELAY_MS` (3 s) between requests. A failed sync is not retried; the next night picks
  the user up. Requests are counted per day and shown on the admin page.
- Steamgifts has whitelisted the server's IP.

## Game statuses

Each user picks the source right after the first sign-in (`/welcome`), and can change it in the
settings; picking one reads the statuses right away. The welcome page marks the sources the user
has an account on and picks one already: steamlib when they have both, then BLAEO, else none.
steamlib isn't offered there while the server has no steamlib database configured.

| source | read from | mapping |
|---|---|---|
| steamlib (default) | steamlib's database, by steam id | finished, perfect and endless: beaten; won't play: blacklisted; playing: active; played and not played: backlog |
| BLAEO | `backlog-assassins.net/users/+<steamid64>/games.json` | completed and beaten: beaten; won't play: blacklisted; unfinished: active; never played and uncategorized: backlog |
| none | | statuses stay as they are |

A package (a Steam sub, as some giveaways are) has no status until its games are set on the admin
page (Packages tab, which lists the won packages without games, with a SteamDB link to look them up
by hand). A package then has the status most of its games have (ties: beaten, active, backlog,
blacklisted) and their playtime added up; the `user_item_statuses` view works this out for every
win.

Games the source doesn't know, or whose progress value isn't in the mapping, keep their status.
Games without any status are shown grey and are not counted in the status bars.

## Statistics

Every finished week (from Monday), month and year of a user is stored, from their first win on, with
its wins counted from the giveaway dates. The status counts of a period are a snapshot taken the
night after it ends; periods before the user signed up have none (unknown, shown without bars). The
wins are counted again every night (they can show up late) and after every sync with new wins, so a
new user's charts have their past right away. The running period is computed on request.

## Sign-in

Steam OpenID 2.0. The return is accepted only when the state cookie, `openid.return_to`,
`openid.op_endpoint`, the claimed id and the nonce age all check out and Steam confirms the
assertion (`check_authentication`). The session is a random token in an httpOnly, SameSite=Lax
cookie for 30 days; only its SHA-256 is stored. Requests that change something are refused when
they come from another origin.

## API

```
GET    /api/health
GET    /api/auth/steam?returnTo=/path       to Steam
GET    /api/auth/steam/return               back from Steam
POST   /api/auth/logout
POST   /api/auth/logout-everywhere
GET    /api/me                              401 when signed out
GET    /api/me/status-sources               the user's accounts on steamlib and BLAEO, a suggestion
PATCH  /api/me                              {is_public?, status_source?}
DELETE /api/me
GET    /api/users/:steamId                  404 when private (except for the owner)
GET    /api/users/:steamId/wins
GET    /api/users/:steamId/statistics/:period
GET    /api/admin/overview                  admins only, 404 otherwise
GET    /api/admin/users
```

The response types are in `src/shared/api.ts`, which the frontend imports too.
