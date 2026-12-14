-- Profile pictures (seen by friends only) and reports against them.
ALTER TABLE users ADD COLUMN avatar TEXT;
ALTER TABLE users ADD COLUMN avatar_blocked INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS reports (
  reporter TEXT NOT NULL,
  target TEXT NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY (reporter, target)
);
