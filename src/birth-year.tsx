// The year of birth matters for young players only (age classes, season change, parents' consent for pictures). Adults
// are not asked: a small button opens the field, e.g. for a 17-year-old who already plays with the adults.
import { t } from "@lingui/core/macro";
import { useState } from "preact/hooks";
import { Button, TextField } from "./ui";

/** Under 18 at some time this year, as on the server (worker/routes/avatars.ts, needsConsent). */
export const isYoung = (year: number | null) => year != null && new Date().getFullYear() - year < 18;

export function BirthYearField(props: {
  value: string;
  onInput: (v: string) => void;
  /** The year stored now */
  stored: number | null;
  /** An adult: hidden unless the stored year says otherwise */
  adult: boolean;
  hint?: string;
  error?: string | null;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  if (props.adult && !open && !isYoung(props.stored))
    return (
      <div>
        <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
          {t`Year of birth (only needed under 18)`}
        </Button>
      </div>
    );
  return (
    <TextField
      label={t`Year of birth`}
      value={props.value}
      onInput={props.onInput}
      inputMode="numeric"
      maxLength={4}
      hint={props.hint}
      error={props.error}
      placeholder={props.placeholder}
    />
  );
}
