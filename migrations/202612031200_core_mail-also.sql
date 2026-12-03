-- Also by e-mail (docs/dev/decisions.md, "Also by e-mail"): the account gets reminders to respond and squads by e-mail
-- even with push on a device. Off for every account, so nothing changes until a person switches it on.
ALTER TABLE accounts ADD COLUMN mail_also INTEGER NOT NULL DEFAULT 0 CHECK (mail_also IN (0, 1));
