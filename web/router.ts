import {createRouter, createWebHistory} from 'vue-router';

import AdminPage from './pages/AdminPage.vue';
import HomePage from './pages/HomePage.vue';
import ProfilePage from './pages/ProfilePage.vue';
import SettingsPage from './pages/SettingsPage.vue';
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
        // admins only (ADMIN_STEAM_IDS); "page does not exist" for everyone else
        {path: '/admin', component: AdminPage, props: {tab: 'overview'}},
        {path: '/admin/users', component: AdminPage, props: {tab: 'users'}},
        {path: '/:pathMatch(.*)*', redirect: '/'},
    ],
});
