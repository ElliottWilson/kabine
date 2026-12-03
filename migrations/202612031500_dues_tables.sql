-- Membership fees module (modules/dues): each member's plan and the charges per period, paid by Pix and confirmed by an
-- admin. The club's Pix key and prices live in app_meta (key 'dues').
CREATE TABLE dues_members (
  person_id    INTEGER PRIMARY KEY REFERENCES persons (id) ON DELETE CASCADE,
  plan         TEXT NOT NULL CHECK (plan IN ('monthly', 'quarterly', 'yearly', 'exempt')),
  -- An own amount per period in centavos (discount, "other"); NULL: the club's price for the plan
  amount_cents INTEGER CHECK (amount_cents IS NULL OR amount_cents BETWEEN 1 AND 100000000),
  updated_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by   INTEGER REFERENCES persons (id) ON DELETE SET NULL
);

CREATE TABLE dues_charges (
  id           INTEGER PRIMARY KEY,
  person_id    INTEGER NOT NULL REFERENCES persons (id) ON DELETE CASCADE,
  -- 2027-01 (a month), 2027-Q1 (a quarter), 2027 (a year)
  period       TEXT NOT NULL,
  plan         TEXT NOT NULL CHECK (plan IN ('monthly', 'quarterly', 'yearly')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  due_on       TEXT NOT NULL CHECK (due_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  -- In the Pix code (txid), to find the payment in the club's bank statement
  reference    TEXT NOT NULL UNIQUE,
  -- open; reported: the member says it is paid, an admin confirms; paid; waived
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'reported', 'paid', 'waived')),
  reported_at  TEXT,
  settled_at   TEXT,
  settled_by   INTEGER REFERENCES persons (id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (person_id, period)
);
CREATE INDEX dues_charges_due ON dues_charges (due_on, status);
