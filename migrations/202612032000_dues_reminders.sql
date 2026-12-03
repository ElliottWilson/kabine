-- Membership fees: the day a charge was last reminded, so reminders go 3 days before the due date, on it, and then
-- weekly until paid, each once (modules/dues/worker/reminders.ts).
ALTER TABLE dues_charges ADD COLUMN last_reminded_on TEXT CHECK (last_reminded_on IS NULL OR last_reminded_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
