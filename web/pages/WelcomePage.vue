<script setup lang="ts">
import '@fontsource/barlow-condensed/600.css';
import '@fontsource-variable/inter/index.css';
import {computed, onMounted, ref} from 'vue';
import {useRoute, useRouter} from 'vue-router';

import type {StatusSource, StatusSourceCheck} from '../../src/shared/api.ts';
import {fetchJson, sendJson} from '../api.ts';
import StatusSourceChoices from '../components/StatusSourceChoices.vue';
import {session} from '../session.ts';
import {STATUS_SOURCE_OPTIONS} from '../status-sources.ts';

// Right after the first sign-in: where the game statuses come from. The sources the user has an
// account on are marked, and the suggested one (steamlib first, then BLAEO) is picked already.

const route = useRoute();
const router = useRouter();
const me = computed(() => session.me!);

const check = ref<StatusSourceCheck | null>(null);
const checking = ref(true);
const choice = ref<StatusSource>('none');
const saving = ref(false);
const failed = ref(false);

const NOTES = {
    found: {text: 'account found', found: true},
    not_found: {text: 'no account found', found: false},
    unknown: {text: "couldn't check", found: false},
} as const;

const options = computed(() => STATUS_SOURCE_OPTIONS
    .filter((option) => option.value !== 'steamlib' || check.value?.steamlib !== 'unavailable')
    .map((option) => {
        const state = option.value === 'none' ? undefined : check.value?.[option.value];
        return {...option, ...(state && state !== 'unavailable' ? {note: NOTES[state]} : {})};
    }));

const noAccount = computed(() => check.value !== null && check.value.suggested === 'none');

onMounted(async () => {
    try {
        check.value = await fetchJson<StatusSourceCheck>('/api/me/status-sources');
        choice.value = check.value.suggested;
    } catch {
        // no suggestion: the user picks without the hints
    } finally {
        checking.value = false;
    }
});

function returnTo(): string {
    const target = route.query.returnTo;
    return typeof target === 'string' && target.startsWith('/') && !target.startsWith('//') && !target.startsWith('/welcome')
        ? target : `/u/${me.value.steam_id}`;
}

async function save() {
    saving.value = true;
    failed.value = false;
    try {
        await sendJson('PATCH', '/api/me', {status_source: choice.value});
        session.me!.status_source = choice.value;
        session.me!.status_source_chosen = true;
        await router.replace(returnTo());
    } catch {
        failed.value = true;
    } finally {
        saving.value = false;
    }
}
</script>

<template>
    <main class="welcome-page">
        <h1>Welcome, {{ me.display_name }}</h1>

        <section class="card" aria-labelledby="welcome-statuses">
            <h2 id="welcome-statuses">Where do your game statuses come from?</h2>
            <p class="explain">
                Your timeline shows each game you won as beaten, blacklisted, backlog or active. Pick where sg-timeline
                reads that from; you can change it any time in Settings.
            </p>

            <p v-if="checking" class="muted explain"><i class="fa fa-spinner fa-spin"></i> Looking for your accounts…</p>
            <template v-else>
                <StatusSourceChoices v-model="choice" :options="options" :disabled="saving" labelledby="welcome-statuses"/>
                <p v-if="noAccount" class="muted explain">
                    No account found for your Steam account. You can keep your lists on
                    <a href="https://www.backlog-assassins.net" target="_blank" rel="noopener">BLAEO</a>
                    and switch to it in Settings later.
                </p>
                <div class="actions">
                    <button type="button" class="button primary" :disabled="saving" @click="save">Continue</button>
                    <span v-if="failed" class="error" role="alert">Could not save. Please try again.</span>
                </div>
            </template>
        </section>
    </main>
</template>

<style scoped>
.welcome-page {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 14px;
    width: 100%;
    max-width: 672px;
    margin: 0 auto;
    padding: 21px;
    font-family: 'Inter Variable', 'Helvetica Neue', Helvetica, Arial, sans-serif;
    font-size: 14px;
    color: var(--text);
}

h1,
h2 {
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

.card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
}

.explain {
    margin: 0;
}

.muted {
    color: var(--muted);
}

.actions {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 4px;
}

.button {
    padding: 5px 14px;
    border: 1px solid transparent;
    border-radius: 4px;
    cursor: pointer;
}

.button.primary {
    color: #ffffff;
    background: var(--accent);
}

.button.primary:hover {
    filter: brightness(1.1);
}

.button:disabled {
    opacity: 0.6;
    cursor: wait;
}

.error {
    color: var(--danger);
}

a {
    color: var(--link);
}
</style>
