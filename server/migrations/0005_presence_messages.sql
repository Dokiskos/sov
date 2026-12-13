-- 2.0.1: status, custom status, what friends may see; replies, edits and pins
ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'online';
ALTER TABLE users ADD COLUMN custom_status TEXT;
ALTER TABLE users ADD COLUMN share_game INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN share_server INTEGER NOT NULL DEFAULT 1;
-- set by the app after 10 minutes without mouse or keys: shows as idle
ALTER TABLE users ADD COLUMN away INTEGER NOT NULL DEFAULT 0;
ALTER TABLE messages ADD COLUMN reply_to INTEGER;
ALTER TABLE messages ADD COLUMN edited INTEGER;
ALTER TABLE messages ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE group_messages ADD COLUMN reply_to INTEGER;
ALTER TABLE group_messages ADD COLUMN edited INTEGER;
ALTER TABLE group_messages ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
