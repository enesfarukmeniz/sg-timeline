<script setup lang="ts">
import {computed, onBeforeUnmount, reactive, ref, watch, type Directive} from 'vue';

import type {GameStatus, Win} from '../../src/shared/api.ts';
import {fetchJson} from '../api.ts';
import dayjs from '../dates.ts';

const props = defineProps<{steamId: string}>();

type Badge = 'success' | 'danger' | 'warning' | 'primary' | 'default';

const BADGES: Record<GameStatus, Badge> = {active: 'warning', blacklisted: 'danger', beaten: 'success', backlog: 'primary'};

// filter buttons, in display order; games with an unknown status (grey) are always shown
const FILTERS: {badge: Badge; title: string}[] = [
    {badge: 'success', title: 'Beaten'},
    {badge: 'danger', title: 'Blacklisted'},
    {badge: 'warning', title: 'Active'},
    {badge: 'primary', title: 'Backlog'},
];

// names come from steamgifts HTML and may contain entities (&amp;, &#x2122;); show them as plain text
const parser = new DOMParser();
const decode = (html: string | null) => parser.parseFromString(html ?? '', 'text/html').documentElement.textContent ?? '';

function formatPlaytime(minutes: number | null): string {
    if (minutes === null || minutes === -1) {
        return 'N/A';
    }
    return `${Math.trunc(minutes / 60)}h ${minutes % 60}m`;
}

interface PackageGameRow {
    key: number;
    name: string;
    badge: Badge;
    playtime_text: string;
}

interface TimelineEvent extends Omit<Win, 'name' | 'creator_name' | 'image_url' | 'games'> {
    name: string;
    creator_name: string;
    image_url: string;
    badge: Badge;
    win_date: string;
    playtime_text: string;
    games: PackageGameRow[];
    mix: {badge: Badge; share: number}[]; // empty unless the package's games differ in status
}

// a package whose games have different statuses: each status's share of its games, in filter order
function statusMix(games: PackageGameRow[]): {badge: Badge; share: number}[] {
    const order: Badge[] = [...FILTERS.map((f) => f.badge), 'default'];
    const mix = order.map((badge) => ({badge, share: games.filter((g) => g.badge === badge).length / games.length}))
        .filter((part) => part.share > 0);
    return mix.length > 1 ? mix : [];
}

// each status a hard-edged part as big as its share: slices of the trophy, bands across the card
function hardStops(mix: {badge: Badge; share: number}[], colour: 'badge' | 'tint') {
    let at = 0;
    return mix.map(({badge, share}) => `var(--${colour}-${badge}) ${at * 100}% ${(at += share) * 100}%`).join(', ');
}

const badgeStyle = (mix: {badge: Badge; share: number}[]) => ({backgroundImage: `conic-gradient(${hardStops(mix, 'badge')})`});
const panelStyle = (mix: {badge: Badge; share: number}[]) => ({backgroundImage: `linear-gradient(to right, ${hardStops(mix, 'tint')})`});

const wins = ref<TimelineEvent[]>([]);
const shown = reactive<Partial<Record<Badge, boolean>>>(Object.fromEntries(FILTERS.map((f) => [f.badge, true])));
const reversed = ref(false);

watch(() => props.steamId, async (steamId) => {
    wins.value = (await fetchJson<Win[]>(`/api/users/${steamId}/wins`)).map((win) => ({
        ...win,
        name: decode(win.name),
        creator_name: decode(win.creator_name),
        image_url: win.image_url ?? '/img/capsule_qm.png',
        badge: win.status ? BADGES[win.status] : 'default',
        win_date: dayjs.utc(win.ended_at).format('DD MMMM YYYY'),
        playtime_text: formatPlaytime(win.playtime),
        games: (win.games ?? []).map((game) => ({
            key: game.app_id,
            name: game.name ?? `App ${game.app_id}`,
            badge: game.status ? BADGES[game.status] : 'default',
            playtime_text: formatPlaytime(game.playtime),
        })),
        mix: [],
    })).map((event) => ({...event, mix: statusMix(event.games)}));
}, {immediate: true});

const events = computed(() => {
    // a package with games of several statuses shows under each of them
    const visible = wins.value.filter((win) => (win.mix.length ? win.mix.map((part) => part.badge) : [win.badge])
        .some((badge) => shown[badge] ?? true));
    return reversed.value ? visible.reverse() : visible;
});

// badges and panels animate in when a quarter of them is on screen, and reset once they leave it
const revealed = reactive<Record<string, boolean>>({});
const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
        const key = (entry.target as HTMLElement).dataset.reveal!;
        if (entry.intersectionRatio >= 0.25) {
            revealed[key] = true;
        } else if (!entry.isIntersecting) {
            revealed[key] = false;
        }
    }
}, {threshold: [0, 0.25]});

const vReveal: Directive<HTMLElement> = {
    mounted: (el) => observer.observe(el),
    beforeUnmount: (el) => observer.unobserve(el),
};
const revealClass = (key: string) => (revealed[key] ? 'bounce-in' : 'timeline-hidden');

onBeforeUnmount(() => observer.disconnect());
</script>

<template>
    <div class="buttons">
        <timeline-badge class="sort" @click="reversed = !reversed">
            <div class="timeline-badge">
                <i class="fa" :class="reversed ? 'fa-sort-desc' : 'fa-sort-asc'"></i>
            </div>
        </timeline-badge>

        <timeline-badge v-for="filter in FILTERS" :key="filter.badge" :class="[filter.badge, {marked: !shown[filter.badge]}]"
                        :title="filter.title" @click="shown[filter.badge] = !shown[filter.badge]">
            <div class="timeline-badge">
                <i class="fa fa-trophy"></i>
            </div>
        </timeline-badge>
    </div>

    <ul class="timeline">
        <timeline-event v-for="(event, index) in events" :key="event.code">
            <li class="timeline-event" :class="{'timeline-inverted': index % 2 === 1}">
                <timeline-badge v-reveal :data-reveal="`${event.code}-badge`"
                                :class="[event.badge, revealClass(`${event.code}-badge`)]"
                                :style="event.mix.length ? badgeStyle(event.mix) : undefined">
                    <div class="timeline-badge">
                        <i class="fa fa-trophy"></i>
                    </div>
                </timeline-badge>

                <timeline-panel v-reveal :data-reveal="`${event.code}-panel`"
                                :class="[event.status, revealClass(`${event.code}-panel`)]"
                                :style="event.mix.length ? panelStyle(event.mix) : undefined">
                    <div class="timeline-panel">
                        <timeline-heading>
                            <div class="timeline-heading">
                                <div class="sg-icons">
                                    <span v-if="event.types.includes('group')" class="sg-icon group-ga">
                                        <i class="fa fa-fw fa-user"></i>
                                    </span>
                                    <span v-if="event.types.includes('whitelist')" class="sg-icon whitelist-ga">
                                        <i class="fa fa-fw fa-heart"></i>
                                    </span>
                                    <span v-if="event.types.includes('private')" class="sg-icon private-ga">
                                        <i class="fa fa-fw fa-lock"></i>
                                    </span>
                                    <span v-if="event.types.includes('region')" class="sg-icon region-ga">
                                        <i class="fa fa-fw fa-globe"></i>
                                    </span>
                                    <span v-if="event.level > 0" class="sg-icon level-ga">
                                        Level {{ event.level }}+
                                    </span>
                                </div>
                                <h4>
                                    <a v-if="event.url" class="giveaway-link" target="_blank"
                                       :href="event.url">{{ event.name }}</a>
                                    <template v-else>{{ event.name }}</template>
                                </h4>
                            </div>
                        </timeline-heading>
                        <p>
                            <a target="_blank" :href="event.store_url">
                                <img class="img-responsive" loading="lazy" :src="event.image_url" alt="">
                            </a>
                        </p>
                        <div>
                            Played {{ event.playtime_text }}
                        </div>
                        <ul v-if="event.games.length" class="package-games" :class="{many: event.games.length > 3}">
                            <li v-for="game in event.games" :key="game.key" :title="`${game.name}: ${game.playtime_text}`">
                                <span class="game-dot" :class="`game-dot-${game.badge}`"></span>
                                <span class="game-name">{{ game.name }}</span>
                                <span class="text-muted game-time">{{ game.playtime_text }}</span>
                            </li>
                        </ul>
                        <div>
                            From <a target="_blank" :href="event.creator_profile_url">{{ event.creator_name }}</a>
                        </div>
                        <p>
                            <small class="text-muted"><i class="glyphicon glyphicon-time"></i>{{ event.win_date }}</small>
                        </p>
                    </div>
                </timeline-panel>
            </li>
        </timeline-event>
    </ul>
</template>
