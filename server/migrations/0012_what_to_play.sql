-- 2.3: "What should we play?" for a party. Someone who opts in shares the names of their installed games
-- (no playtime, no paths) with the parties they are in; the party votes or spins a wheel among them.
ALTER TABLE users ADD COLUMN share_games INTEGER NOT NULL DEFAULT 0;
-- key: the name boiled down so the same game on Steam and Epic matches; mp: 1 multiplayer, 0 not, NULL unknown
CREATE TABLE IF NOT EXISTS user_games (user TEXT NOT NULL, key TEXT NOT NULL, name TEXT NOT NULL, mp INTEGER, PRIMARY KEY (user, key));
CREATE TABLE IF NOT EXISTS party_polls (
  id TEXT PRIMARY KEY, party TEXT NOT NULL, kind TEXT NOT NULL, options TEXT NOT NULL,
  created INTEGER NOT NULL, ends INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'open',
  winner TEXT, tie INTEGER NOT NULL DEFAULT 0, lobby TEXT
);
CREATE INDEX IF NOT EXISTS party_polls_party ON party_polls (party, created);
CREATE TABLE IF NOT EXISTS party_votes (poll TEXT NOT NULL, user TEXT NOT NULL, option TEXT NOT NULL, PRIMARY KEY (poll, user));
