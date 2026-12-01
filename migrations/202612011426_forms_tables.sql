-- Registration forms (modules/forms): an admin builds a form, players (or their parents) answer it, admins read the
-- answers. Documents are stored with the answer (photos shrunk on the device, PDFs up to about 1.8 MB), so deleting
-- a form or a person's answers removes them in the same step.
CREATE TABLE forms (
  id          INTEGER PRIMARY KEY,
  title       TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  intro       TEXT CHECK (intro IS NULL OR length(intro) <= 2000),
  -- Field definitions as JSON (modules/forms/types.ts, FieldDef[])
  fields      TEXT NOT NULL DEFAULT '[]',
  -- Teams whose players answer, as a JSON array of ids; NULL: the players of every team
  team_ids    TEXT,
  due_on      TEXT CHECK (due_on IS NULL OR due_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  -- Visible to the players; a form in preparation is only seen by admins
  is_open     INTEGER NOT NULL DEFAULT 0 CHECK (is_open IN (0, 1)),
  reminded_3d INTEGER NOT NULL DEFAULT 0 CHECK (reminded_3d IN (0, 1)),
  reminded_1d INTEGER NOT NULL DEFAULT 0 CHECK (reminded_1d IN (0, 1)),
  created_by  INTEGER REFERENCES persons (id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE form_answers (
  form_id    INTEGER NOT NULL REFERENCES forms (id) ON DELETE CASCADE,
  person_id  INTEGER NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
  -- Answers as JSON by field key; a file field holds { "file": "<form_files.id>", "date": "YYYY-MM-DD" | null }
  answers    TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by INTEGER REFERENCES persons (id) ON DELETE SET NULL,
  PRIMARY KEY (form_id, person_id)
);

CREATE TABLE form_files (
  id          TEXT PRIMARY KEY,
  form_id     INTEGER NOT NULL REFERENCES forms (id) ON DELETE CASCADE,
  person_id   INTEGER NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
  field_key   TEXT NOT NULL,
  mime        TEXT NOT NULL CHECK (mime IN ('image/jpeg', 'image/webp', 'image/png', 'application/pdf')),
  size        INTEGER NOT NULL,
  content     BLOB NOT NULL,
  uploaded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX form_files_person ON form_files (form_id, person_id);

-- Players reminded before a game that they are not cleared to play, once per game
CREATE TABLE form_game_reminders (
  event_id  INTEGER NOT NULL REFERENCES events (id) ON DELETE CASCADE,
  person_id INTEGER NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
  PRIMARY KEY (event_id, person_id)
);
