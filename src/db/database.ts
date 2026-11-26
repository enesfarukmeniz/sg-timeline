import {Kysely, PostgresDialect} from 'kysely';
import pg from 'pg';

import type {DB} from './types.generated.ts';

// date columns stay 'YYYY-MM-DD' strings instead of becoming local-midnight Dates
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

export type Database = Kysely<DB>;

export function createDatabase(connectionString: string): Database {
    const pool = new pg.Pool({connectionString, max: 5});
    pool.on('error', (error) => console.error('postgres pool error', error));
    return new Kysely<DB>({dialect: new PostgresDialect({pool})});
}
