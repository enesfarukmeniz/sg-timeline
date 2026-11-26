<script setup lang="ts">
import {ref} from 'vue';

// A short notice about the cookies. sg-timeline only uses what it needs to work (the sign-in
// session, and the login state while at Steam) and keeps the theme choice in local storage: no
// tracking, nothing optional to consent to, so this informs and is dismissed once per browser.

const STORAGE_KEY = 'sg-timeline.cookie-notice';

function seen(): boolean {
    try {
        return localStorage.getItem(STORAGE_KEY) === 'seen';
    } catch {
        return false;
    }
}

const visible = ref(!seen());

function dismiss() {
    visible.value = false;
    try {
        localStorage.setItem(STORAGE_KEY, 'seen');
    } catch {
        // storage unavailable: shown again next time
    }
}
</script>

<template>
    <div v-if="visible" class="cookie-notice" role="region" aria-label="Cookies">
        <i class="fa fa-info-circle" aria-hidden="true"></i>
        <p>
            sg-timeline only uses the cookies it needs to keep you signed in, and remembers your theme in this
            browser. No tracking, no ads.
        </p>
        <button type="button" @click="dismiss">Got it</button>
    </div>
</template>

<style scoped>
.cookie-notice {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 900;
    display: flex;
    align-items: center;
    gap: 12px;
    max-width: 440px;
    padding: 12px 14px;
    font-family: 'Inter Variable', 'Helvetica Neue', Helvetica, Arial, sans-serif;
    font-size: 13px;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
}

.fa {
    font-size: 18px;
    color: var(--muted);
}

p {
    margin: 0;
    line-height: 1.45;
}

button {
    flex-shrink: 0;
    padding: 5px 12px;
    font-weight: 600;
    color: #ffffff;
    background: var(--accent);
    border: 0;
    border-radius: 6px;
    cursor: pointer;
}

button:hover {
    filter: brightness(1.1);
}
</style>
