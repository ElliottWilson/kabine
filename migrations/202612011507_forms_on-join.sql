-- Registration forms: a form can be asked for when a player joins. The app then opens it before anything else until
-- the answers required to save are given; documents can follow later. Off for existing forms.
ALTER TABLE forms ADD COLUMN on_join INTEGER NOT NULL DEFAULT 0 CHECK (on_join IN (0, 1));
