<script setup lang="ts">
import '@fontsource/barlow-condensed/600.css';
import '@fontsource-variable/inter/index.css';
import {computed, onMounted, ref, watch} from 'vue';

import type {AdminOverview, AdminPackage, AdminUser} from '../../src/shared/api.ts';
import {fetchJson, sendJson} from '../api.ts';
import dayjs from '../dates.ts';
import {loadSession, session} from '../session.ts';

const props = defineProps<{tab: 'overview' | 'users' | 'packages' | 'matched'}>();

const data = ref<AdminOverview | null>(null);
const users = ref<AdminUser[] | null>(null);
const packages = ref<AdminPackage[] | null>(null);
const updatedAt = ref<string | null>(null);
const loading = ref(false);
const failed = ref(false);
const isAdmin = computed(() => session.me?.is_admin === true);

async function load() {
    loading.value = true;
    try {
        if (props.tab === 'packages' || props.tab === 'matched') {
            packages.value = await fetchJson<AdminPackage[]>('/api/admin/packages');
            drafts.value = Object.fromEntries(packages.value.map((row) => [row.steam_id, row.apps.map((app) => app.app_id).join(', ')]));
            updatedAt.value = new Date().toISOString();
        } else if (props.tab === 'users') {
            users.value = await fetchJson<AdminUser[]>('/api/admin/users');
            updatedAt.value = new Date().toISOString();
        } else {
            data.value = await fetchJson<AdminOverview>('/api/admin/overview');
            updatedAt.value = data.value.generated_at;
        }
        failed.value = false;
    } catch {
        failed.value = true;
    } finally {
        loading.value = false;
    }
}

onMounted(async () => {
    await loadSession();
    if (isAdmin.value) {
        await load();
    }
});
watch(() => props.tab, () => { if (isAdmin.value) void load(); });

// packages tabs: the ones without games, and the ones with (to look at or correct); saving moves a
// package to where it belongs
const drafts = ref<Record<number, string>>({});
const saving = ref<number | null>(null);
const packageError = ref<{steamId: number; text: string} | null>(null);
const parseApps = (text: string) => text.split(/[^0-9]+/).filter(Boolean).map(Number);
const shownPackages = computed(() => (packages.value ?? []).filter((row) => (props.tab === 'matched') === (row.apps.length > 0)));
// saving again is still useful while a game has no name (it's looked up on the Steam store)
const unchanged = (row: AdminPackage) => parseApps(drafts.value[row.steam_id] ?? '').join() === row.apps.map((app) => app.app_id).join()
    && row.apps.every((app) => app.name !== null);
const plainName = (html: string | null) => new DOMParser().parseFromString(html ?? '', 'text/html').body.textContent ?? '';

async function savePackage(row: AdminPackage) {
    const appIds = parseApps(drafts.value[row.steam_id] ?? '');
    saving.value = row.steam_id;
    packageError.value = null;
    try {
        await sendJson('PUT', `/api/admin/packages/${row.steam_id}`, {app_ids: appIds});
        await load();
    } catch {
        packageError.value = {steamId: row.steam_id, text: 'Could not save'};
    } finally {
        saving.value = null;
    }
}

// a package of only DLCs or soundtracks: off the list, the timeline and the charts
async function markDlc(row: AdminPackage) {
    if (!confirm(`Count ${plainName(row.name) || `sub ${row.steam_id}`} as a DLC? It leaves the timeline and the charts.`)) {
        return;
    }
    saving.value = row.steam_id;
    packageError.value = null;
    try {
        await sendJson('POST', `/api/admin/packages/${row.steam_id}/dlc`);
        await load();
    } catch {
        packageError.value = {steamId: row.steam_id, text: 'Could not mark it'};
    } finally {
        saving.value = null;
    }
}

// users tab: a filter over name, steam id and steamgifts name
const filter = ref('');
const shownUsers = computed(() => {
    const term = filter.value.trim().toLowerCase();
    return (users.value ?? []).filter((user) => !term || [user.display_name, user.steam_id, user.sg_username ?? '']
        .some((value) => value.toLowerCase().includes(term)));
});
const SG_STATE_TEXT: Record<AdminUser['sg_state'], string> = {linked: 'linked', pending: 'not looked up yet', not_found: 'no account'};
const SOURCE_TEXT: Record<AdminUser['status_source'], string> = {steamlib: 'steamlib', blaeo: 'BLAEO', none: 'not synced'};

const n = (value: number) => value.toLocaleString('en-US');
const ago = (time: string | null) => {
    if (!time) return '–';
    const minutes = Math.round((Date.now() - new Date(time).getTime()) / 60000);
    if (Math.abs(minutes) < 1) return 'just now';
    const [value, unit] = Math.abs(minutes) < 60 ? [minutes, 'minute'] : Math.abs(minutes) < 48 * 60
        ? [Math.round(minutes / 60), 'hour'] : [Math.round(minutes / 1440), 'day'];
    const count = Math.abs(value);
    const text = `${count} ${unit}${count === 1 ? '' : 's'}`;
    return value >= 0 ? `${text} ago` : `in ${text}`;
};
const utc = (time: string | null) => (time ? `${dayjs.utc(time).format('D MMM HH:mm')} UTC` : '–');

const WORKER_TEXT: Record<AdminOverview['worker']['state'], string> = {
    working: 'Working: a job is running.',
    idle: 'Idle: nothing waiting.',
    stalled: 'Stalled: jobs have been waiting for over 5 minutes and none is running. Is the worker up?',
    unknown: 'Unknown: the worker has never run against this database.',
};

const requestsMax = computed(() => Math.max(1, ...(data.value?.steamgifts.days.map((d) => d.requests) ?? [])));
const statusShare = computed(() => {
    const d = data.value?.data;
    return d && d.wins ? `${Math.round((100 * d.with_status) / d.wins)}%` : '–';
});
</script>

<template>
    <main v-if="session.loaded && !isAdmin" class="admin-page">
        <p class="muted not-found">This page does not exist.</p>
    </main>
    <main v-else-if="isAdmin" class="admin-page">
        <header class="head">
            <h1>Admin</h1>
            <span v-if="updatedAt" class="muted updated">Updated {{ ago(updatedAt) }}</span>
            <button type="button" class="button" :disabled="loading" @click="load">
                <i class="fa fa-refresh" :class="{'fa-spin': loading}"></i> Refresh
            </button>
        </header>

        <nav class="tabs" aria-label="Admin">
            <RouterLink to="/admin" class="tab" :class="{on: tab === 'overview'}">Overview</RouterLink>
            <RouterLink to="/admin/users" class="tab" :class="{on: tab === 'users'}">Users</RouterLink>
            <RouterLink to="/admin/packages" class="tab" :class="{on: tab === 'packages'}">Packages</RouterLink>
            <RouterLink to="/admin/packages/matched" class="tab" :class="{on: tab === 'matched'}">Matched</RouterLink>
        </nav>

        <template v-if="tab === 'packages' || tab === 'matched'">
            <p v-if="!packages && failed" class="muted">The packages couldn't be loaded. Try Refresh.</p>
            <section v-else-if="packages" class="card">
                <p v-if="tab === 'packages'" class="muted packages-help">
                    A package (a Steam sub) has no status until its games are known. Type their app ids (the number in
                    store.steampowered.com/app/<b>…</b>; SteamDB lists a package's games); a package with several games gets
                    the status most of them have and their playtime added up. Once saved, it moves to Matched. One holding only DLCs or soundtracks: <em>Only DLC</em> counts it as a DLC, off the timeline and the charts.
                </p>
                <p v-else class="muted packages-help">
                    The packages whose games are set. Change the app ids to correct them; emptied, a package goes back to
                    Packages.
                </p>
                <p v-if="!shownPackages.length" class="muted">
                    {{ tab === 'packages' ? 'Every won package has its games.' : 'No package has its games yet.' }}
                </p>
                <table v-else class="packages-table">
                    <thead>
                        <tr>
                            <th scope="col">Package</th>
                            <th scope="col" class="num">Wins</th>
                            <th scope="col">Games (app ids)</th>
                            <th v-if="tab === 'packages'" scope="col"><span class="sr-only">Only DLCs</span></th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="row in shownPackages" :key="row.steam_id">
                            <th scope="row">
                                <a :href="row.store_url" target="_blank" rel="noopener">{{ plainName(row.name) || `sub ${row.steam_id}` }}</a>
                                <div class="muted steam-id">
                                    sub {{ row.steam_id }} ·
                                    <a :href="`https://steamdb.info/sub/${row.steam_id}/apps/`" target="_blank" rel="noopener"
                                       title="The games in this package, on SteamDB">SteamDB</a>
                                </div>
                            </th>
                            <td class="num wins">{{ n(row.wins) }}<span class="phone-only"> {{ row.wins === 1 ? 'win' : 'wins' }}</span></td>
                            <td>
                                <form class="apps" @submit.prevent="savePackage(row)">
                                    <input v-model="drafts[row.steam_id]" class="filter" inputmode="numeric" placeholder="e.g. 220, 400"
                                           :aria-label="`App ids of ${plainName(row.name)}`">
                                    <button class="save" :disabled="saving === row.steam_id || unchanged(row)
                                        || (tab === 'packages' && !parseApps(drafts[row.steam_id] ?? '').length)">
                                        {{ saving === row.steam_id ? 'Saving…' : 'Save' }}
                                    </button>
                                </form>
                                <ul v-if="tab === 'matched'" class="app-names">
                                    <li v-for="app in row.apps" :key="app.app_id">
                                        <a :href="`https://store.steampowered.com/app/${app.app_id}`" target="_blank" rel="noopener">
                                            {{ app.name ?? `app ${app.app_id}` }}
                                        </a>
                                    </li>
                                </ul>
                                <div v-if="packageError?.steamId === row.steam_id" class="error">{{ packageError.text }}</div>
                            </td>
                            <td v-if="tab === 'packages'" class="dlc-cell">
                                <button type="button" class="dlc-button" :disabled="saving === row.steam_id"
                                        title="Only DLCs or soundtracks in it: count it as a DLC, off the timeline and the charts"
                                        @click="markDlc(row)">Only DLC</button>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </section>
        </template>

        <template v-else-if="tab === 'users'">
            <p v-if="!users && failed" class="muted">The users couldn't be loaded. Try Refresh.</p>
            <section v-else-if="users" class="card">
                <div class="users-head">
                    <input v-model="filter" type="search" class="filter" placeholder="Filter by name, Steam ID or steamgifts name"
                           aria-label="Filter users">
                    <span class="muted">{{ n(shownUsers.length) }} of {{ n(users.length) }} users</span>
                </div>
                <table>
                    <thead>
                        <tr>
                            <th scope="col">User</th>
                            <th scope="col">steamgifts</th>
                            <th scope="col">Statuses from</th>
                            <th scope="col" class="num">Wins</th>
                            <th scope="col">Last seen</th>
                            <th scope="col">Last read</th>
                            <th scope="col">Joined</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="user in shownUsers" :key="user.steam_id">
                            <th scope="row">
                                <RouterLink :to="`/u/${user.steam_id}`" class="user">
                                    <img v-if="user.avatar_url" class="avatar" :src="user.avatar_url" alt="">
                                    <span>{{ user.display_name }}</span>
                                </RouterLink>
                                <i v-if="!user.is_public" class="fa fa-lock muted" title="Private profile"></i>
                                <div class="muted steam-id">{{ user.steam_id }}</div>
                            </th>
                            <td>
                                <a v-if="user.sg_state === 'linked'" target="_blank"
                                   :href="`https://www.steamgifts.com/go/user/${user.steam_id}`">{{ user.sg_username }}</a>
                                <span v-else class="muted">{{ SG_STATE_TEXT[user.sg_state] }}</span>
                            </td>
                            <td>{{ SOURCE_TEXT[user.status_source] }}</td>
                            <td class="num">{{ n(user.wins) }}</td>
                            <td>{{ ago(user.last_seen_at) }}</td>
                            <td>{{ ago(user.crawled_at) }}</td>
                            <td>{{ dayjs(user.created_at).format('D MMM YYYY') }}</td>
                        </tr>
                    </tbody>
                </table>
            </section>
        </template>

        <template v-else>
        <p v-if="!data && failed" class="muted">The overview couldn't be loaded. Try Refresh.</p>
        <div v-else-if="data" class="cards">
            <section class="card" aria-labelledby="ad-users">
                <h2 id="ad-users">Users</h2>
                <dl class="tiles">
                    <div class="tile"><dt>Total</dt><dd>{{ n(data.users.total) }}</dd></div>
                    <div class="tile"><dt>Active in 24 hours</dt><dd>{{ n(data.users.active24h) }}</dd></div>
                    <div class="tile"><dt>Active in 7 days</dt><dd>{{ n(data.users.active7d) }}</dd></div>
                    <div class="tile"><dt>Private profiles</dt><dd>{{ n(data.users.private) }}</dd></div>
                </dl>
                <h3>Statuses from</h3>
                <dl class="tiles">
                    <div class="tile"><dt>steamlib</dt><dd>{{ n(data.users.statusesSteamlib) }}</dd></div>
                    <div class="tile"><dt>BLAEO</dt><dd>{{ n(data.users.statusesBlaeo) }}</dd></div>
                    <div class="tile"><dt>Not synced</dt><dd>{{ n(data.users.statusesNone) }}</dd></div>
                </dl>
            </section>

            <section class="card" aria-labelledby="ad-steamgifts">
                <h2 id="ad-steamgifts">Steamgifts</h2>
                <p class="lead"><strong>{{ n(data.steamgifts.today) }}</strong> requests today (UTC)</p>
                <ol class="bar-chart" aria-label="Requests to steamgifts per day, last 14 days">
                    <li v-for="day in data.steamgifts.days" :key="day.day" class="bar">
                        <span class="name">{{ dayjs.utc(day.day).format('D MMM') }}</span>
                        <span class="track" aria-hidden="true">
                            <span class="fill" :style="{width: `${(day.requests / requestsMax) * 100}%`}"></span>
                        </span>
                        <span class="value">{{ n(day.requests) }}</span>
                    </li>
                </ol>
                <h3>Accounts</h3>
                <dl class="tiles">
                    <div class="tile"><dt>Linked and read</dt><dd>{{ n(data.steamgifts.linked) }}</dd></div>
                    <div class="tile"><dt>Waiting for the first read</dt><dd>{{ n(data.steamgifts.notCrawled) }}</dd></div>
                    <div class="tile"><dt>Not looked up yet</dt><dd>{{ n(data.steamgifts.pending) }}</dd></div>
                    <div class="tile"><dt>No steamgifts account</dt><dd>{{ n(data.steamgifts.notFound) }}</dd></div>
                </dl>
            </section>

            <section class="card" aria-labelledby="ad-data">
                <h2 id="ad-data">Data</h2>
                <dl class="tiles">
                    <div class="tile"><dt>Giveaways</dt><dd>{{ n(data.data.giveaways) }}</dd></div>
                    <div class="tile"><dt>Wins (without DLCs)</dt><dd>{{ n(data.data.wins) }}</dd></div>
                    <div class="tile"><dt>Wins with a status</dt><dd>{{ statusShare }}</dd></div>
                    <div class="tile"><dt>DLC wins (hidden)</dt><dd>{{ n(data.data.dlc_wins) }}</dd></div>
                    <div class="tile"><dt>Invite-only giveaways</dt><dd>{{ n(data.data.invite_only) }}</dd></div>
                </dl>
            </section>

            <section class="card" aria-labelledby="ad-worker">
                <h2 id="ad-worker">Worker and queue</h2>
                <p class="lead" :class="`state-${data.worker.state}`">{{ WORKER_TEXT[data.worker.state] }}</p>
                <table v-if="data.worker.tasks.length">
                    <thead>
                        <tr>
                            <th scope="col">Task</th>
                            <th scope="col" class="num">Waiting</th>
                            <th scope="col" class="num">Running</th>
                            <th scope="col" class="num">Failed</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="task in data.worker.tasks" :key="task.task">
                            <th scope="row">{{ task.task }}</th>
                            <td class="num">{{ n(task.queued) }}</td>
                            <td class="num">{{ n(task.running) }}</td>
                            <td class="num">{{ n(task.failed) }}</td>
                        </tr>
                    </tbody>
                </table>
                <p v-else-if="data.worker.state !== 'unknown'" class="muted">No jobs in the queue.</p>
                <p v-if="data.worker.oldest_queued_at" class="muted">Oldest waiting job: due {{ ago(data.worker.oldest_queued_at) }}</p>
                <h3>Schedules</h3>
                <table>
                    <thead>
                        <tr>
                            <th scope="col">Task</th>
                            <th scope="col">Last run</th>
                            <th scope="col">Next run</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="schedule in data.worker.schedules" :key="`${schedule.task}:${schedule.period}`">
                            <th scope="row">{{ schedule.task }}<span v-if="schedule.period" class="muted"> ({{ schedule.period }})</span></th>
                            <td>{{ utc(schedule.last_run_at) }}</td>
                            <td>{{ utc(schedule.next_run_at) }}</td>
                        </tr>
                    </tbody>
                </table>
            </section>

            <section class="card" aria-labelledby="ad-syncs">
                <h2 id="ad-syncs">Failed syncs</h2>
                <p class="muted">Failed syncs are not retried; the next nightly sync takes the user again.</p>
                <p v-if="!data.failed_syncs.length" class="muted">No failed syncs.</p>
                <table v-else>
                    <thead>
                        <tr>
                            <th scope="col">User</th>
                            <th scope="col">Message</th>
                            <th scope="col">When</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr v-for="failure in data.failed_syncs" :key="failure.steam_id">
                            <th scope="row"><RouterLink :to="`/u/${failure.steam_id}`">{{ failure.display_name }}</RouterLink></th>
                            <td class="message">{{ failure.message ?? '–' }}</td>
                            <td>{{ ago(failure.at) }}</td>
                        </tr>
                    </tbody>
                </table>
            </section>
        </div>
        </template>
    </main>
</template>

<style scoped>
.admin-page {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 14px;
    width: 100%;
    max-width: 1120px;
    margin: 0 auto;
    padding: 21px;
    font-family: 'Inter Variable', 'Helvetica Neue', Helvetica, Arial, sans-serif;
    font-size: 14px;
    color: var(--text);
}

.head {
    display: flex;
    align-items: center;
    gap: 10px;
}

.head .updated {
    margin-left: auto;
}

h1,
h2,
h3 {
    margin: 0;
    font-family: 'Barlow Condensed', 'Helvetica Neue', Arial, sans-serif;
    font-weight: 600;
    letter-spacing: 0.02em;
}

h1 {
    font-size: 32px;
}

h2 {
    font-size: 18px;
}

h3 {
    font-size: 15px;
    color: var(--muted);
}

.cards {
    /* two columns the cards flow down, so a short card leaves no hole beside a tall one */
    columns: 2 380px;
    column-gap: 14px;
}

.card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-width: 0;
    margin-bottom: 14px;
    padding: 14px;
    overflow-x: auto;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    break-inside: avoid;
}

.muted {
    color: var(--muted);
}

p {
    margin: 0;
}

.lead {
    font-size: 15px;
}

.state-stalled {
    color: var(--danger);
}

.tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(140px, 1fr));
    gap: 10px;
    margin: 0;
}

.tile {
    padding: 8px 10px;
    background: var(--surface-2);
    border-radius: 6px;
}

.tile dt {
    font-size: 12px;
    font-weight: 400;
    color: var(--muted);
}

.tile dd {
    margin: 0;
    font-size: 22px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
}

.bar-chart {
    display: grid;
    gap: 4px;
    margin: 0;
    padding: 0;
    list-style: none;
}

.bar {
    display: grid;
    grid-template-columns: 52px 1fr 40px;
    align-items: center;
    gap: 8px;
    font-size: 12px;
}

.bar .name {
    color: var(--muted);
}

.bar .track {
    height: 10px;
    background: var(--surface-2);
    border-radius: 3px;
}

.bar .fill {
    display: block;
    height: 100%;
    background: var(--accent);
    border-radius: 3px;
}

.bar .value {
    text-align: right;
    font-variant-numeric: tabular-nums;
}

table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
}

th,
td {
    padding: 5px 8px;
    text-align: left;
    border-bottom: 1px solid var(--border);
}

thead th {
    font-weight: 600;
    color: var(--muted);
}

tbody th {
    font-weight: 600;
}

.num {
    text-align: right;
    font-variant-numeric: tabular-nums;
}

.message {
    word-break: break-word;
}

.button {
    padding: 4px 10px;
    color: var(--text);
    background: transparent;
    border: 1px solid var(--border);
    border-radius: 4px;
    cursor: pointer;
}

.button:hover {
    background: var(--surface-3);
}

.tabs {
    display: flex;
    gap: 4px;
    border-bottom: 1px solid var(--border);
}

.tab {
    margin-bottom: -1px;
    padding: 6px 14px;
    color: var(--muted);
    text-decoration: none;
    border-bottom: 2px solid transparent;
}

.tab:hover {
    color: var(--text);
    text-decoration: none;
}

.tab.on {
    color: var(--text);
    border-bottom-color: var(--accent);
}

/* packages tab */
.packages-help {
    margin: 0 0 12px;
    line-height: 1.5;
}

.apps {
    display: flex;
    gap: 6px;
}

.apps .filter {
    min-width: 0;
}

.save {
    padding: 4px 12px;
    color: #fff;
    background: var(--accent);
    border: 0;
    border-radius: 6px;
    cursor: pointer;
}

.save:disabled {
    opacity: 0.45;
    cursor: default;
}

.app-names {
    margin: 6px 0 0;
    padding-left: 18px;
    font-size: 12px;
}

.error {
    margin-top: 4px;
    color: var(--danger);
    font-size: 12px;
}

.phone-only {
    display: none;
}

/* phones: a package per block, its field full width */
@media (max-width: 575px) {
    .packages-table thead {
        display: none;
    }

    .packages-table,
    .packages-table tbody,
    .packages-table tr,
    .packages-table th,
    .packages-table td {
        display: block;
        width: 100%;
    }

    .packages-table tr {
        padding: 10px 0;
        border-bottom: 1px solid var(--border);
    }

    .packages-table th,
    .packages-table td {
        padding: 2px 0;
        border: 0;
    }

    .packages-table .wins {
        text-align: left;
        color: var(--muted);
    }

    .phone-only {
        display: inline;
    }

    .apps .filter {
        max-width: none;
    }
}

.users-head {
    display: flex;
    align-items: center;
    gap: 12px;
}

.filter {
    flex: 1;
    max-width: 360px;
    padding: 5px 10px;
    color: var(--text);
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: 6px;
}

.user {
    display: inline-flex;
    align-items: center;
    gap: 8px;
}

.avatar {
    width: 24px;
    height: 24px;
    border-radius: 50%;
}

.steam-id {
    font-size: 11px;
    font-weight: 400;
    font-variant-numeric: tabular-nums;
}

/* far from Save: it takes the package off the timeline */
.dlc-cell {
    width: 1%;
    padding-left: 24px;
    text-align: right;
    white-space: nowrap;
}

.dlc-button {
    padding: 3px 10px;
    color: var(--danger);
    background: none;
    border: 1px solid var(--danger);
    border-radius: 6px;
    cursor: pointer;
}

.dlc-button:hover:not(:disabled) {
    color: #fff;
    background: var(--danger);
}

.dlc-button:disabled {
    opacity: 0.45;
    cursor: default;
}

.not-found {
    margin-top: 80px;
    text-align: center;
    font-size: 18px;
}

a {
    color: var(--link);
}
</style>
