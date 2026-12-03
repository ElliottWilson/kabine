// Profile → Membership fees: the own plan, open charges with the Pix code and "I have paid", the history. Parents in
// charge see their children's too.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { api } from "../../../src/api";
import { fullDate } from "../../../src/format";
import { useMe } from "../../../src/session";
import { invalidate, useQuery } from "../../../src/store";
import { Button, confirmDialog, ErrorBox, Notice, Segmented, Spinner, toast, TopBar, useDocumentTitle } from "../../../src/ui";
import { type MyDues, type MyDuesPerson, PAYING_PLANS } from "../types";
import { brl, ChargePill, chargeTitle, PixBox, planLabels } from "./common";

const PATH = "/dues/mine";

export function MyDuesPage() {
  useDocumentTitle(t`Membership fees`);
  const { data, error, reload } = useQuery<MyDues>(PATH);
  const me = useMe();
  return (
    <main class="page">
      <TopBar title={t`Membership fees`} back="/profil" />
      <div class="content stack">
        {error ? <ErrorBox error={error} onRetry={reload} /> : null}
        {!data && !error ? <Spinner /> : null}
        {data && !data.ready ? (
          <Notice>
            <Trans>The club has not set up the membership fees yet.</Trans>
          </Notice>
        ) : null}
        {data?.ready && !data.persons.length ? (
          <Notice>
            <Trans>Membership fees are for the players of the club's teams.</Trans>
          </Notice>
        ) : null}
        {data?.ready
          ? data.persons.map((p) => <PersonDues key={p.person.id} dues={data} p={p} self={p.person.id === me.person.id} single={data.persons.length === 1} />)
          : null}
      </div>
    </main>
  );
}

function PersonDues({ dues, p, self, single }: { dues: MyDues; p: MyDuesPerson; self: boolean; single: boolean }) {
  const labels = planLabels();
  const open = p.charges.filter((c) => c.status === "open" || c.status === "reported");
  const history = p.charges.filter((c) => c.status === "paid" || c.status === "waived");
  const name = p.person.firstName;
  const amount = p.amountCents ? brl(p.amountCents) : "";
  return (
    <section class="stack" aria-label={self ? t`My fees` : t`Fees of ${name}`}>
      {single ? null : <h2 class="section-title">{self ? t`My fees` : t`Fees of ${name}`}</h2>}
      <section class="card card-body stack-sm" aria-label={t`Plan`}>
        <h3 class="section-title" style={{ margin: 0 }}>
          <Trans>Plan</Trans>
        </h3>
        {p.plan === "exempt" ? (
          <p>
            <Trans>Exempt: no fees to pay.</Trans>
          </p>
        ) : (
          <>
            <Segmented
              label={t`Plan`}
              value={p.plan ?? ("" as never)}
              options={PAYING_PLANS.map((plan) => ({ value: plan, label: `${labels[plan]} ${dues.prices ? brl(dues.prices[plan]) : ""}`.trim() }))}
              onChange={async (plan) => {
                await api.put(`${PATH}/plan`, { personId: p.person.id, plan });
                invalidate(PATH);
              }}
            />
            <p class="small muted">
              {amount && p.plan ? t`${amount} per period. A change applies from the next charge.` : <Trans>Choose how often you pay. A change applies from the next charge.</Trans>}{" "}
              {/* Quarters and years start at fixed months; in between the monthly fee (worker/domain.ts, createCharges) */}
              {p.plan === "quarterly" ? <Trans>Quarterly fees are charged in January, April, July and October; until the next one, monthly.</Trans> : null}
              {p.plan === "yearly" ? <Trans>The yearly fee is charged in January; until then, monthly.</Trans> : null}{" "}
              <Trans>Another amount? Talk to the club's board.</Trans>
            </p>
          </>
        )}
      </section>
      {open.map((c) => {
        const due = fullDate(c.dueOn);
        const reference = c.reference;
        return (
        <section class="card card-body stack-sm" aria-label={chargeTitle(c)}>
          <div class="row-gap" style={{ justifyContent: "space-between" }}>
            <strong>{chargeTitle(c)}</strong>
            <ChargePill charge={c} />
          </div>
          <div class="dues-amount">{brl(c.amountCents)}</div>
          <p class="small muted">{t`Due on ${due} · reference ${reference}`}</p>
          {c.status === "reported" ? (
            <Notice icon="check">
              <Trans>You reported this as paid. The club confirms it once the payment shows in its account.</Trans>
            </Notice>
          ) : (
            <>
              {c.pix ? <PixBox pix={c.pix} /> : null}
              <Button
                variant="primary"
                block
                icon="check"
                onClick={async () => {
                  const ok = await confirmDialog({
                    title: t`Have you paid?`,
                    message: t`The reminders stop. The club checks its account and confirms the payment, or tells you if it is not there.`,
                    confirmLabel: t`I have paid`,
                  });
                  if (!ok) return;
                  await api.post(`/dues/charges/${c.id}/report`);
                  toast(t`Thank you! The club will confirm it.`);
                  invalidate(PATH);
                }}
              >
                <Trans>I have paid</Trans>
              </Button>
            </>
          )}
        </section>
        );
      })}
      {history.length ? (
        <section class="stack-sm" aria-label={t`History`}>
          <h3 class="section-title">
            <Trans>History</Trans>
          </h3>
          <ul class="list">
            {history.map((c) => (
              <li class="list-row">
                <span class="main">
                  <span class="title">{chargeTitle(c)}</span>
                  <span class="sub">{c.settledAt ? `${brl(c.amountCents)} · ${fullDate(c.settledAt.slice(0, 10))}` : brl(c.amountCents)}</span>
                </span>
                <ChargePill charge={c} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </section>
  );
}
