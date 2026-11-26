<script setup lang="ts">
import {computed, onBeforeUnmount, ref, watch} from 'vue';

import type {UserProfile} from '../../src/shared/api.ts';
import {ApiError, fetchJson} from '../api.ts';
import {currentProfile} from '../current-profile.ts';
import GameTimeline from '../components/GameTimeline.vue';
import StatisticsCarousel from '../components/StatisticsCarousel.vue';

const props = defineProps<{steamId: string}>();

const profile = ref<UserProfile | null>(null);
const notFound = ref(false);

async function load(steamId: string) {
    try {
        profile.value = await fetchJson<UserProfile>(`/api/users/${steamId}`);
        currentProfile.value = profile.value;
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
            notFound.value = true;
        } else {
            throw error;
        }
    }
}

watch(() => props.steamId, (steamId) => {
    profile.value = null;
    currentProfile.value = null;
    notFound.value = false;
    void load(steamId);
}, {immediate: true});

// why there is no timeline yet, if there is none
const waiting = computed(() => {
    const p = profile.value;
    if (!p) return null;
    const who = p.is_owner ? 'your' : 'this';
    if (p.sg_state === 'pending') return `Looking up the steamgifts account of ${who} Steam account…`;
    if (p.sg_state === 'not_found') return `There is no steamgifts account for ${who} Steam account.`;
    if (!p.crawled) return 'Reading the won giveaways from steamgifts. This can take a few minutes…';
    return null;
});

// while the first sync runs, check again every few seconds; the timeline shows up when it is done
const POLL_MS = 5000;
const polling = setInterval(() => {
    const p = profile.value;
    if (p && (p.sg_state === 'pending' || (p.sg_state === 'linked' && !p.crawled))) {
        void load(p.steam_id);
    }
}, POLL_MS);
onBeforeUnmount(() => {
    clearInterval(polling);
    currentProfile.value = null;
});
</script>

<template>
    <div class="container-fluid">
        <p v-if="notFound" class="text-center text-muted profile-message">This profile does not exist or is private.</p>
        <template v-else-if="profile">
            <p v-if="!profile.is_public" class="text-center text-muted">
                <i class="fa fa-lock"></i> This profile is private: only you can see it.
                <RouterLink to="/settings">Change</RouterLink>
            </p>

            <p v-if="waiting" class="text-center text-muted profile-message">{{ waiting }}</p>
            <template v-else>
                <StatisticsCarousel :steam-id="profile.steam_id" :key="`stats-${profile.steam_id}`"/>
                <GameTimeline :steam-id="profile.steam_id"/>
            </template>
        </template>
    </div>
</template>
