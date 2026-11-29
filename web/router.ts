import {createRouter, createWebHistory} from 'vue-router';

import AdminPage from './pages/AdminPage.vue';
import HomePage from './pages/HomePage.vue';
import ProfilePage from './pages/ProfilePage.vue';
import SettingsPage from './pages/SettingsPage.vue';
import WelcomePage from './pages/WelcomePage.vue';
import {loadSession, session} from './session.ts';

export const router = createRouter({
    history: createWebHistory(),
    routes: [
        {
            path: '/',
            component: HomePage,
            // signed in: straight to the own timeline
            beforeEnter: async (to) => {
                await loadSession();
                return session.me && !to.query.signin ? `/u/${session.me.steam_id}` : true;
            },
        },
        {path: '/u/:steamId', component: ProfilePage, props: true},
        // the theme is for everyone; profile and account settings need a login
        {path: '/settings', component: SettingsPage},
        // once, right after the first sign-in: where the game statuses come from
        {
            path: '/welcome',
            component: WelcomePage,
            beforeEnter: async () => {
                await loadSession();
                return session.me && !session.me.status_source_chosen ? true : '/';
            },
        },
        // admins only (ADMIN_STEAM_IDS); "page does not exist" for everyone else
        {path: '/admin', component: AdminPage, props: {tab: 'overview'}},
        {path: '/admin/users', component: AdminPage, props: {tab: 'users'}},
        {path: '/admin/packages', component: AdminPage, props: {tab: 'packages'}},
        {path: '/admin/packages/matched', component: AdminPage, props: {tab: 'matched'}},
        {path: '/:pathMatch(.*)*', redirect: '/'},
    ],
});

// a signed-in user who hasn't picked a status source yet does that first, then goes on
router.beforeEach(async (to) => {
    if (to.path === '/welcome') {
        return true;
    }
    try {
        await loadSession();
    } catch {
        return true;
    }
    return session.me && !session.me.status_source_chosen ? {path: '/welcome', query: {returnTo: to.fullPath}} : true;
});
