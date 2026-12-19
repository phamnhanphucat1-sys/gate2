ALTER TABLE events ADD COLUMN school TEXT NOT NULL DEFAULT '';
ALTER TABLE violations ADD COLUMN school TEXT;
UPDATE violations SET school=(SELECT school FROM students WHERE id=violations.student);
UPDATE events SET school=COALESCE((SELECT min(school) FROM violations WHERE event=events.id HAVING count(DISTINCT school)=1),'');
CREATE INDEX school_day ON events(school,day);
CREATE VIEW school_violations AS
SELECT coalesce(nullif(e.school,''),v.school,s.school) school,s.room,
       coalesce(e.kind,v.kind) kind,coalesce(e.time,v.time) time,v.event event
FROM violations v JOIN students s ON s.id=v.student LEFT JOIN events e ON e.id=v.event
WHERE s.deleted IS NULL AND (v.event IS NULL OR e.status='Da xac nhan')
UNION ALL
SELECT e.school,'',e.kind,e.time,e.id FROM events e WHERE e.status='Da xac nhan'
AND NOT EXISTS (SELECT 1 FROM violations v WHERE v.event=e.id);
