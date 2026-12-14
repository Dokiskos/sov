-- 2.1: a short bio and a banner preset on the profile; game lobbies friends join before the host starts the game.
ALTER TABLE users ADD COLUMN bio TEXT;
ALTER TABLE users ADD COLUMN banner TEXT;
CREATE TABLE IF NOT EXISTS lobbies (id TEXT PRIMARY KEY, host TEXT NOT NULL, game TEXT NOT NULL, scope TEXT NOT NULL, chat TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS lobby_members (lobby TEXT NOT NULL, user TEXT NOT NULL, joined INTEGER NOT NULL, PRIMARY KEY (lobby, user));
CREATE INDEX IF NOT EXISTS lobby_members_user ON lobby_members (user);
