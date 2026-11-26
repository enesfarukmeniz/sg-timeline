<script setup lang="ts">
import '@fontsource-variable/inter/index.css';
import {onMounted} from 'vue';

import {currentProfile} from '../current-profile.ts';
import {loadSession, session, signIn, signOut} from '../session.ts';

// The bar across the top, like steamlib's: word mark and whose timeline is shown (with their Steam
// and steamgifts links) on the left; the account on the right (own timeline, admin, settings,
// log out; or sign in).

onMounted(() => void loadSession());
</script>

<template>
    <header class="app-header">
        <RouterLink to="/" class="word-mark" aria-label="sg-timeline home">sg-timeline</RouterLink>

        <div class="profile">
            <template v-if="currentProfile">
                <span class="divider" aria-hidden="true"></span>
                <img v-if="currentProfile.avatar_url" class="avatar" :src="currentProfile.avatar_url" alt="">
                <span class="name">{{ currentProfile.display_name }}</span>
                <a class="icon small" target="_blank" title="Steam profile" aria-label="Steam profile"
                   :href="`https://steamcommunity.com/profiles/${currentProfile.steam_id}`">
                    <i class="fa fa-steam"></i>
                </a>
                <!-- steamgifts sends /go/user/<steamid64> to the profile, whatever the username is now -->
                <a v-if="currentProfile.sg_state === 'linked'" class="icon small" target="_blank"
                   title="steamgifts profile" aria-label="steamgifts profile"
                   :href="`https://www.steamgifts.com/go/user/${currentProfile.steam_id}`">
                    <i class="fa fa-gift"></i>
                </a>
            </template>
        </div>

        <div v-if="session.loaded" class="account">
            <template v-if="session.me">
                <!-- own timeline: the avatar, unless that timeline is already shown -->
                <RouterLink v-if="currentProfile?.steam_id !== session.me.steam_id" :to="`/u/${session.me.steam_id}`"
                            class="icon me" title="Your timeline" aria-label="Your timeline">
                    <img v-if="session.me.avatar_url" class="avatar" :src="session.me.avatar_url" alt="">
                    <i v-else class="fa fa-user"></i>
                </RouterLink>
            </template>
            <button v-else type="button" class="sign-in" @click="signIn()">
                <i class="fa fa-steam"></i> Sign in with Steam
            </button>
            <RouterLink v-if="session.me?.is_admin" to="/admin" class="icon" aria-label="Admin" title="Admin">
                <i class="fa fa-shield"></i>
            </RouterLink>
            <RouterLink to="/settings" class="icon" aria-label="Settings" title="Settings">
                <i class="fa fa-cog"></i>
            </RouterLink>
            <button v-if="session.me" type="button" class="icon" aria-label="Log out" title="Log out" @click="signOut()">
                <i class="fa fa-sign-out"></i>
            </button>
        </div>
    </header>
</template>

<style scoped>
.app-header {
    display: flex;
    align-items: center;
    gap: 14px;
    height: 52px;
    padding: 0 14px;
    font-family: 'Inter Variable', 'Helvetica Neue', Helvetica, Arial, sans-serif;
    font-size: 14px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
}

.word-mark {
    font-size: 18px;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: var(--accent);
    text-decoration: none;
}

.profile {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    min-width: 0;
}

.divider {
    width: 1px;
    height: 22px;
    margin: 0 4px;
    background: var(--border);
}

.account {
    display: flex;
    align-items: center;
    gap: 4px;
}

.me {
    width: 36px;
    height: 36px;
    margin-right: 4px;
}

.avatar {
    width: 28px;
    height: 28px;
    border-radius: 50%;
}

.name {
    max-width: 16rem;
    overflow: hidden;
    font-weight: 600;
    white-space: nowrap;
    text-overflow: ellipsis;
}

.icon {
    display: grid;
    width: 32px;
    height: 30px;
    place-items: center;
    padding: 0;
    color: var(--muted);
    background: transparent;
    border: 0;
    border-radius: 6px;
    cursor: pointer;
}

.icon .fa {
    font-size: 16px;
}

.icon.small {
    width: 26px;
    height: 26px;
}

.icon.small .fa {
    font-size: 15px;
}

.icon:hover,
.icon.router-link-active {
    color: var(--text);
    background: var(--surface-2);
}

.sign-in {
    margin-right: 6px;
    padding: 5px 12px;
    font-weight: 600;
    color: #ffffff;
    background: var(--accent);
    border: 0;
    border-radius: 6px;
    cursor: pointer;
}

.sign-in:hover {
    filter: brightness(1.1);
}
</style>
