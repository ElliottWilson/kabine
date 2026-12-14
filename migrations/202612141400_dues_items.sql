-- Membership fees module (modules/dues): one-off charges such as kit, a game or transport, paid by Pix like the fees,
-- in one or more monthly installments, charged to the people an admin picks.
CREATE TABLE dues_items (
  id           INTEGER PRIMARY KEY,
  title        TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 80),
  note         TEXT CHECK (note IS NULL OR length(note) <= 500),
  -- Per person, all installments together, in centavos
  amount_cents INTEGER NOT NULL CHECK (amount_cents BETWEEN 1 AND 100000000),
  installments INTEGER NOT NULL DEFAULT 1 CHECK (installments BETWEEN 1 AND 12),
  -- The first installment's due date; the next ones a month apart (shared/installments.ts)
  first_due_on TEXT NOT NULL CHECK (first_due_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  -- Created from an event (a game, a trip): shown on its page
  event_id     INTEGER REFERENCES events (id) ON DELETE SET NULL,
  created_by   INTEGER REFERENCES persons (id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX dues_items_event ON dues_items (event_id) WHERE event_id IS NOT NULL;

-- One row per person and installment; statuses as in dues_charges
CREATE TABLE dues_item_charges (
  id               INTEGER PRIMARY KEY,
  item_id          INTEGER NOT NULL REFERENCES dues_items (id) ON DELETE CASCADE,
  person_id        INTEGER NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
  installment      INTEGER NOT NULL CHECK (installment BETWEEN 1 AND 12),
  amount_cents     INTEGER NOT NULL CHECK (amount_cents > 0),
  due_on           TEXT NOT NULL CHECK (due_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  -- In the Pix code (txid); never equal to a fee's reference (worker/domain.ts)
  reference        TEXT NOT NULL UNIQUE,
  status           TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reported', 'paid', 'waived')),
  reported_at      TEXT,
  settled_at       TEXT,
  settled_by       INTEGER REFERENCES persons (id) ON DELETE SET NULL,
  last_reminded_on TEXT CHECK (last_reminded_on IS NULL OR last_reminded_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  created_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (item_id, person_id, installment)
);
CREATE INDEX dues_item_charges_person ON dues_item_charges (person_id, status);
CREATE INDEX dues_item_charges_due ON dues_item_charges (due_on, status);
