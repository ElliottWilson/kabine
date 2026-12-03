// Profile → WhatsApp: the person adds their number, agrees, confirms it with a code sent on WhatsApp, and picks which
// alerts they want there. Removing the number stops everything at once.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import { api } from "../../../src/api";
import { invalidate, useQuery } from "../../../src/store";
import { Icon } from "../../../src/icons";
import { Button, confirmDialog, ErrorBox, Notice, Spinner, SwitchRow, TextField, toast, TopBar, useDocumentTitle } from "../../../src/ui";
import { KINDS, type Kind, type WhatsappMe } from "../types";

const PATH = "/whatsapp/me";

const kindLabels = (): Record<Kind, { label: string; sub: string }> => ({
  reminders: { label: t`Reminders to respond`, sub: t`Before the deadline of a training or match you have not answered.` },
  changes: { label: t`Cancellations and changes`, sub: t`When a training or match is cancelled or its date, time or venue changes.` },
  documents: { label: t`Missing documents`, sub: t`Before a match, when your registration form is missing something needed to play.` },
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

/**
 * On "How the club reaches you" (core page, app hook channel): the same steps inline. Nothing while the club has not
 * set WhatsApp up.
 */
export function WhatsappChannelSetup() {
  const { data, reload } = useQuery<WhatsappMe>(PATH);
  if (!data?.available) return null;
  return (
    <section class="stack-sm" aria-label={t`WhatsApp`}>
      <h2 class="section-title">
        <Trans>WhatsApp</Trans>
      </h2>
      <Body me={data} reload={reload} />
    </section>
  );
}

/**
 * Profile → Notifications, "How you get them" (app hook channel.row): WhatsApp's state, leading to this module's page
 * to add the number or choose the alerts. Nothing while the club has not set WhatsApp up.
 */
export function WhatsappChannelRow() {
  const { data } = useQuery<WhatsappMe>(PATH);
  if (!data?.available) return null;
  const labels = kindLabels();
  const phone = data.phone ?? "";
  const chosen = KINDS.filter((k) => data.kinds.includes(k))
    .map((k) => labels[k].label.toLowerCase())
    .join(", ");
  return (
    <li>
      <a class="list-row" href="/profil/whatsapp">
        <Icon name="phone" size={22} />
        <span class="main">
          <span class="title">
            <Trans>WhatsApp</Trans>
          </span>
          <span class="sub">
            {!data.confirmed ? t`Add your number to get alerts on WhatsApp` : chosen ? t`${phone}: ${chosen}` : t`${phone}: no alerts chosen`}
          </span>
        </span>
        <Icon name="chevron" size={18} />
      </a>
    </li>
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
  const phone = me.phone ?? "";
  return (
    <>
      <Notice icon="check">{t`Alerts go to ${phone} on WhatsApp.`}</Notice>
      <section class="card card-body stack-sm" aria-label={t`Alerts on WhatsApp`}>
        {KINDS.map((k) => (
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
