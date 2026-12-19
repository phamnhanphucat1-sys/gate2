CREATE TABLE students (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 school TEXT NOT NULL, room TEXT NOT NULL, num INTEGER NOT NULL,
 name TEXT NOT NULL, teacher TEXT NOT NULL, phone TEXT NOT NULL, email TEXT NOT NULL,
 UNIQUE(school,room,num)
);
CREATE TABLE violations (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 student INTEGER NOT NULL REFERENCES students(id) ON DELETE CASCADE,
 event INTEGER REFERENCES events(id) ON DELETE CASCADE,
 time TEXT, kind TEXT, note TEXT,
 UNIQUE(student,event)
);
CREATE INDEX violations_event ON violations(event);
CREATE TRIGGER unconfirm AFTER UPDATE OF status ON events
WHEN NEW.status <> 'Da xac nhan'
BEGIN DELETE FROM violations WHERE event=NEW.id; END;
