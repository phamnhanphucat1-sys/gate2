CREATE TABLE directory(school TEXT NOT NULL, room TEXT NOT NULL DEFAULT '', PRIMARY KEY(school,room));
INSERT OR IGNORE INTO directory SELECT school,room FROM students;
INSERT OR IGNORE INTO directory(school) SELECT school FROM events WHERE school<>'';
CREATE TRIGGER directory_insert AFTER INSERT ON students BEGIN
  INSERT OR IGNORE INTO directory(school,room) VALUES(NEW.school,NEW.room);
END;
CREATE TRIGGER directory_move AFTER UPDATE OF school,room ON students BEGIN
  INSERT OR IGNORE INTO directory(school,room) VALUES(NEW.school,NEW.room);
END;
CREATE VIEW school_catalog AS SELECT school,room FROM directory
UNION SELECT school,'' FROM events WHERE school<>'';
