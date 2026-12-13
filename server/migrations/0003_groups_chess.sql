-- Group chats, the server a friend hosts, and chess games between friends.
CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS group_members (grp TEXT NOT NULL, user TEXT NOT NULL, joined INTEGER NOT NULL, last_read INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (grp, user));
CREATE INDEX IF NOT EXISTS group_members_user ON group_members (user);
CREATE TABLE IF NOT EXISTS group_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, grp TEXT NOT NULL, sender TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS group_messages_grp ON group_messages (grp, id);
ALTER TABLE users ADD COLUMN hosting TEXT;
CREATE TABLE IF NOT EXISTS chess (id TEXT PRIMARY KEY, white TEXT NOT NULL, black TEXT NOT NULL, inviter TEXT NOT NULL, moves TEXT NOT NULL DEFAULT '', status TEXT NOT NULL, result TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL);
