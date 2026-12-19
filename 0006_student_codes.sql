-- Keep public codes independent of internal student IDs, including archived rows.
CREATE TABLE student_codes (
  student INTEGER PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  code TEXT UNIQUE CHECK (code GLOB '[0-9][0-9][0-9][0-9][0-9][0-9]')
);

-- Start at a random number. On a collision walk forward, wrapping at 999999.
-- SQLite serializes writes, so selection and assignment are one atomic operation.
CREATE TRIGGER assign_student_code AFTER INSERT ON student_codes
WHEN NEW.code IS NULL
BEGIN
  UPDATE student_codes SET code=(
    WITH RECURSIVE candidates(n,step) AS (
      SELECT abs(random() % 1000000),0
      UNION ALL
      SELECT (n+1)%1000000,step+1 FROM candidates WHERE step<999999
    )
    SELECT printf('%06d',n) FROM candidates
    WHERE NOT EXISTS (SELECT 1 FROM student_codes WHERE code=printf('%06d',n))
    LIMIT 1
  ) WHERE student=NEW.student;
  SELECT CASE WHEN (SELECT code FROM student_codes WHERE student=NEW.student) IS NULL
    THEN RAISE(ABORT,'No student codes available') END;
END;

INSERT INTO student_codes(student) SELECT id FROM students;
CREATE TRIGGER new_student_code AFTER INSERT ON students
BEGIN
  INSERT INTO student_codes(student) VALUES(NEW.id);
END;
