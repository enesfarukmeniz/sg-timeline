import {Kysely, PostgresDialect} from 'kysely';
import pg from 'pg';

import type {GraphileTables} from './graphile.ts';
import type {DB} from './types.generated.ts';

// dates stay 'YYYY-MM-DD' strings (not local-midnight Dates); counts come back as numbers
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number(value));

export type Database = Kysely<DB & GraphileTables>;

export function createDatabase(connectionString: string): Database {
    const pool = new pg.Pool({connectionString, max: 5});
    pool.on('error', (error) => console.error('postgres pool error', error));
    return new Kysely<DB & GraphileTables>({dialect: new PostgresDialect({pool})});
}
