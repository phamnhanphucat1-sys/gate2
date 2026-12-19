ALTER TABLE violations ADD COLUMN incident_room TEXT;
UPDATE violations SET incident_room=(SELECT room FROM students WHERE id=student);
DROP VIEW school_violations;
CREATE VIEW school_violations AS
SELECT coalesce(nullif(e.school,''),v.school,s.school) school,v.incident_room room,
       coalesce(e.kind,v.kind) kind,coalesce(e.time,v.time) time,v.event event
FROM violations v JOIN students s ON s.id=v.student LEFT JOIN events e ON e.id=v.event
WHERE (v.event IS NULL OR e.status='Da xac nhan')
UNION ALL
SELECT e.school,'',e.kind,e.time,e.id FROM events e WHERE e.status='Da xac nhan'
AND NOT EXISTS (SELECT 1 FROM violations v WHERE v.event=e.id);
ALTER TABLE students ADD COLUMN cohort TEXT;
CREATE TABLE activity(id INTEGER PRIMARY KEY,at TEXT DEFAULT CURRENT_TIMESTAMP,actor TEXT,school TEXT,action TEXT);
CREATE TABLE visibility(school TEXT PRIMARY KEY,phone INTEGER,email INTEGER,avatar INTEGER,history INTEGER);
CREATE TABLE heartbeat(school TEXT PRIMARY KEY,seen INTEGER,sent INTEGER);
CREATE TABLE attempts(client TEXT PRIMARY KEY,until_ms INTEGER,n INTEGER);
CREATE TABLE roster_copy(batch TEXT,at TEXT DEFAULT CURRENT_TIMESTAMP,school TEXT,student INTEGER,room TEXT,num INTEGER,name TEXT,teacher TEXT,phone TEXT,email TEXT,avatar TEXT,cohort TEXT,PRIMARY KEY(batch,student));
UPDATE accounts SET school=(SELECT school FROM students WHERE id=accounts.child) WHERE role='parent' AND school IS NULL;
CREATE TABLE past_classes(id INTEGER PRIMARY KEY,student INTEGER,school TEXT,room TEXT,until_time TEXT);
CREATE INDEX past_class_lookup ON past_classes(student,until_time);
CREATE TRIGGER remember_class BEFORE UPDATE OF room,school ON students
WHEN NEW.school<>OLD.school OR NEW.room<>OLD.room BEGIN
 INSERT INTO past_classes(student,school,room,until_time) VALUES(OLD.id,OLD.school,OLD.room,strftime('%Y-%m-%dT%H:%M:%fZ','now'));
END;

CREATE TRIGGER freeze_room AFTER INSERT ON violations WHEN NEW.incident_room IS NULL BEGIN
 UPDATE violations SET incident_room=coalesce(
   (SELECT room FROM past_classes WHERE student=NEW.student AND school=NEW.school
    AND julianday(until_time)>julianday(coalesce(NEW.time,(SELECT time FROM events WHERE id=NEW.event)))
    ORDER BY until_time,id LIMIT 1),
   (SELECT room FROM students WHERE id=NEW.student)) WHERE id=NEW.id;
END;
