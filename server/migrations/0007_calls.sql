-- 2.1: voice calls (with screen sharing) between friends. The server only passes the connection
-- setup between the PCs; sound and video go directly from PC to PC and never reach it.
CREATE TABLE IF NOT EXISTS calls (id TEXT PRIMARY KEY, scope TEXT NOT NULL, chat TEXT NOT NULL, host TEXT NOT NULL, created INTEGER NOT NULL, ended INTEGER);
CREATE INDEX IF NOT EXISTS calls_chat ON calls (scope, chat);
CREATE TABLE IF NOT EXISTS call_members (call TEXT NOT NULL, user TEXT NOT NULL, seen INTEGER NOT NULL, PRIMARY KEY (call, user));
CREATE TABLE IF NOT EXISTS call_signals (id INTEGER PRIMARY KEY AUTOINCREMENT, call TEXT NOT NULL, sender TEXT NOT NULL, recipient TEXT NOT NULL, body TEXT NOT NULL, created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS call_signals_to ON call_signals (call, recipient, id);
