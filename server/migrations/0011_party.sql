-- 2.3: SOV Party. A party is a group (kind 'party'): its chat, voice call and game lobbies are the
-- group's, so they reuse what groups already have. The party adds a join code, who may join, invites,
-- and a short hold on someone the leader removed. One person is in at most one party.
ALTER TABLE groups ADD COLUMN kind TEXT NOT NULL DEFAULT 'group';
CREATE TABLE IF NOT EXISTS parties (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, privacy TEXT NOT NULL DEFAULT 'friends', created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS party_invites (party TEXT NOT NULL, user TEXT NOT NULL, sender TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY (party, user));
CREATE INDEX IF NOT EXISTS party_invites_user ON party_invites (user);
CREATE TABLE IF NOT EXISTS party_kicks (party TEXT NOT NULL, user TEXT NOT NULL, until INTEGER NOT NULL, PRIMARY KEY (party, user));
-- what each person in a call shows the others: mic off, sound off, talking now
ALTER TABLE call_members ADD COLUMN muted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE call_members ADD COLUMN deafened INTEGER NOT NULL DEFAULT 0;
ALTER TABLE call_members ADD COLUMN speaking INTEGER NOT NULL DEFAULT 0;
