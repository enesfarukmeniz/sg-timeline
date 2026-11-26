import {createApp, watchEffect} from 'vue';

import 'bootstrap/dist/css/bootstrap.css';
import 'font-awesome/css/font-awesome.css';
import './styles/vendor/angular-timeline.css';
import './styles/vendor/angular-timeline-bootstrap.css';
import './styles/vendor/angular-timeline-animations.css';
import './styles/app.css';
import './styles/dark.css';

import App from './App.vue';
import {router} from './router.ts';
import {applyTheme} from './theme.ts';

watchEffect(applyTheme);
createApp(App).use(router).mount('#app');
