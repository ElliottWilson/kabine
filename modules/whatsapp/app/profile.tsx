// Profile → WhatsApp: the person adds their number, agrees, confirms it with a code sent on WhatsApp, and picks which
// alerts they want there. Removing the number stops everything at once.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import { api } from "../../../src/api";
import { useModule } from "../../../src/club";
import { CodeSetup } from "../../../src/channel-setup";
import { invalidate, useQuery } from "../../../src/store";
import { Button, confirmDialog, ErrorBox, Notice, Spinner, SwitchRow, TextField, toast, TopBar, useDocumentTitle } from "../../../src/ui";
import type { ChannelState } from "../../../src/module-api";
import type { NotificationTopic } from "../../../shared/types";
import { KINDS, type Kind, type WhatsappMe } from "../types";

const PATH = "/whatsapp/me";

const kindLabels = (): Record<Kind, { label: string; sub: string }> => ({
  reminders: { label: t`Reminders to respond`, sub: t`Before the deadline of a training or match you have not answered.` },
  changes: { label: t`Cancellations and changes`, sub: t`When a training or match is cancelled or its date, time or venue changes.` },
  documents: { label: t`Missing documents`, sub: t`Before a match, when your registration form is missing something needed to play.` },
  fees: { label: t`Payments`, sub: t`Membership fees and one-off charges, and reminders until paid, with the Pix QR code.` },
});

export function WhatsappProfilePage() {
  useDocumentTitle(t`WhatsApp`);
  const { data, error, reload } = useQuery<WhatsappMe>(PATH);
  return (
    <main class="page">
      <TopBar title={t`WhatsApp`} back="/profil/benachrichtigungen" />
      <div class="content stack">
        {error ? <ErrorBox error={error} onRetry={reload} /> : null}
        {!data && !error ? <Spinner /> : null}
        {data ? <Body me={data} reload={reload} /> : null}
      </div>
    </main>
  );
}

/** The notification topic each kind of alert belongs to (worker/module-api.ts, ChannelAlert). */
const KIND_TOPIC: Record<Kind, NotificationTopic> = { reminders: "reminders", changes: "events", documents: "forms", fees: "dues" };

/**
 * Profile → Notifications (app hook channel.useChannel): WhatsApp's state for the signed-in person, null while the
 * club has not set it up. On means at least one kind of alert; the switch chooses all or none (details on this page).
 */
export function useWhatsappChannel(): ChannelState | null {
  const { data, mutate } = useQuery<WhatsappMe>(PATH);
  if (!data?.available) return null;
  const phone = data.phone ?? "";
  return {
    ready: data.confirmed,
    on: data.confirmed && data.kinds.length > 0,
    detail: data.confirmed ? phone : t`Not set up`,
    setOn: async (on) => {
      const kinds: Kind[] = on ? [...KINDS] : [];
      await api.put(`${PATH}/kinds`, { kinds });
      mutate({ ...data, kinds });
    },
    topics: data.kinds.map((k) => KIND_TOPIC[k]),
  };
}

/** Adding and confirming the number in the sheet of Profile → Notifications (app hook channel.setup). */
export function WhatsappSetup({ onDone }: { onDone: () => void }) {
  const { data } = useQuery<WhatsappMe>(PATH);
  const fees = useModule("dues");
  if (!data) return <Spinner />;
  return (
    <CodeSetup
      intro={
        fees
          ? t`Reminders to respond, cancellations and changes, missing documents and payments on WhatsApp too.`
          : t`Reminders to respond, cancellations and changes, and missing documents on WhatsApp too.`
      }
      fieldLabel={t`Your WhatsApp number`}
      type="tel"
      placeholder="+55 21 99999-9999"
      hint={t`With area code. Nobody in the app sees it, not even the admins.`}
      current={data.phone}
      confirmed={data.confirmed}
      consentLabel={t`I agree to receive alerts from the club on WhatsApp at this number. I can turn them off here at any time.`}
      valid={(v) => v.replace(/\D/g, "").length >= 8}
      send={async (value) => {
        if (data.confirmed && value === data.phone) return "unchanged";
        const res = await api.post<{ phone: string }>(PATH, { phone: value, consent: true });
        return { sentTo: res.phone };
      }}
      confirm={async (code) => {
        await api.post(`${PATH}/confirm`, { code });
      }}
      remove={() => api.del(PATH)}
      removeTitle={t`Remove number?`}
      removeMessage={t`No more alerts on WhatsApp. You can add a number again at any time.`}
      onDone={() => {
        invalidate(PATH);
        onDone();
      }}
    />
  );
}

function Body({ me, reload }: { me: WhatsappMe; reload: () => void }) {
  if (!me.available) {
    return (
      <Notice>
        <Trans>WhatsApp alerts are not set up yet. The app notifications and e-mail keep you informed meanwhile.</Trans>
      </Notice>
    );
  }
  if (me.confirmed) return <Confirmed me={me} reload={reload} />;
  return <AddNumber me={me} reload={reload} />;
}

function AddNumber({ me, reload }: { me: WhatsappMe; reload: () => void }) {
  const [phone, setPhone] = useState(me.phone ?? "");
  const [consent, setConsent] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(me.phone);
  const [code, setCode] = useState("");
  const sendCode = async () => {
    const res = await api.post<{ phone: string }>(PATH, { phone, consent: true });
    setSentTo(res.phone);
    setCode("");
    toast(t`Code sent on WhatsApp.`);
  };
  return (
    <>
      <p>
        <Trans>Get the club's alerts on WhatsApp too: reminders to respond, cancellations and changes, missing documents. You choose which.</Trans>
      </p>
      <section class="card card-body stack">
        <TextField
          label={t`Your WhatsApp number`}
          type="tel"
          autoComplete="tel"
          placeholder="+55 21 99999-9999"
          value={phone}
          onInput={setPhone}
          maxLength={30}
          hint={t`With area code. Nobody in the app sees it, not even the admins.`}
        />
        <label class="whatsapp-consent">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.currentTarget.checked)} />
          <span>
            <Trans>I agree to receive alerts from the club on WhatsApp at this number. I can turn them off here at any time.</Trans>
          </span>
        </label>
        <Button variant="primary" icon="send" disabled={!phone.trim() || !consent} onClick={sendCode}>
          {sentTo ? <Trans>Send a new code</Trans> : <Trans>Send code</Trans>}
        </Button>
      </section>
      {sentTo ? (
        <section class="card card-body stack-sm" aria-label={t`Confirm number`}>
          <p class="small">{t`We sent a 6-digit code to ${sentTo} on WhatsApp.`}</p>
          <TextField label={t`Code`} inputMode="numeric" autoComplete="one-time-code" value={code} onInput={setCode} maxLength={6} />
          <Button
            variant="primary"
            disabled={code.trim().length !== 6}
            onClick={async () => {
              await api.post(`${PATH}/confirm`, { code: code.trim() });
              toast(t`Number confirmed. Alerts come on WhatsApp from now on.`);
              invalidate(PATH);
              reload();
            }}
          >
            <Trans>Confirm</Trans>
          </Button>
        </section>
      ) : null}
    </>
  );
}

function Confirmed({ me, reload }: { me: WhatsappMe; reload: () => void }) {
  const [kinds, setKinds] = useState<Kind[]>(me.kinds);
  const labels = kindLabels();
  // Fees only while the club uses the membership fees module
  const fees = useModule("dues");
  const shown = KINDS.filter((k) => k !== "fees" || fees);
  const phone = me.phone ?? "";
  return (
    <>
      <Notice icon="check">{t`Alerts go to ${phone} on WhatsApp.`}</Notice>
      <section class="card card-body stack-sm" aria-label={t`Alerts on WhatsApp`}>
        {shown.map((k) => (
          <SwitchRow
            key={k}
            label={labels[k].label}
            sub={labels[k].sub}
            checked={kinds.includes(k)}
            onChange={async (on) => {
              const next = on ? [...kinds, k] : kinds.filter((x) => x !== k);
              await api.put(`${PATH}/kinds`, { kinds: next });
              setKinds(next);
            }}
          />
        ))}
      </section>
      <Button
        variant="danger"
        onClick={async () => {
          const ok = await confirmDialog({ title: t`Remove number?`, message: t`No more alerts on WhatsApp. You can add a number again at any time.`, confirmLabel: t`Remove`, danger: true });
          if (!ok) return;
          await api.del(PATH);
          toast(t`Number removed.`);
          invalidate(PATH);
          reload();
        }}
      >
        <Trans>Remove number</Trans>
      </Button>
    </>
  );
}
