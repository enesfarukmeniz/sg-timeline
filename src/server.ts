import express from 'express';
import {makeWorkerUtils} from 'graphile-worker';
import {fileURLToPath} from 'node:url';

import {createApp} from './app.ts';
import {loadConfig} from './config.ts';
import {createDatabase} from './db/database.ts';
import {createSteamClient} from './steam.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const config = loadConfig();
// jobs are added here and run by the worker (src/worker.ts)
const workerUtils = await makeWorkerUtils({connectionString: config.DATABASE_URL});
await workerUtils.migrate();

const app = createApp(createDatabase(config.DATABASE_URL), {
    steam: createSteamClient({apiKey: config.STEAM_API_KEY, openIdUrl: config.STEAM_OPENID_URL}),
    addJob: (task, payload, options) => workerUtils.addJob(task, payload, options),
    adminSteamIds: config.ADMIN_STEAM_IDS,
    publicUrl: config.PUBLIC_URL,
    steamOpenIdUrl: config.STEAM_OPENID_URL,
});

// frontend: Vite with hot reload in development, the built files (npm run build) otherwise
if (config.NODE_ENV === 'development') {
    const {createServer} = await import('vite');
    const {default: viteConfig} = await import('../vite.config.ts');
    // inline config (configFile: false), so Vite doesn't write a temporary config file next to it
    const vite = await createServer({...viteConfig, configFile: false, server: {middlewareMode: true}, appType: 'spa'});
    app.use(vite.middlewares);
} else {
    app.use(express.static(`${root}/public`));
    // client-side routes (/u/...) get the app's index.html
    app.get('/{*path}', (req, res) => res.sendFile(`${root}/public/index.html`));
}

app.listen(config.PORT, config.HOST, () => console.log(`sg-timeline listening on http://${config.HOST}:${config.PORT}`));
