import {promises as fs} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import type {Kysely} from 'kysely';
import {FileMigrationProvider, Migrator} from 'kysely/migration';

import {createDatabase} from './database.ts';

const migrationFolder = fileURLToPath(new URL('./migrations', import.meta.url));

export async function migrateToLatest(db: Kysely<any>): Promise<void> {
    const migrator = new Migrator({db, provider: new FileMigrationProvider({fs, path, migrationFolder})});
    const {error, results} = await migrator.migrateToLatest();
    for (const result of results ?? []) {
        console.log(`migration ${result.migrationName}: ${result.status}`);
    }
    if (error) {
        throw error;
    }
}

// npm run db:migrate
if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const db = createDatabase(process.env.DATABASE_URL ?? '');
    try {
        await migrateToLatest(db);
    } finally {
        await db.destroy();
    }
}
