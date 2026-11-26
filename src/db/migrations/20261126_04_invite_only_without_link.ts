import {type Kysely, sql} from 'kysely';

// Invite-only giveaways (and ones stored without a link) lose their steamgifts code and address:
// they get the stand-in code the crawler uses for them (x- + sha256 of kind:steam id:end:creator).
export async function up(db: Kysely<any>): Promise<void> {
    await sql`
        CREATE TEMP TABLE rekey ON COMMIT DROP AS
        SELECT code AS old_code,
               'x-' || left(encode(sha256(convert_to(
                   item_kind || ':' || item_steam_id || ':'
                   || to_char(ended_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') || ':' || creator_name,
                   'UTF8')), 'hex'), 12) AS new_code
        FROM giveaways
        WHERE 'private' = ANY(types) OR url IS NULL;
        DELETE FROM rekey WHERE old_code = new_code;

        INSERT INTO giveaways (code, url, item_kind, item_steam_id, creator_name, creator_profile_url,
                               creator_image_url, level, types, ended_at)
        SELECT r.new_code, NULL, g.item_kind, g.item_steam_id, g.creator_name, g.creator_profile_url,
               g.creator_image_url, g.level, g.types, g.ended_at
        FROM rekey r JOIN giveaways g ON g.code = r.old_code
        ON CONFLICT (code) DO NOTHING;

        INSERT INTO user_wins (user_id, giveaway_code)
        SELECT w.user_id, r.new_code FROM user_wins w JOIN rekey r ON r.old_code = w.giveaway_code
        ON CONFLICT DO NOTHING;

        DELETE FROM user_wins WHERE giveaway_code IN (SELECT old_code FROM rekey);
        DELETE FROM giveaways WHERE code IN (SELECT old_code FROM rekey);
        UPDATE giveaways SET url = NULL WHERE 'private' = ANY(types);
    `.execute(db);
}

export async function down(): Promise<void> {
    throw new Error('irreversible: the steamgifts codes are gone');
}
