import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {defineConfig} from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
    root: fileURLToPath(new URL('./web', import.meta.url)),
    // outside the project: `node --watch` in npm run dev would restart on every cache write
    cacheDir: join(tmpdir(), 'sg-timeline-vite'),
    build: {
        outDir: fileURLToPath(new URL('./dist/web', import.meta.url)),
        emptyOutDir: true,
    },
    plugins: [
        vue({
            template: {
                compilerOptions: {
                    // the timeline markup and CSS (from angular-timeline) use these element names
                    isCustomElement: (tag) => tag.startsWith('timeline-'),
                },
            },
        }),
    ],
});
