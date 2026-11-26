import {z} from 'zod';

export const OFFICIAL_STEAM_OPENID_URL = 'https://steamcommunity.com/openid/login';

const schema = z.object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('production'),
    DATABASE_URL: z.string().min(1),
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().default(8082),
    // the address people open the app with, without a trailing slash; Steam sends them back here
    PUBLIC_URL: z.url().transform((url) => url.replace(/\/+$/, '')),
    STEAM_API_KEY: z.string().min(1),
    STEAM_OPENID_URL: z.url().default(OFFICIAL_STEAM_OPENID_URL),
    // steamlib database: game status and playtime source
    STEAMLIB_DATABASE_URL: z.string().optional(),
    // admins (the /admin page): comma-separated steamid64s; nobody when unset
    ADMIN_STEAM_IDS: z.string().default('').transform((value) => value.split(',').map((id) => id.trim()).filter(Boolean)),
    // pause between two requests to steamgifts
    STEAMGIFTS_DELAY_MS: z.coerce.number().int().min(0).default(3000),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
    const result = schema.safeParse(env);
    if (!result.success) {
        const problems = result.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`);
        throw new Error(`invalid environment:\n${problems.join('\n')}`);
    }
    return result.data;
}
