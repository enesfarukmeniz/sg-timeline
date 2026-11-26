<script setup lang="ts">
import '@fontsource/barlow-condensed/600.css';
import '@fontsource-variable/inter/index.css';
import {computed, onBeforeUnmount, ref} from 'vue';

import type {StatusSource} from '../../src/api-types.ts';
import {sendJson} from '../api.ts';
import {confirm} from '../confirm.ts';
import ThemeSwitch from '../components/ThemeSwitch.vue';
import {loadSession, session, signIn, signOut, signOutEverywhere} from '../session.ts';

// `/settings`: the theme (for everyone), and for a signed-in user their profile's privacy, their
// sessions and the account itself. Laid out like steamlib's settings page.

void loadSession();

const me = computed(() => session.me);
const profilePath = computed(() => (me.value ? `/u/${me.value.steam_id}` : ''));
const saving = ref(false);

// short notices at the bottom of the page, like steamlib's
const notice = ref<{text: string; error: boolean} | null>(null);
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
function notify(text: string, error = false) {
    notice.value = {text, error};
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice.value = null; }, 3000);
}
onBeforeUnmount(() => clearTimeout(noticeTimer));

async function setPublic(isPublic: boolean) {
    saving.value = true;
    try {
        await sendJson('PATCH', '/api/me', {is_public: isPublic});
        session.me!.is_public = isPublic;
        notify(isPublic ? 'Profile is now public' : 'Profile is now private');
    } catch {
        notify('Could not save. Please try again.', true);
    } finally {
        saving.value = false;
    }
}

const STATUS_SOURCES: {value: StatusSource; label: string; explain: string}[] = [
    {value: 'steamlib', label: 'steamlib', explain: 'From your steamlib library, matched by your Steam account.'},
    {
        value: 'blaeo', label: 'BLAEO',
        explain: 'From your lists on Backlog Assassins Extraordinaire: completed and beaten count as beaten, '
            + "won't play as blacklisted, unfinished as active, never played and uncategorized as backlog.",
    },
    {value: 'none', label: "Don't sync", explain: 'Statuses stay as they are.'},
];

async function setStatusSource(source: StatusSource) {
    saving.value = true;
    try {
        await sendJson('PATCH', '/api/me', {status_source: source});
        session.me!.status_source = source;
        notify(source === 'none' ? 'Statuses are no longer synced' : 'Statuses are read again in a moment');
    } catch {
        notify('Could not save. Please try again.', true);
    } finally {
        saving.value = false;
    }
}

async function copyLink() {
    try {
        await navigator.clipboard.writeText(`${window.location.origin}${profilePath.value}`);
        notify('Profile link copied');
    } catch {
        notify('Could not copy the link; select it and copy it instead.', true);
    }
}

async function logOutEverywhere() {
    const ok = await confirm({
        title: 'Log out everywhere?',
        content: 'This signs your account out on every device and browser, including this one.',
        confirmText: 'Log out everywhere',
        destructive: true,
    });
    if (ok) {
        await signOutEverywhere();
    }
}

async function deleteAccount() {
    const ok = await confirm({
        title: 'Delete your account?',
        content: 'Your timeline, statuses and statistics are removed for good. Signing in again starts a new, empty account.',
        confirmText: 'Delete account',
        destructive: true,
    });
    if (!ok) {
        return;
    }
    try {
        await sendJson('DELETE', '/api/me');
        window.location.href = '/';
    } catch {
        notify('Could not delete the account. Please try again.', true);
    }
}
</script>

<template>
    <main class="settings-page">
        <h1>Settings</h1>

        <section class="card" aria-labelledby="st-appearance">
            <h2 id="st-appearance">Appearance</h2>
            <div class="st-row">
                <ThemeSwitch/>
                <span class="muted">System follows your device; Light and Dark stay as you choose. Saved in this browser.</span>
            </div>
        </section>

        <template v-if="session.loaded">
            <template v-if="me">
                <section class="card" aria-labelledby="st-profile">
                    <h2 id="st-profile">Profile</h2>
                    <div class="st-row">
                        <button type="button" role="switch" class="switch" :class="{on: me.is_public}"
                                :aria-checked="me.is_public" :disabled="saving" aria-labelledby="st-public"
                                @click="setPublic(!me.is_public)">
                            <span class="knob"></span>
                        </button>
                        <span id="st-public" class="what">Public profile</span>
                    </div>
                    <p class="explain">
                        <template v-if="me.is_public">
                            Anyone with the address can see your timeline and its statistics.
                        </template>
                        <template v-else>
                            Your profile is private: to everyone else it looks like it doesn't exist. Your timeline works
                            as usual for you.
                        </template>
                    </p>
                    <div class="st-row">
                        <span class="muted">Your profile:</span>
                        <RouterLink :to="profilePath">{{ profilePath }}</RouterLink>
                        <button type="button" class="small-button" @click="copyLink">
                            <i class="fa fa-clipboard"></i> Copy link
                        </button>
                    </div>
                </section>

                <section class="card" aria-labelledby="st-statuses">
                    <h2 id="st-statuses">Game statuses</h2>
                    <p class="muted explain">Where beaten, blacklisted, backlog and active come from. They are read every night.</p>
                    <div class="choices" role="radiogroup" aria-labelledby="st-statuses">
                        <label v-for="option in STATUS_SOURCES" :key="option.value" class="choice"
                               :class="{on: me.status_source === option.value}">
                            <input type="radio" name="status-source" :value="option.value" :disabled="saving"
                                   :checked="me.status_source === option.value" @change="setStatusSource(option.value)">
                            <span>
                                <span class="what">{{ option.label }}</span>
                                <span class="muted choice-explain">{{ option.explain }}</span>
                            </span>
                        </label>
                    </div>
                </section>

                <section class="card" aria-labelledby="st-account">
                    <h2 id="st-account">Account</h2>
                    <p class="muted explain">Signed in with Steam as {{ me.display_name }}.</p>
                    <div class="st-row">
                        <button type="button" class="button" @click="signOut()">Log out</button>
                        <button type="button" class="button danger-soft" @click="logOutEverywhere">Log out everywhere</button>
                    </div>
                    <div class="st-row delete">
                        <button type="button" class="button danger" @click="deleteAccount">Delete account</button>
                        <span class="muted">Removes your timeline, statuses and statistics for good.</span>
                    </div>
                </section>
            </template>

            <section v-else class="card info">
                <h2>Sign in for your profile settings</h2>
                <p class="explain"><a href="#" @click.prevent="signIn('/settings')">Sign in with Steam</a></p>
            </section>
        </template>

        <div v-if="notice" class="notice" :class="{error: notice.error}" role="status">{{ notice.text }}</div>
    </main>
</template>

<style scoped>
.settings-page {
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 14px;
    width: 100%;
    max-width: 672px; /* steamlib: 48rem on a 14 px base */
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

.st-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
}

.what {
    font-weight: 600;
}

.explain {
    margin: 0;
}

.muted {
    color: var(--muted);
}

/* status source choices */
.choices {
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.choice {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    margin: 0;
    padding: 8px 10px;
    font-weight: 400;
    border: 1px solid var(--border);
    border-radius: 6px;
    cursor: pointer;
}

.choice.on {
    border-color: var(--accent);
    background: var(--surface-2);
}

.choice input {
    margin-top: 3px;
    accent-color: var(--accent);
}

.choice-explain {
    display: block;
    margin-top: 2px;
    font-size: 13px;
}

/* toggle switch */
.switch {
    position: relative;
    width: 40px;
    height: 22px;
    padding: 0;
    background: var(--switch-off);
    border: 0;
    border-radius: 999px;
    cursor: pointer;
    transition: background-color 0.2s;
}

.switch.on {
    background: var(--accent);
}

.switch:disabled {
    opacity: 0.6;
    cursor: wait;
}

.switch .knob {
    position: absolute;
    top: 3px;
    left: 3px;
    width: 16px;
    height: 16px;
    background: #ffffff;
    border-radius: 50%;
    transition: transform 0.2s;
}

.switch.on .knob {
    transform: translateX(18px);
}

/* buttons */
.button,
.small-button {
    color: var(--text);
    background: transparent;
    border: 1px solid var(--border);
    border-radius: 4px;
    cursor: pointer;
}

.button {
    padding: 4px 10px;
}

.small-button {
    padding: 1px 7px;
    font-size: 12px;
    background: var(--surface-2);
    border-color: transparent;
}

.button:hover,
.small-button:hover {
    background: var(--surface-3);
}

.button.danger-soft {
    color: var(--danger);
    background: var(--danger-soft);
    border-color: transparent;
}

.button.danger {
    color: #ffffff;
    background: var(--danger);
    border-color: transparent;
}

.button.danger:hover {
    filter: brightness(1.1);
}

.delete {
    margin-top: 4px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
}

.info h2 {
    font-size: 16px;
}

.notice {
    position: fixed;
    bottom: 24px;
    left: 50%;
    padding: 8px 14px;
    color: var(--text);
    background: var(--surface-3);
    border: 1px solid var(--border);
    border-radius: 6px;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.3);
    transform: translateX(-50%);
}

.notice.error {
    color: #ffffff;
    background: var(--danger);
    border-color: transparent;
}

a {
    color: var(--link);
}
</style>
