-- Rebuild the role constraint while preserving account IDs and active sessions.
ALTER TABLE sessions RENAME TO previous_sessions;
ALTER TABLE accounts RENAME TO previous_accounts;
CREATE TABLE accounts(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 username TEXT NOT NULL UNIQUE,
 secret TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('teacher','parent','guard','manager')),
 school TEXT,room TEXT,child INTEGER REFERENCES students(id) ON DELETE CASCADE,
 CHECK(role<>'manager' OR (school IS NOT NULL AND length(trim(school))>0))
);
INSERT INTO accounts SELECT * FROM previous_accounts;
CREATE TABLE sessions(
 token TEXT PRIMARY KEY,
 account INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
 expires INTEGER NOT NULL
);
INSERT INTO sessions SELECT * FROM previous_sessions;
DROP TABLE previous_sessions;
DROP TABLE previous_accounts;
CREATE INDEX sessions_expiry ON sessions(expires);
