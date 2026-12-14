-- Reactions on messages, who is typing, and play time per game per week.
CREATE TABLE IF NOT EXISTS reactions (scope TEXT NOT NULL, msg INTEGER NOT NULL, user TEXT NOT NULL, emoji TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (scope, msg, user, emoji));
CREATE TABLE IF NOT EXISTS typing (user TEXT NOT NULL, chat TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user, chat));
CREATE TABLE IF NOT EXISTS playtime (user TEXT NOT NULL, game TEXT NOT NULL, week INTEGER NOT NULL, seconds INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user, game, week));
CREATE INDEX IF NOT EXISTS playtime_week ON playtime (week, user);
