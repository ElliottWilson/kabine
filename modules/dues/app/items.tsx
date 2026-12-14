// Administration → One-off charges (kit, a game, transport): the list, a new charge for the people picked (from an
// event: those taking part), and a charge's payers with each installment's status: confirm, remind, waive.
import { plural, t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useLocation } from "preact-iso";
import { useState } from "preact/hooks";
import { api } from "../../../src/api";
import { fullDate, personName, todayLocal } from "../../../src/format";
import { Icon } from "../../../src/icons";
import { invalidate, useQuery } from "../../../src/store";
import {
  Button,
  confirmDialog,
  Empty,
  ErrorBox,
  Field,
  Notice,
  Sheet,
  Spinner,
  TextField,
  toast,
  TopBar,
  useDocumentTitle,
} from "../../../src/ui";
import {
  DATE,
  installmentsOf,
  MAX_INSTALLMENTS,
  MIN_INSTALLMENT_CENTS,
} from "../shared/installments";
import type {
  ChargeView,
  EventPayers,
  ItemAdminRow,
  ItemAdminView,
  ItemSummary,
  PayerChoice,
} from "../types";
import {
  brl,
  ChargePill,
  chargePath,
  ExportAllButton,
  parseBrl,
} from "./common";

const BASE = "/dues/admin";
export const ITEMS_PATH = "/verwaltung/cobrancas";
const refresh = () => invalidate(`${BASE}/items`, "/dues/mine");

/** "YYYY-MM-DD" n days later */
const plusDays = (date: string, n: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + n * 86_400_000)
    .toISOString()
    .slice(0, 10);

export function AdminItemsPage() {
  useDocumentTitle(t`One-off charges`);
  const { data, error, reload } = useQuery<{
    ready: boolean;
    items: ItemSummary[];
  }>(`${BASE}/items`);
  return (
    <main class="page">
      <TopBar
        title={t`One-off charges`}
        kicker={t`Administration`}
        back="/verwaltung"
      />
      <div class="content stack">
        <p class="small muted">
          <Trans>
            Kit, a game, transport: a Pix charge for the people you pick, in one
            payment or in monthly installments. They pay and report it like the
            membership fees, and you confirm.
          </Trans>
        </p>
        {error ? <ErrorBox error={error} onRetry={reload} /> : null}
        {!data && !error ? <Spinner /> : null}
        {data && !data.ready ? (
          <Notice kind="warn" icon="alert">
            <Trans>
              Set up the club's Pix key first, under{" "}
              <a href="/verwaltung/mensalidades">Membership fees</a>.
            </Trans>
          </Notice>
        ) : null}
        {data?.ready ? (
          <a class="btn btn-primary" href={`${ITEMS_PATH}/nova`}>
            <Icon name="plus" size={18} />
            <Trans>New charge</Trans>
          </a>
        ) : null}
        {data && !data.items.length ? (
          <Empty title={t`No one-off charges yet`} icon="chart" />
        ) : null}
        {data?.items.length ? (
          <ul class="list">
            {data.items.map((i) => {
              const reported = i.counts.reported;
              const late = i.counts.late;
              return (
                <li key={i.id}>
                  <a class="list-row" href={`${ITEMS_PATH}/${i.id}`}>
                    <span class="main">
                      <span class="title">{i.title}</span>
                      <span class="sub">{itemLine(i)}</span>
                    </span>
                    {reported ? (
                      <span class="pill pill-open">{t`${reported} to confirm`}</span>
                    ) : null}
                    {late ? (
                      <span class="pill pill-late">{t`${late} late`}</span>
                    ) : null}
                    <Icon name="chevron" size={18} />
                  </a>
                </li>
              );
            })}
          </ul>
        ) : null}
        <ExportAllButton />
      </div>
    </main>
  );
}

/** "R$ 900,00 in 3 installments · 20 people · R$ 3.000,00 of R$ 18.000,00 received" */
function itemLine(i: ItemSummary): string {
  const amount = brl(i.amountCents);
  const count = i.installments;
  const persons = i.counts.persons;
  const people = plural(persons, { one: "# person", other: "# people" });
  const collected = brl(i.counts.collectedCents);
  const expected = brl(i.counts.expectedCents);
  const price = count > 1 ? t`${amount} in ${count} installments` : amount;
  const received = t`${collected} of ${expected} received`;
  return [price, people, received].join(" · ");
}

// New charge -----------------------------------------------------------------------------------------------------------

export function NewItemPage() {
  useDocumentTitle(t`New charge`);
  const { route } = useLocation();
  // From an event page: ?evento=<id> proposes the people taking part
  const [eventId] = useState(
    () => Number(new URLSearchParams(location.search).get("evento")) || null,
  );
  const choice = useQuery<PayerChoice>(`${BASE}/payers`);
  const event = useQuery<EventPayers>(
    eventId ? `${BASE}/events/${eventId}/payers` : null,
  );
  const loaded = !!choice.data && (!eventId || !!event.data || !!event.error);
  return (
    <main class="page">
      <TopBar
        title={t`New charge`}
        kicker={t`One-off charges`}
        back={ITEMS_PATH}
      />
      <div class="content stack">
        {choice.error ? (
          <ErrorBox error={choice.error} onRetry={choice.reload} />
        ) : null}
        {event.error ? (
          <ErrorBox error={event.error} onRetry={event.reload} />
        ) : null}
        {!loaded && !choice.error ? <Spinner /> : null}
        {loaded && choice.data ? (
          <NewItemForm
            choice={choice.data}
            event={event.data ?? null}
            eventId={event.data ? eventId : null}
            onCreated={(id) => {
              refresh();
              route(`${ITEMS_PATH}/${id}`, true);
            }}
          />
        ) : null}
      </div>
    </main>
  );
}

function NewItemForm({
  choice,
  event,
  eventId,
  onCreated,
}: {
  choice: PayerChoice;
  event: EventPayers | null;
  eventId: number | null;
  onCreated: (id: number) => void;
}) {
  const today = todayLocal();
  const eventDay = event?.startsAt.slice(0, 10) ?? null;
  const [title, setTitle] = useState(() =>
    event && eventDay
      ? `${event.title} · ${fullDate(eventDay)}`.slice(0, 80)
      : "",
  );
  const [amount, setAmount] = useState("");
  const [count, setCount] = useState(1);
  // Pay before the game or trip; otherwise in a week
  const [dueOn, setDueOn] = useState(() =>
    eventDay && eventDay > today ? eventDay : plusDays(today, 7),
  );
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState<Set<number>>(
    () => new Set(event?.personIds ?? []),
  );
  const [busy, setBusy] = useState(false);
  const cents = amount.trim() ? parseBrl(amount) : null;
  const tooSmall = !!cents && cents < count * MIN_INSTALLMENT_CENTS;
  const plan =
    cents && !tooSmall && DATE.test(dueOn)
      ? installmentsOf(cents, count, dueOn)
      : null;
  const valid = !!title.trim() && !!plan && picked.size > 0;
  const persons = picked.size;
  const people = plural(persons, { one: "# person", other: "# people" });
  const proposed = event?.personIds.length ?? 0;
  const create = async () => {
    const ok = await confirmDialog({
      title: t`Charge ${people}?`,
      message: t`Each of them gets a push and an e-mail with the Pix code. Amount, installments and due dates cannot be changed afterwards.`,
      confirmLabel: t`Charge`,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await api.post<{ id: number; charged: number }>(
        `${BASE}/items`,
        {
          title: title.trim(),
          note: note.trim() || null,
          amountCents: cents,
          installments: count,
          firstDueOn: dueOn,
          eventId,
          personIds: [...picked],
        },
      );
      const charged = res.charged;
      toast(
        plural(charged, {
          one: "# person charged.",
          other: "# people charged.",
        }),
      );
      onCreated(res.id);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {event ? (
        <Notice icon="calendar">
          {plural(proposed, {
            one: "# person taking part in the event is picked. Change the list below if needed.",
            other:
              "# people taking part in the event are picked. Change the list below if needed.",
          })}
        </Notice>
      ) : null}
      <section class="card card-body stack-sm" aria-label={t`What is it for`}>
        <TextField
          label={t`What is it for`}
          value={title}
          onInput={setTitle}
          maxLength={80}
          hint={t`For example: Kit 2027, Bus to the away game, Tournament fee.`}
        />
        <div class="grid-2">
          <TextField
            label={t`Amount per person (R$)`}
            value={amount}
            onInput={setAmount}
            error={
              amount.trim() && !cents
                ? t`Enter an amount, e.g. 150 or 150,50.`
                : null
            }
          />
          <Field label={t`Installments`}>
            {(fid) => (
              <select
                id={fid}
                class="input"
                value={String(count)}
                onChange={(e) =>
                  setCount(Number((e.target as HTMLSelectElement).value))
                }
              >
                {Array.from({ length: MAX_INSTALLMENTS }, (_, i) => i + 1).map(
                  (n) => (
                    <option key={n} value={String(n)}>
                      {n === 1 ? t`1 (single payment)` : String(n)}
                    </option>
                  ),
                )}
              </select>
            )}
          </Field>
        </div>
        <TextField
          label={count > 1 ? t`First installment due on` : t`Due on`}
          type="date"
          value={dueOn}
          onInput={setDueOn}
          hint={
            count > 1
              ? t`The next installments are due on the same day of the following months.`
              : undefined
          }
        />
        {tooSmall ? (
          <p class="small warn-text">{t`Each installment must be at least R$ 1.`}</p>
        ) : null}
        {plan && count > 1 ? <Schedule plan={plan} /> : null}
        <Field label={t`Note for the payers (optional)`}>
          {(id) => (
            <textarea
              id={id}
              class="textarea"
              rows={2}
              maxLength={500}
              value={note}
              onInput={(e) => setNote(e.currentTarget.value)}
            />
          )}
        </Field>
      </section>
      <section class="card card-body stack-sm" aria-label={t`Who pays`}>
        <h2 class="section-title" style={{ margin: 0 }}>
          <Trans>Who pays</Trans>
        </h2>
        <PeoplePicker choice={choice} picked={picked} onChange={setPicked} />
      </section>
      {plan && picked.size ? (
        <p class="small muted">{totalLine(picked.size, cents!)}</p>
      ) : null}
      <Button
        variant="primary"
        block
        disabled={!valid || busy}
        onClick={create}
      >
        {picked.size ? t`Charge ${people}` : t`Charge`}
      </Button>
    </>
  );
}

/** "20 people × R$ 900,00 = R$ 18.000,00" */
function totalLine(persons: number, cents: number): string {
  const people = plural(persons, { one: "# person", other: "# people" });
  const amount = brl(cents);
  const total = brl(cents * persons);
  return t`${people} × ${amount} = ${total}`;
}

function Schedule({
  plan,
}: {
  plan: { installment: number; amountCents: number; dueOn: string }[];
}) {
  return (
    <ul class="small dues-schedule">
      {plan.map((i) => {
        const n = i.installment;
        const amount = brl(i.amountCents);
        const due = fullDate(i.dueOn);
        return <li key={n}>{t`${n}. ${amount} on ${due}`}</li>;
      })}
    </ul>
  );
}

/** Whole teams as chips (their players), single people with a checkbox, a search over names and teams. */
function PeoplePicker({
  choice,
  picked,
  onChange,
  exclude,
}: {
  choice: PayerChoice;
  picked: Set<number>;
  onChange: (next: Set<number>) => void;
  exclude?: Set<number>;
}) {
  const [search, setSearch] = useState("");
  const people = choice.people.filter((p) => !exclude?.has(p.person.id));
  const playersOf = (teamId: number) =>
    people
      .filter((p) => p.playerTeamIds.includes(teamId))
      .map((p) => p.person.id);
  const teams = choice.teams.filter((tm) => playersOf(tm.id).length);
  const q = search.trim().toLowerCase();
  const shown = q
    ? people.filter(
        (p) =>
          personName(p.person).toLowerCase().includes(q) ||
          p.teams.some((tm) => tm.toLowerCase().includes(q)),
      )
    : people;
  const toggle = (ids: number[], on: boolean) => {
    const next = new Set(picked);
    for (const id of ids) on ? next.add(id) : next.delete(id);
    onChange(next);
  };
  const count = picked.size;
  return (
    <>
      {teams.length ? (
        <Field
          label={t`Whole teams`}
          hint={t`Picks or removes all players of a team.`}
        >
          {() => (
            <div class="chips">
              {teams.map((tm) => {
                const ids = playersOf(tm.id);
                const on = ids.every((id) => picked.has(id));
                return (
                  <button
                    key={tm.id}
                    type="button"
                    class={`chip ${on ? "selected" : ""}`}
                    aria-pressed={on}
                    onClick={() => toggle(ids, !on)}
                  >
                    {tm.name}
                  </button>
                );
              })}
            </div>
          )}
        </Field>
      ) : null}
      <TextField label={t`Search people`} value={search} onInput={setSearch} />
      <div class="row-gap" style={{ justifyContent: "space-between" }}>
        <span class="small muted">
          {plural(count, { one: "# picked", other: "# picked" })}
        </span>
        {count ? (
          <button
            type="button"
            class="btn btn-ghost btn-sm"
            onClick={() => onChange(new Set())}
          >
            <Trans>Clear</Trans>
          </button>
        ) : null}
      </div>
      <ul class="list dues-pick">
        {shown.map((p) => (
          <li key={p.person.id}>
            <label class="list-row">
              <input
                type="checkbox"
                checked={picked.has(p.person.id)}
                onChange={(e) =>
                  toggle([p.person.id], (e.target as HTMLInputElement).checked)
                }
              />
              <span class="main">
                <span class="title">{personName(p.person)}</span>
                <span class="sub">{p.teams.join(", ")}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </>
  );
}

// A charge -------------------------------------------------------------------------------------------------------------

export function AdminItemPage({ id }: { id: string }) {
  const path = `${BASE}/items/${id}`;
  const { data, error, reload } = useQuery<ItemAdminView>(path);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  useDocumentTitle(data?.item.title ?? t`One-off charges`);
  return (
    <main class="page">
      <TopBar
        title={data?.item.title ?? t`One-off charges`}
        kicker={t`One-off charges`}
        back={ITEMS_PATH}
        actions={
          data ? (
            <button
              type="button"
              class="icon-btn"
              aria-label={t`Edit title and note`}
              onClick={() => setEditing(true)}
            >
              <Icon name="edit" size={22} />
            </button>
          ) : null
        }
      />
      <div class="content stack">
        {error ? <ErrorBox error={error} onRetry={reload} /> : null}
        {!data && !error ? <Spinner /> : null}
        {data ? <ItemView data={data} onAdd={() => setAdding(true)} /> : null}
      </div>
      {editing && data ? (
        <EditSheet item={data.item} onClose={() => setEditing(false)} />
      ) : null}
      {adding && data ? (
        <AddPeopleSheet view={data} onClose={() => setAdding(false)} />
      ) : null}
    </main>
  );
}

function ItemView({ data, onAdd }: { data: ItemAdminView; onAdd: () => void }) {
  const { route } = useLocation();
  const { item, rows } = data;
  const charges = rows.flatMap((r) => r.charges);
  const reported = charges.filter((c) => c.status === "reported");
  const reportedCount = reported.length;
  const settle = async (c: ChargeView, status: "open" | "paid" | "waived") => {
    await api.put(chargePath(c, true), { status });
    refresh();
  };
  // Reported, then late, then open, then settled: what needs an admin first
  const rank = (r: ItemAdminRow) =>
    Math.min(
      ...r.charges.map((c) =>
        c.status === "reported" ? 0 : c.late ? 1 : c.status === "open" ? 2 : 3,
      ),
    );
  const sorted = [...rows].sort((a, b) => rank(a) - rank(b));
  const deletable = !charges.some(
    (c) => c.status === "paid" || c.status === "reported",
  );
  const counts = item.counts;
  const collected = brl(counts.collectedCents);
  const expected = brl(counts.expectedCents);
  const eventTitle = item.event?.title ?? "";
  const eventDate = item.event
    ? fullDate(item.event.startsAt.slice(0, 10))
    : "";
  const due = fullDate(item.firstDueOn);
  return (
    <>
      <section class="card card-body stack-sm" aria-label={t`Charge`}>
        <div class="dues-amount">{brl(item.amountCents)}</div>
        <p class="small muted">
          {item.installments > 1
            ? t`per person, in installments:`
            : t`per person, due on ${due}`}
        </p>
        {item.installments > 1 ? (
          <Schedule
            plan={installmentsOf(
              item.amountCents,
              item.installments,
              item.firstDueOn,
            )}
          />
        ) : null}
        {item.note ? <p class="small">{item.note}</p> : null}
        {item.event ? (
          <a class="small" href={`/termine/${item.event.id}`}>
            {t`From the event: ${eventTitle}, ${eventDate}`}
          </a>
        ) : null}
        <p class="small">{t`${collected} of ${expected} received.`}</p>
      </section>
      <div class="stat-tiles" role="group" aria-label={t`Overview`}>
        <div class="stat-tile yellow">
          <div class="n">{counts.paid}</div>
          <div class="l">
            <Trans>paid</Trans>
          </div>
        </div>
        <div class="stat-tile">
          <div class="n">{counts.reported}</div>
          <div class="l">
            <Trans>to confirm</Trans>
          </div>
        </div>
        <div class="stat-tile">
          <div class="n">{counts.open}</div>
          <div class="l">
            <Trans>open</Trans>
          </div>
        </div>
        <div class="stat-tile dark">
          <div class="n">{counts.late}</div>
          <div class="l">
            <Trans>late</Trans>
          </div>
        </div>
      </div>
      {reportedCount > 1 ? (
        <Button
          block
          icon="check"
          onClick={async () => {
            for (const c of reported)
              await api.put(chargePath(c, true), { status: "paid" });
            toast(t`Confirmed.`);
            refresh();
          }}
        >
          {t`Confirm all ${reportedCount} reported payments`}
        </Button>
      ) : null}
      <ul class="list">
        {sorted.map((r) => (
          <PayerRow key={r.person.id} row={r} item={item} settle={settle} />
        ))}
      </ul>
      <Button block icon="plus" onClick={onAdd}>
        <Trans>Add people</Trans>
      </Button>
      {deletable ? (
        <Button
          block
          variant="danger"
          icon="trash"
          onClick={async () => {
            const ok = await confirmDialog({
              title: t`Delete this charge?`,
              message: t`It disappears for everyone charged. Nobody has paid yet.`,
              confirmLabel: t`Delete`,
              danger: true,
            });
            if (!ok) return;
            await api.del(`${BASE}/items/${item.id}`);
            refresh();
            route(ITEMS_PATH);
          }}
        >
          <Trans>Delete charge</Trans>
        </Button>
      ) : null}
      <ExportAllButton />
    </>
  );
}

function PayerRow({
  row,
  item,
  settle,
}: {
  row: ItemAdminRow;
  item: ItemSummary;
  settle: (c: ChargeView, status: "open" | "paid" | "waived") => Promise<void>;
}) {
  const name = personName(row.person);
  const hasOpen = row.charges.some((c) => c.status === "open");
  // Actions only where an admin acts next: reports to confirm and the next open installment. The rest stay one
  // line each, opened by a tap, so a squad paying in installments does not become a wall of buttons.
  const nextOpen = row.charges.find((c) => c.status === "open")?.id;
  const [shown, setShown] = useState<ReadonlySet<number>>(new Set());
  const toggle = (id: number) =>
    setShown((s) => {
      const next = new Set(s);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <li class="dues-row">
      <div class="list-row">
        <span class="main">
          <span class="title">{name}</span>
          <span class="sub">{row.teams.join(", ")}</span>
        </span>
        {hasOpen ? (
          <button
            type="button"
            class="icon-btn"
            aria-label={t`Remove ${name} from this charge`}
            onClick={async () => {
              const title = item.title;
              const ok = await confirmDialog({
                title: t`Remove ${name}?`,
                message: t`The open installments of ${title} are removed. What was paid, reported or waived stays.`,
                confirmLabel: t`Remove`,
                danger: true,
              });
              if (!ok) return;
              await api.del(
                `${BASE}/items/${item.id}/persons/${row.person.id}`,
              );
              refresh();
            }}
          >
            <Icon name="trash" size={18} />
          </button>
        ) : null}
      </div>
      {row.charges.map((c) => {
        const n = c.item?.installment ?? 1;
        const count = item.installments;
        const amount = brl(c.amountCents);
        const due = fullDate(c.dueOn);
        const label =
          count > 1
            ? t`${n}/${count} · ${amount} · due ${due}`
            : t`${amount} · due ${due}`;
        const active = c.status === "reported" || c.id === nextOpen;
        const open = active || shown.has(c.id);
        return (
          <div key={c.id} class="dues-installment">
            {active ? (
              <div class="row-gap" style={{ justifyContent: "space-between" }}>
                <span class="small">{label}</span>
                <ChargePill charge={c} />
              </div>
            ) : (
              <button
                type="button"
                class="dues-installment-line"
                aria-expanded={open}
                onClick={() => toggle(c.id)}
              >
                <span class="small">{label}</span>
                <span class="row-gap">
                  <ChargePill charge={c} />
                  <Icon name="chevron" size={16} />
                </span>
              </button>
            )}
            {open ? (
              <div class="btn-row">
                {c.status === "reported" ? (
                  <>
                    <Button
                      size="sm"
                      variant="primary"
                      icon="check"
                      onClick={() => settle(c, "paid")}
                    >
                      <Trans>Confirm</Trans>
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => settle(c, "open")}
                    >
                      <Trans>Not received</Trans>
                    </Button>
                  </>
                ) : c.status === "open" ? (
                  <>
                    <Button
                      size="sm"
                      icon="check"
                      onClick={() => settle(c, "paid")}
                    >
                      <Trans>Mark as paid</Trans>
                    </Button>
                    <Button
                      size="sm"
                      icon="bell"
                      onClick={async () => {
                        await api.post(`${chargePath(c, true)}/remind`);
                        toast(t`Reminder sent.`);
                      }}
                    >
                      <Trans>Remind now</Trans>
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => settle(c, "waived")}
                    >
                      <Trans>Waive</Trans>
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => settle(c, "open")}
                  >
                    <Trans>Reopen</Trans>
                  </Button>
                )}
              </div>
            ) : null}
          </div>
        );
      })}
    </li>
  );
}

function EditSheet({
  item,
  onClose,
}: {
  item: ItemSummary;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(item.title);
  const [note, setNote] = useState(item.note ?? "");
  return (
    <Sheet open title={t`Edit title and note`} onClose={onClose}>
      <div class="stack-sm">
        <TextField
          label={t`What is it for`}
          value={title}
          onInput={setTitle}
          maxLength={80}
        />
        <Field label={t`Note for the payers (optional)`}>
          {(id) => (
            <textarea
              id={id}
              class="textarea"
              rows={2}
              maxLength={500}
              value={note}
              onInput={(e) => setNote(e.currentTarget.value)}
            />
          )}
        </Field>
        <p class="small muted">
          <Trans>Amount, installments and due dates stay as they are.</Trans>
        </p>
        <Button
          variant="primary"
          block
          disabled={!title.trim()}
          onClick={async () => {
            await api.put(`${BASE}/items/${item.id}`, {
              title: title.trim(),
              note: note.trim() || null,
            });
            toast(t`Saved.`);
            refresh();
            onClose();
          }}
        >
          <Trans>Save</Trans>
        </Button>
      </div>
    </Sheet>
  );
}

function AddPeopleSheet({
  view,
  onClose,
}: {
  view: ItemAdminView;
  onClose: () => void;
}) {
  const choice = useQuery<PayerChoice>(`${BASE}/payers`);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const already = new Set(view.rows.map((r) => r.person.id));
  const persons = picked.size;
  const people = plural(persons, { one: "# person", other: "# people" });
  return (
    <Sheet open title={t`Add people`} onClose={onClose}>
      <div class="stack-sm">
        {choice.error ? (
          <ErrorBox error={choice.error} onRetry={choice.reload} />
        ) : null}
        {!choice.data && !choice.error ? <Spinner /> : null}
        {choice.data ? (
          <PeoplePicker
            choice={choice.data}
            picked={picked}
            onChange={setPicked}
            exclude={already}
          />
        ) : null}
        <p class="small muted">
          <Trans>
            They get every installment with the same due dates, and are told.
          </Trans>
        </p>
        <Button
          variant="primary"
          block
          disabled={!picked.size}
          onClick={async () => {
            const res = await api.post<{ charged: number }>(
              `${BASE}/items/${view.item.id}/persons`,
              { personIds: [...picked] },
            );
            const charged = res.charged;
            toast(
              plural(charged, {
                one: "# person charged.",
                other: "# people charged.",
              }),
            );
            refresh();
            onClose();
          }}
        >
          {picked.size ? t`Charge ${people}` : t`Charge`}
        </Button>
      </div>
    </Sheet>
  );
}
