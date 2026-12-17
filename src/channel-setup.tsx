// Setting up or changing a way the club reaches the person (e-mail, a module's channel such as WhatsApp), the same for
// all of them: the address or number, the consent, "Send code", then the 6-digit code; "Remove" once set up.
// Used in the sheets of Profile → Notifications (src/pages/profile.tsx, ChannelRows).
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import { errorMessage } from "./api";
import { Button, confirmDialog, Notice, TextField, toast } from "./ui";

export interface CodeSetupProps {
  /** One line on what comes this way */
  intro: string;
  fieldLabel: string;
  type: "email" | "tel";
  placeholder?: string;
  hint?: string;
  /** The current address or number, null without one */
  current: string | null;
  /** The current one is confirmed */
  confirmed: boolean;
  /** Where a code went that can still be entered, e.g. after reading it in WhatsApp the app started anew */
  pending?: string | null;
  consentLabel: string;
  valid: (value: string) => boolean;
  /** Sends a code to the value; "unchanged" when it is the confirmed one already (nothing to confirm then) */
  send: (value: string) => Promise<{ sentTo: string } | "unchanged">;
  confirm: (code: string) => Promise<void>;
  remove?: () => Promise<void>;
  removeTitle?: string;
  removeMessage?: string;
  onDone: () => void;
}

/** The same address or number, however it is typed: spaces, dashes and capitals do not count. */
const plain = (type: CodeSetupProps["type"], value: string) => (type === "tel" ? value.replace(/\D/g, "") : value.trim().toLowerCase());

export function CodeSetup(props: CodeSetupProps) {
  const [value, setValue] = useState(props.current ?? "");
  const [consent, setConsent] = useState(props.confirmed);
  const [sentTo, setSentTo] = useState<string | null>(props.pending ?? null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Confirmed and not changed: there is nothing to send a code for, so say that instead of offering it
  const done = props.confirmed && plain(props.type, value) === plain(props.type, props.current ?? "");
  const run = async (step: () => Promise<void>) => {
    setError(null);
    try {
      await step();
    } catch (err) {
      setError(errorMessage(err));
    }
  };
  const send = () =>
    run(async () => {
      const res = await props.send(value.trim());
      if (res === "unchanged") {
        toast(t`Confirmed.`);
        return props.onDone();
      }
      setSentTo(res.sentTo);
      setCode("");
      toast(t`Code sent.`);
    });
  return (
    <div class="stack">
      <p>{props.intro}</p>
      {sentTo ? (
        <section class="card card-pad stack-sm" aria-label={t`Confirm`}>
          <p class="small">{t`We sent a 6-digit code to ${sentTo}.`}</p>
          <TextField label={t`Code`} inputMode="numeric" autoComplete="one-time-code" value={code} onInput={setCode} maxLength={6} />
          {error ? <div class="field-error">{error}</div> : null}
          <Button
            variant="primary"
            block
            disabled={code.replace(/\s/g, "").length !== 6}
            onClick={() =>
              run(async () => {
                await props.confirm(code.replace(/\s/g, ""));
                toast(t`Confirmed.`);
                props.onDone();
              })
            }
          >
            <Trans>Confirm</Trans>
          </Button>
          <Button variant="ghost" block onClick={() => setSentTo(null)}>
            <Trans>Change or send a new code</Trans>
          </Button>
        </section>
      ) : (
        <section class="card card-pad stack-sm" aria-label={props.fieldLabel}>
          <TextField
            label={props.fieldLabel}
            type={props.type}
            inputMode={props.type === "email" ? "email" : undefined}
            autoComplete={props.type === "email" ? "email" : "tel"}
            placeholder={props.placeholder}
            value={value}
            onInput={setValue}
            maxLength={props.type === "email" ? 254 : 30}
            hint={props.hint}
          />
          {done ? (
            <Notice icon="check">
              <Trans>Already confirmed, no code needed. To change it, enter the new one above.</Trans>
            </Notice>
          ) : (
            <>
              <label class="consent-row">
                <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.currentTarget.checked)} />
                <span>{props.consentLabel}</span>
              </label>
              {error ? <div class="field-error">{error}</div> : null}
              <Button variant="primary" block icon="send" disabled={!props.valid(value.trim()) || !consent} onClick={send}>
                <Trans>Send code</Trans>
              </Button>
            </>
          )}
        </section>
      )}
      {props.confirmed && props.remove && !sentTo ? (
        <Button
          variant="danger"
          block
          onClick={async () => {
            if (!(await confirmDialog({ title: props.removeTitle ?? t`Remove?`, message: props.removeMessage ?? "", confirmLabel: t`Remove`, danger: true }))) return;
            await run(async () => {
              await props.remove!();
              toast(t`Removed.`);
              props.onDone();
            });
          }}
        >
          <Trans>Remove</Trans>
        </Button>
      ) : null}
    </div>
  );
}
