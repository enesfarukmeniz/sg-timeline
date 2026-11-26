import {reactive} from 'vue';

import type {Me} from '../src/shared/api.ts';
import {ApiError, fetchJson, sendJson} from './api.ts';

// the signed-in user (null: signed out), loaded once at start
export const session = reactive<{me: Me | null; loaded: boolean}>({me: null, loaded: false});

let loading: Promise<void> | null = null;

export function loadSession(): Promise<void> {
    loading ??= fetchJson<Me>('/api/me')
        .then((me) => { session.me = me; })
        .catch((error) => {
            if (!(error instanceof ApiError && error.status === 401)) throw error;
            session.me = null;
        })
        .finally(() => { session.loaded = true; });
    return loading;
}

export function signIn(returnTo = window.location.pathname) {
    window.location.href = `/api/auth/steam?returnTo=${encodeURIComponent(returnTo)}`;
}

export async function signOut() {
    await sendJson('POST', '/api/auth/logout');
    window.location.href = '/';
}

export async function signOutEverywhere() {
    await sendJson('POST', '/api/auth/logout-everywhere');
    window.location.href = '/';
}
