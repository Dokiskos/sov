-- 2.2: lobby members mark themselves ready before the host starts the game.
ALTER TABLE lobby_members ADD COLUMN ready INTEGER NOT NULL DEFAULT 0;
