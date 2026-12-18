ALTER TABLE users ADD COLUMN email_key TEXT;
ALTER TABLE users ADD COLUMN verifier TEXT;
CREATE UNIQUE INDEX email_user ON users(email_key) WHERE email_key IS NOT NULL;
CREATE TABLE email_codes (email_key TEXT PRIMARY KEY, proof TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE auth_limit (bucket TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL);
