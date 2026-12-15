// Administration → WhatsApp: the club's number at Meta (phone number ID, access token) and the names of the approved
// templates. The token is stored encrypted and never shown again.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import { api } from "../../../src/api";
import { useModule } from "../../../src/club";
import { useQuery } from "../../../src/store";
import { Button, ErrorBox, Notice, Spinner, TextField, toast, TopBar, useDocumentTitle } from "../../../src/ui";
import type { TemplateNames, WhatsappAdmin } from "../types";

const PATH = "/whatsapp/admin";

export function WhatsappAdminPage() {
  useDocumentTitle(t`WhatsApp`);
  const { data, error, reload } = useQuery<WhatsappAdmin>(PATH);
  return (
    <main class="page">
      <TopBar title={t`WhatsApp`} kicker={t`Administration`} back="/verwaltung" />
      <div class="content stack">
        {error ? <ErrorBox error={error} onRetry={reload} /> : null}
        {!data && !error ? <Spinner /> : null}
        {data ? <Settings key={data.phoneNumberId} data={data} reload={reload} /> : null}
      </div>
    </main>
  );
}

const templateLabels = (): Record<keyof TemplateNames, string> => ({
  reminder: t`Reminder to respond`,
  cancelled: t`Cancelled`,
  changed: t`Changed`,
  documents: t`Missing documents`,
  fee: t`Membership fee (Pix QR code as picture)`,
  charge: t`One-off charge (Pix QR code as picture)`,
  code: t`Confirmation code (authentication)`,
});

function Settings({ data, reload }: { data: WhatsappAdmin; reload: () => void }) {
  const [phoneNumberId, setPhoneNumberId] = useState(data.phoneNumberId);
  const [token, setToken] = useState("");
  const [language, setLanguage] = useState(data.language);
  const [templates, setTemplates] = useState<TemplateNames>(data.templates);
  const labels = templateLabels();
  // The fee and charge templates only while the club uses the membership fees module
  const fees = useModule("dues");
  const shown = (Object.keys(labels) as (keyof TemplateNames)[]).filter((k) => (k !== "fee" && k !== "charge") || fees);
  const count = data.confirmedNumbers;
  return (
    <>
      <p class="small muted">
        <Trans>
          The club's WhatsApp Business number at Meta sends the alerts. Each one must be an approved template in WhatsApp Manager; messages cost a little per
          message, billed by Meta.
        </Trans>
      </p>
      <section class="card card-body stack">
        <TextField label={t`Phone number ID`} value={phoneNumberId} onInput={setPhoneNumberId} inputMode="numeric" hint={t`WhatsApp Manager → Phone numbers, or the API setup page of the app.`} />
        <TextField
          label={t`Access token`}
          type="password"
          value={token}
          onInput={setToken}
          hint={data.hasToken ? t`Stored encrypted. Leave empty to keep it.` : t`A permanent token of a system user with the WhatsApp permissions.`}
        />
        <TextField label={t`Template language`} value={language} onInput={setLanguage} hint={t`As registered at Meta, e.g. pt_BR.`} maxLength={5} />
      </section>
      <section class="card card-body stack" aria-label={t`Templates`}>
        <h2 class="section-title" style={{ margin: 0 }}>
          <Trans>Templates</Trans>
        </h2>
        {shown.map((k) => (
          <TextField key={k} label={labels[k]} value={templates[k]} onInput={(v) => setTemplates({ ...templates, [k]: v.trim() })} />
        ))}
      </section>
      <Button
        variant="primary"
        block
        onClick={async () => {
          await api.put(PATH, { phoneNumberId: phoneNumberId.trim(), ...(token.trim() ? { token: token.trim() } : {}), language: language.trim(), templates });
          setToken("");
          toast(t`Saved.`);
          reload();
        }}
      >
        <Trans>Save</Trans>
      </Button>
      {data.hasToken ? (
        <Button
          block
          icon="send"
          onClick={async () => {
            await api.post(`${PATH}/test`);
            toast(t`Test message sent to your WhatsApp, with the sample code 000000. You don't need to enter it.`);
          }}
        >
          {/* The SMS module has a button with the same English text, which says "SMS" in other languages */}
          <Trans context="WhatsApp">Send test message</Trans>
        </Button>
      ) : null}
      <Notice>{t`Confirmed numbers: ${count}`}</Notice>
    </>
  );
}
