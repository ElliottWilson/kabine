// Profile → Membership fees: the own plan, open charges with the Pix code and "I have paid", the history. Parents in
// charge see their children's too.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import { api } from "../../../src/api";
import { fullDate } from "../../../src/format";
import { Icon } from "../../../src/icons";
import { useMe } from "../../../src/session";
import { invalidate, useQuery } from "../../../src/store";
import {
  Button,
  confirmDialog,
  ErrorBox,
  Notice,
  Segmented,
  Spinner,
  toast,
  TopBar,
  useDocumentTitle,
} from "../../../src/ui";
import {
  type ChargeView,
  type MyDues,
  type MyDuesPerson,
  PAYING_PLANS,
} from "../types";
import {
  brl,
  ChargePill,
  chargePath,
  chargeTitle,
  PixBox,
  planLabels,
} from "./common";

const PATH = "/dues/mine";

export function MyDuesPage() {
  useDocumentTitle(t`Payments`);
  const { data, error, reload } = useQuery<MyDues>(PATH);
  const me = useMe();
  return (
    <main class="page">
      <TopBar title={t`Payments`} back="/profil" />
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
            <Trans>
              Membership fees are for the players of the club's teams.
            </Trans>
          </Notice>
        ) : null}
        {data?.ready
          ? data.persons.map((p) => (
              <PersonDues
                key={p.person.id}
                dues={data}
                p={p}
                self={p.person.id === me.person.id}
                single={data.persons.length === 1}
              />
            ))
          : null}
      </div>
    </main>
  );
}

function PersonDues({
  dues,
  p,
  self,
  single,
}: {
  dues: MyDues;
  p: MyDuesPerson;
  self: boolean;
  single: boolean;
}) {
  const labels = planLabels();
  const open = p.charges.filter(
    (c) => c.status === "open" || c.status === "reported",
  );
  // Installments of a one-off charge after the next one wait in a short list, so twelve installments are not twelve
  // Pix codes; a tap shows one, for paying ahead
  const next = new Map<number, number>();
  for (const c of open)
    if (c.item)
      next.set(
        c.item.id,
        Math.min(next.get(c.item.id) ?? c.item.installment, c.item.installment),
      );
  const isLater = (c: ChargeView) =>
    !!c.item && c.item.installment > (next.get(c.item.id) ?? 0);
  const now = open.filter((c) => !isLater(c));
  const later = open.filter(isLater);
  const [shown, setShown] = useState<ReadonlySet<number>>(new Set());
  const toggle = (id: number) =>
    setShown((s) => {
      const nextShown = new Set(s);
      if (!nextShown.delete(id)) nextShown.add(id);
      return nextShown;
    });
  const history = p.charges.filter(
    (c) => c.status === "paid" || c.status === "waived",
  );
  const name = p.person.firstName;
  const amount = p.amountCents ? brl(p.amountCents) : "";
  const suggestion = p.suggestion ?? "";
  return (
    <section
      class="stack"
      aria-label={self ? t`My payments` : t`Payments of ${name}`}
    >
      {single ? null : (
        <h2 class="section-title">
          {self ? t`My payments` : t`Payments of ${name}`}
        </h2>
      )}
      {/* Only players of teams pay membership fees; others are here for a one-off charge */}
      {p.member ? (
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
                options={PAYING_PLANS.map((plan) => ({
                  value: plan,
                  label:
                    `${labels[plan]} ${dues.prices ? brl(dues.prices[plan]) : ""}`.trim(),
                }))}
                onChange={async (plan) => {
                  await api.put(`${PATH}/plan`, {
                    personId: p.person.id,
                    plan,
                  });
                  invalidate(PATH, "/forms/");
                }}
              />
              {p.suggestion ? (
                <Notice>{t`You suggested: “${suggestion}”. The club decides and sets it up for you; until then no fee is charged. You can also pick a plan here.`}</Notice>
              ) : null}
              <p class="small muted">
                {amount && p.plan ? (
                  t`${amount} per period. A change applies from the next charge.`
                ) : (
                  <Trans>
                    Choose how often you pay. A change applies from the next
                    charge.
                  </Trans>
                )}{" "}
                {/* Quarters and years start at fixed months; in between the monthly fee (worker/domain.ts, createCharges) */}
                {p.plan === "quarterly" ? (
                  <Trans>
                    Quarterly fees are charged in January, April, July and
                    October; until the next one, monthly.
                  </Trans>
                ) : null}
                {p.plan === "yearly" ? (
                  <Trans>
                    The yearly fee is charged in January; until then, monthly.
                  </Trans>
                ) : null}{" "}
                <Trans>Another amount? Talk to the club's board.</Trans>
              </p>
            </>
          )}
        </section>
      ) : null}
      {now.map((c) => (
        <section
          key={`${c.kind}-${c.id}`}
          class="card card-body stack-sm"
          aria-label={chargeTitle(c)}
        >
          <div class="row-gap" style={{ justifyContent: "space-between" }}>
            <strong>{chargeTitle(c)}</strong>
            <ChargePill charge={c} />
          </div>
          <div class="dues-amount">{brl(c.amountCents)}</div>
          <PayCharge charge={c} />
        </section>
      ))}
      {later.length ? (
        <section class="stack-sm" aria-label={t`Later installments`}>
          <h3 class="section-title">
            <Trans>Later installments</Trans>
          </h3>
          <p class="small muted">
            <Trans>To pay one ahead, open it for its Pix code.</Trans>
          </p>
          <ul class="list">
            {later.map((c) => {
              const amount = brl(c.amountCents);
              const due = fullDate(c.dueOn);
              const expanded = shown.has(c.id);
              return (
                <li key={`${c.kind}-${c.id}`}>
                  <button
                    type="button"
                    class="list-row dues-later"
                    aria-expanded={expanded}
                    onClick={() => toggle(c.id)}
                  >
                    <span class="main">
                      <span class="title">{chargeTitle(c)}</span>
                      <span class="sub">{t`${amount} · due ${due}`}</span>
                    </span>
                    {c.status === "reported" ? <ChargePill charge={c} /> : null}
                    <Icon name="chevron" size={18} />
                  </button>
                  {expanded ? (
                    <div class="dues-later-body stack-sm">
                      <PayCharge charge={c} />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {history.length ? (
        <section class="stack-sm" aria-label={t`History`}>
          <h3 class="section-title">
            <Trans>History</Trans>
          </h3>
          <ul class="list">
            {history.map((c) => (
              <li key={`${c.kind}-${c.id}`} class="list-row">
                <span class="main">
                  <span class="title">{chargeTitle(c)}</span>
                  <span class="sub">
                    {c.settledAt
                      ? `${brl(c.amountCents)} · ${fullDate(c.settledAt.slice(0, 10))}`
                      : brl(c.amountCents)}
                  </span>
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

/** Due date, reference, note, then the Pix code and "I have paid", or that it was reported. */
function PayCharge({ charge: c }: { charge: ChargeView }) {
  const due = fullDate(c.dueOn);
  const reference = c.reference;
  return (
    <>
      <p class="small muted">{t`Due on ${due} · reference ${reference}`}</p>
      {c.item?.note ? <p class="small">{c.item.note}</p> : null}
      {c.status === "reported" ? (
        <Notice icon="check">
          <Trans>
            You reported this as paid. The club confirms it once the payment
            shows in its account.
          </Trans>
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
              await api.post(`${chargePath(c)}/report`);
              toast(t`Thank you! The club will confirm it.`);
              invalidate(PATH);
            }}
          >
            <Trans>I have paid</Trans>
          </Button>
        </>
      )}
    </>
  );
}
