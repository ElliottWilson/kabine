-- Coming but can't play (docs/dev/decisions.md, "Coming but can't play"): a yes to a training or game from someone who
-- comes, e.g. injured and helping, but does not train or play. Only read together with status 'yes'; the previous
-- release never writes it, so its answers stay plain.
ALTER TABLE responses ADD COLUMN cant_play INTEGER NOT NULL DEFAULT 0 CHECK (cant_play IN (0, 1));
