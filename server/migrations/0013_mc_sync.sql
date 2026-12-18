-- Minecraft Sync: a profile's mod list, packs and chosen settings, shared with friends, groups and the party
CREATE TABLE IF NOT EXISTS mc_shares (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  mc TEXT NOT NULL,
  loader TEXT NOT NULL,
  mods INTEGER NOT NULL DEFAULT 0,
  manifest TEXT NOT NULL,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS mc_shares_owner ON mc_shares (owner, updated);
-- the party's Minecraft profile and, if the leader hosts one, its server address
ALTER TABLE parties ADD COLUMN mc_share TEXT;
ALTER TABLE parties ADD COLUMN mc_server TEXT;
