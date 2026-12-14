-- Reports count per picture (a new picture starts clean); removals add strikes, three strikes block.
DROP TABLE IF EXISTS reports;
CREATE TABLE reports (
  reporter TEXT NOT NULL,
  target TEXT NOT NULL,
  version TEXT NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY (reporter, target, version)
);
ALTER TABLE users ADD COLUMN avatar_strikes INTEGER NOT NULL DEFAULT 0;
