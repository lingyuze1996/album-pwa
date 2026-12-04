-- Upgrade user roles from ('admin', 'member') to ('admin', 'readwrite', 'readonly')
-- and store the target role on each invite code.
-- Uses PRAGMA defer_foreign_keys = ON (Cloudflare D1 requirement) so recreating `users`
-- preserves all existing sessions, invites, and media rows without triggering CASCADE deletes.

PRAGMA defer_foreign_keys = ON;

CREATE TABLE users_new (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'readwrite', 'readonly')) DEFAULT 'readonly',
  created_at INTEGER NOT NULL
);

INSERT INTO users_new (id, username, display_name, password_hash, password_salt, role, created_at)
SELECT
  id,
  username,
  display_name,
  password_hash,
  password_salt,
  CASE WHEN role = 'admin' THEN 'admin' ELSE 'readwrite' END,
  created_at
FROM users;

DROP TABLE users;
ALTER TABLE users_new RENAME TO users;

ALTER TABLE invites ADD COLUMN role TEXT NOT NULL CHECK (role IN ('admin', 'readwrite', 'readonly')) DEFAULT 'readwrite';

PRAGMA defer_foreign_keys = OFF;
