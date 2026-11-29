import express from 'express';
import {makeWorkerUtils} from 'graphile-worker';
import {fileURLToPath} from 'node:url';

import {createSteamClient} from './clients/steam.ts';
import {loadConfig} from './config.ts';
import {createDatabase} from './db/database.ts';
import {createApp} from './http/app.ts';
import {createStatusSources} from './sync/statuses.ts';

const config = loadConfig();
// jobs are queued here and run by the worker (src/worker.ts)
const workerUtils = await makeWorkerUtils({connectionString: config.DATABASE_URL});
await workerUtils.migrate();

const app = createApp(createDatabase(config.DATABASE_URL), {
    steam: createSteamClient({apiKey: config.STEAM_API_KEY, openIdUrl: config.STEAM_OPENID_URL}),
    addJob: (task, payload, options) => workerUtils.addJob(task, payload, options),
    statusSources: createStatusSources(config),
    adminSteamIds: config.ADMIN_STEAM_IDS,
    publicUrl: config.PUBLIC_URL,
    steamOpenIdUrl: config.STEAM_OPENID_URL,
});

if (config.NODE_ENV === 'development') {
    // the frontend from web/, with hot reload
    const {createServer} = await import('vite');
    const viteConfigUrl = new URL('../vite.config.ts', import.meta.url).href;
    const {default: viteConfig} = await import(viteConfigUrl);
    // inline (configFile: false), so Vite writes no temporary config file next to it
    const vite = await createServer({...viteConfig, configFile: false, server: {middlewareMode: true, allowedHosts: [new URL(config.PUBLIC_URL).hostname]}, appType: 'spa'});
    app.use(vite.middlewares);
} else {
    // the built frontend, next to this file in dist/ (npm run build)
    const webRoot = fileURLToPath(new URL('./web', import.meta.url));
    app.use(express.static(webRoot));
    // client-side routes (/u/...) get the app's index.html
    app.get('/{*path}', (req, res) => res.sendFile(`${webRoot}/index.html`));
}

app.listen(config.PORT, config.HOST, () => console.log(`sg-timeline listening on http://${config.HOST}:${config.PORT}`));
