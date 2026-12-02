-- WhatsApp module: the number a person adds for alerts on WhatsApp, their consent, the confirmation code (hashed) and
-- which alerts they want. One number per access; deleted with the access, when removed, or when the person leaves.
CREATE TABLE whatsapp_numbers (
  account_id      INTEGER PRIMARY KEY REFERENCES accounts (id) ON DELETE CASCADE,
  -- E.164, e.g. +5521999999999
  phone           TEXT NOT NULL CHECK (phone GLOB '+[1-9]*' AND length(phone) BETWEEN 9 AND 16),
  consent_at      TEXT NOT NULL,
  verified_at     TEXT,
  -- JSON array of "reminders", "changes", "documents"
  kinds           TEXT NOT NULL DEFAULT '["reminders","changes","documents"]',
  code_hash       TEXT,
  code_expires_at TEXT,
  code_attempts   INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
