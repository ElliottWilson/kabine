// Administration → Membership fees: the Pix key and prices, then a month: who pays what, the charge due that month and
// its status, with confirm, "not received", mark as paid, waive, and each member's plan.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useState } from "preact/hooks";
import { api } from "../../../src/api";
import { personName, todayLocal } from "../../../src/format";
import { Icon } from "../../../src/icons";
import { invalidate, useQuery } from "../../../src/store";
import { Button, confirmDialog, ErrorBox, Notice, Segmented, Sheet, Spinner, TextField, toast, TopBar, useDocumentTitle } from "../../../src/ui";
import { MONTH, nextMonth } from "../shared/periods";
import { type ChargeView, type DuesAdminMonth, type DuesAdminRow, type DuesSettings, PLANS, type Plan } from "../types";
import { brl, ChargePill, chargePath, chargeTitle, ExportAllButton, parseBrl, periodLabel, planLabels } from "./common";

const base = "/dues/admin";

export function AdminDuesPage() {
  useDocumentTitle(t`Membership fees`);
  const [month, setMonth] = useState(() => todayLocal().slice(0, 7));
  const path = `${base}/month/${month}`;
  const { data, error, reload } = useQuery<DuesAdminMonth>(path);
  const refresh = () => invalidate(`${base}/`);
  return (
    <main class="page">
      <TopBar title={t`Membership fees`} kicker={t`Administration`} back="/verwaltung" />
      <div class="content stack">
        {error ? <ErrorBox error={error} onRetry={reload} /> : null}
        {!data && !error ? <Spinner /> : null}
        {data ? (
          <>
            <SettingsCard settings={data.settings} onSaved={refresh} />
            {data.settings ? (
              <>
                <div class="row-gap dues-month-nav">
                  <button type="button" class="icon-btn" aria-label={t`Previous month`} onClick={() => setMonth(nextMonth(month, -1))}>
                    <Icon name="back" size={22} />
                  </button>
                  <h2 class="section-title" style={{ margin: 0, flex: 1, textAlign: "center" }}>
                    {periodLabel(month)}
                  </h2>
                  <button type="button" class="icon-btn" aria-label={t`Next month`} onClick={() => setMonth(nextMonth(month))}>
                    <Icon name="chevron" size={22} />
                  </button>
                </div>
                <MonthView data={data} month={month} onChanged={refresh} />
              </>
            ) : null}
          </>
        ) : null}
      </div>
    </main>
  );
}

function SettingsCard({ settings, onSaved }: { settings: DuesSettings | null; onSaved: () => void }) {
  const [open, setOpen] = useState(!settings);
  const [pixKey, setPixKey] = useState(settings?.pixKey ?? "");
  const [name, setName] = useState(settings?.name ?? "");
  const [city, setCity] = useState(settings?.city ?? "");
  const reais = (c: number | undefined) => (c ? String(c / 100).replace(".", ",") : "");
  const [monthly, setMonthly] = useState(reais(settings?.prices.monthly));
  const [quarterly, setQuarterly] = useState(reais(settings?.prices.quarterly));
  const [yearly, setYearly] = useState(reais(settings?.prices.yearly));
  const [startMonth, setStartMonth] = useState(settings?.startMonth ?? todayLocal().slice(0, 7));
  const prices = { monthly: parseBrl(monthly), quarterly: parseBrl(quarterly), yearly: parseBrl(yearly) };
  const valid = pixKey.trim() && name.trim() && city.trim() && prices.monthly && prices.quarterly && prices.yearly && MONTH.test(startMonth);
  if (!open && settings) {
    const key = settings.pixKey;
    return (
      <ul class="list">
        <li>
          <button type="button" class="list-row" onClick={() => setOpen(true)}>
            <Icon name="settings" size={22} />
            <span class="main">
              <span class="title">
                <Trans>Pix and prices</Trans>
              </span>
              <span class="sub">{`${key} · ${brl(settings.prices.monthly)} / ${brl(settings.prices.quarterly)} / ${brl(settings.prices.yearly)}`}</span>
            </span>
            <Icon name="chevron" size={18} />
          </button>
        </li>
      </ul>
    );
  }
  return (
    <section class="card card-body stack-sm" aria-label={t`Pix and prices`}>
      <h2 class="section-title" style={{ margin: 0 }}>
        <Trans>Pix and prices</Trans>
      </h2>
      <TextField label={t`Pix key`} value={pixKey} onInput={setPixKey} hint={t`The club's key: e-mail, CNPJ, phone with +55 or a random key.`} maxLength={77} />
      <TextField label={t`Recipient name`} value={name} onInput={setName} hint={t`As the bank shows the account holder, at most 25 characters.`} maxLength={25} />
      <TextField label={t`City`} value={city} onInput={setCity} maxLength={15} />
      <div class="grid-2" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
        <TextField label={t`Monthly (R$)`} value={monthly} onInput={setMonthly} />
        <TextField label={t`Quarterly (R$)`} value={quarterly} onInput={setQuarterly} />
        <TextField label={t`Yearly (R$)`} value={yearly} onInput={setYearly} />
      </div>
      <TextField label={t`First month charged`} type="month" value={startMonth} onInput={setStartMonth} />
      <p class="small muted">
        <Trans>Fees are due on the last Monday of the month: monthly every month, quarterly in January, April, July and October, yearly in January.</Trans>
      </p>
      <Button
        variant="primary"
        disabled={!valid}
        onClick={async () => {
          await api.put(`${base}/settings`, { pixKey: pixKey.trim(), name: name.trim(), city: city.trim(), prices, startMonth });
          toast(t`Saved.`);
          setOpen(false);
          onSaved();
        }}
      >
        <Trans>Save</Trans>
      </Button>
    </section>
  );
}

function MonthView({ data, month, onChanged }: { data: DuesAdminMonth; month: string; onChanged: () => void }) {
  const [editing, setEditing] = useState<DuesAdminRow | null>(null);
  const settings = data.settings!;
  const charges = data.rows.flatMap((r) => (r.charge ? [r.charge] : []));
  const count = (f: (c: ChargeView) => boolean) => charges.filter(f).length;
  const reported = charges.filter((c) => c.status === "reported");
  const suggested = data.rows.filter((r) => r.suggestion);
  const noPlan = data.rows.filter((r) => !r.plan && !r.suggestion).length;
  const label = periodLabel(month);
  const settle = async (c: ChargeView, status: "open" | "paid" | "waived") => {
    await api.put(chargePath(c, true), { status });
    onChanged();
  };
  const before = month < settings.startMonth;
  const startLabel = periodLabel(settings.startMonth);
  const reportedCount = reported.length;
  // Reported, then late, then open, then the rest: what needs an admin first
  const rank = (r: DuesAdminRow) => (!r.charge ? 5 : r.charge.status === "reported" ? 0 : r.charge.late ? 1 : r.charge.status === "open" ? 2 : 3);
  const rows = [...data.rows].sort((a, b) => rank(a) - rank(b));
  return (
    <>
      {data.staleReports.length ? (
        <Notice kind="warn" icon="alert">
          {t`Waiting for confirmation for more than 7 days:`} {data.staleReports.map((c) => `${personName(c.person)} (${chargeTitle(c)})`).join(", ")}
        </Notice>
      ) : null}
      {suggested.length ? (
        <section class="stack-sm" aria-label={t`Suggested another amount`}>
          <h2 class="section-title" style={{ margin: 0 }}>
            <Trans>Suggested another amount</Trans>
          </h2>
          <p class="small muted">
            <Trans>From the registration form. Nothing is charged until you set a plan: tap a name.</Trans>
          </p>
          <ul class="list">
            {suggested.map((r) => (
              <li key={r.person.id}>
                <button type="button" class="list-row" onClick={() => setEditing(r)}>
                  <span class="main">
                    <span class="title">{personName(r.person)}</span>
                    <span class="sub">{`“${r.suggestion}”`}</span>
                  </span>
                  <Icon name="chevron" size={18} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <div class="stat-tiles" role="group" aria-label={t`Overview`}>
        <div class="stat-tile yellow">
          <div class="n">{count((c) => c.status === "paid")}</div>
          <div class="l">
            <Trans>paid</Trans>
          </div>
        </div>
        <div class="stat-tile">
          <div class="n">{reported.length}</div>
          <div class="l">
            <Trans>to confirm</Trans>
          </div>
        </div>
        <div class="stat-tile">
          <div class="n">{count((c) => c.status === "open" && !c.late)}</div>
          <div class="l">
            <Trans>open</Trans>
          </div>
        </div>
        <div class="stat-tile dark">
          <div class="n">{count((c) => c.late)}</div>
          <div class="l">
            <Trans>late</Trans>
          </div>
        </div>
      </div>
      {before ? (
        <Notice>{t`Fees start in ${startLabel}.`}</Notice>
      ) : (
        <Button
          variant="coach"
          block
          onClick={async () => {
            const ok = await confirmDialog({
              title: t`Create the fees of ${label}?`,
              message: t`Every member with a plan gets the charge due this month, with a notification. Nobody is charged twice.`,
              confirmLabel: t`Create`,
            });
            if (!ok) return;
            const res = await api.post<{ created: number }>(`${base}/month/${month}/charges`);
            const created = res.created;
            toast(created ? t`${created} charges created.` : t`Nothing new to charge.`);
            onChanged();
          }}
        >
          {t`Create the fees of ${label}`}
        </Button>
      )}
      {reported.length > 1 ? (
        <Button
          block
          icon="check"
          onClick={async () => {
            for (const c of reported) await api.put(`${base}/charges/${c.id}`, { status: "paid" });
            toast(t`Confirmed.`);
            onChanged();
          }}
        >
          {t`Confirm all ${reportedCount} reported payments`}
        </Button>
      ) : null}
      {noPlan ? <p class="small muted">{t`${noPlan} members have no plan yet: tap a name to set one.`}</p> : null}
      <ul class="list">
        {rows.map((r) => {
          const c = r.charge;
          const labels = planLabels();
          // With a charge: what was charged (plan, amount, period), not the plan chosen since; a switch shows as "next"
          const next = c && r.plan && r.plan !== c.plan ? labels[r.plan] : null;
          const sub = c
            ? [c.plan ? labels[c.plan] : "", brl(c.amountCents), c.plan !== "monthly" && c.period ? periodLabel(c.period) : "", next ? t`next: ${next}` : ""]
            : [r.plan ? labels[r.plan] : r.suggestion ? `${t`No plan`} · “${r.suggestion}”` : t`No plan`, r.plan && r.plan !== "exempt" ? brl(r.ownAmountCents ?? settings.prices[r.plan]) : ""];
          return (
            <li class="dues-row">
              <button type="button" class="list-row" onClick={() => setEditing(r)}>
                <span class="main">
                  <span class="title">{personName(r.person)}</span>
                  {/* Quarters and years show their period; a month is the month shown */}
                  <span class="sub">{sub.filter(Boolean).join(" · ")}</span>
                </span>
                {c ? <ChargePill charge={c} /> : null}
              </button>
              {c ? (
                <div class="btn-row dues-actions">
                  {c.status === "reported" ? (
                    <>
                      <Button size="sm" variant="primary" icon="check" onClick={() => settle(c, "paid")}>
                        <Trans>Confirm</Trans>
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => settle(c, "open")}>
                        <Trans>Not received</Trans>
                      </Button>
                    </>
                  ) : c.status === "open" ? (
                    <>
                      <Button size="sm" icon="check" onClick={() => settle(c, "paid")}>
                        <Trans>Mark as paid</Trans>
                      </Button>
                      <Button
                        size="sm"
                        icon="bell"
                        onClick={async () => {
                          await api.post(`${base}/charges/${c.id}/remind`);
                          toast(t`Reminder sent.`);
                        }}
                      >
                        <Trans>Remind now</Trans>
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => settle(c, "waived")}>
                        <Trans>Waive</Trans>
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" variant="ghost" onClick={() => settle(c, "open")}>
                      <Trans>Reopen</Trans>
                    </Button>
                  )}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      <a class="btn btn-secondary" href={`/api${base}/month/${month}/export`} download>
        {t`Download ${label} as CSV`}
      </a>
      <ExportAllButton />
      {editing ? <PlanSheet row={editing} settings={settings} onClose={() => setEditing(null)} onSaved={onChanged} /> : null}
    </>
  );
}

function PlanSheet({ row, settings, onClose, onSaved }: { row: DuesAdminRow; settings: DuesSettings; onClose: () => void; onSaved: () => void }) {
  const labels = planLabels();
  // The amount in a suggestion is filled in for the admin to check; only a bare amount is taken as a monthly fee
  const suggestion = row.suggestion ?? "";
  const numbers = suggestion.match(/\d[\d.,]*\d|\d/g) ?? [];
  const ownAmount = row.ownAmountCents ?? (numbers.length === 1 ? parseBrl(numbers[0]!) : null);
  const name = row.person.firstName;
  const [plan, setPlan] = useState<Plan | "none">(row.plan ?? (parseBrl(suggestion) ? "monthly" : "none"));
  const turnsDown = !!suggestion && plan === "none";
  const [own, setOwn] = useState(ownAmount ? String(ownAmount / 100).replace(".", ",") : "");
  const ownCents = own.trim() ? parseBrl(own) : null;
  const price = plan !== "none" && plan !== "exempt" ? brl(settings.prices[plan]) : "";
  return (
    <Sheet open title={personName(row.person)} onClose={onClose}>
      <div class="stack-sm">
        {row.suggestion ? (
          <Notice>{t`${name} suggested: “${suggestion}”. Set the plan and the amount you agree on, or turn it down with “No plan”: the app then asks ${name} to choose again.`}</Notice>
        ) : null}
        <Segmented
          label={t`Plan`}
          value={plan}
          options={[...PLANS.map((p) => ({ value: p as Plan | "none", label: labels[p] })), { value: "none", label: t`No plan` }]}
          onChange={setPlan}
        />
        {plan !== "none" && plan !== "exempt" ? (
          <TextField label={t`Own amount per period (R$, optional)`} value={own} onInput={setOwn} hint={t`Empty: the club's price, ${price}.`} />
        ) : null}
        <p class="small muted">
          <Trans>Applies to the next charges; charges already created stay as they are.</Trans>
        </p>
        <Button
          variant={turnsDown ? "danger" : "primary"}
          block
          disabled={plan !== "none" && plan !== "exempt" && !!own.trim() && !ownCents}
          onClick={async () => {
            await api.put(`${base}/members/${row.person.id}`, { plan: plan === "none" ? null : plan, amountCents: plan === "none" || plan === "exempt" ? null : ownCents });
            invalidate("/forms/");
            toast(t`Saved.`);
            onSaved();
            onClose();
          }}
        >
          {turnsDown ? t`Turn down` : t`Save`}
        </Button>
      </div>
    </Sheet>
  );
}
