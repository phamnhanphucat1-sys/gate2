ALTER TABLE students ADD COLUMN deleted TEXT;
ALTER TABLE students ADD COLUMN avatar TEXT;
CREATE TABLE accounts(
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 username TEXT NOT NULL UNIQUE,
 secret TEXT NOT NULL,
 role TEXT NOT NULL CHECK(role IN ('teacher','parent','guard')),
 school TEXT,room TEXT,child INTEGER REFERENCES students(id) ON DELETE CASCADE
);
CREATE TABLE sessions(
 token TEXT PRIMARY KEY,
 account INTEGER REFERENCES accounts(id) ON DELETE CASCADE,
 expires INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires);
ALTER TABLE students ADD COLUMN oldnum INTEGER;
