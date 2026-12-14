// Start page (app hook homeCards): a fee or payment due within 3 days or late, and a plan still to choose. Nothing
// otherwise. Also the event page section (app hook eventSection) with the charges made from the event.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { fullDate } from "../../../src/format";
import { Icon } from "../../../src/icons";
import { useMe } from "../../../src/session";
import { useQuery } from "../../../src/store";
import type { EventDetail } from "../../../shared/types";
import type { DuesWaiting, EventChargesSection } from "../types";
import { brl, ChargePill, chargeTitle } from "./common";

const HREF = "/profil/mensalidades";

export function DuesCards() {
  const me = useMe();
  const { data } = useQuery<DuesWaiting>("/dues/mine/waiting");
  if (!data) return null;
  return (
    <>
      {data.due.map((c) => {
        const forOther = c.person.id !== me.person.id;
        const name = c.person.firstName;
        const amount = brl(c.amountCents);
        const due = fullDate(c.dueOn);
        const kicker = c.kind === "item" ? (forOther ? t`Payment · ${name}` : t`Payment`) : forOther ? t`Membership fee · ${name}` : t`Membership fee`;
        return (
          <a key={`${c.kind}-${c.id}`} class="card card-body stack-sm dues-card" href={HREF}>
            <div class="kicker">{kicker}</div>
            <strong>{chargeTitle(c)}</strong>
            <span class={`small ${c.late ? "warn-text" : ""}`}>{c.late ? t`${amount}, late since ${due}` : t`${amount}, due on ${due}`}</span>
            <span class="btn btn-primary btn-sm dues-card-button">
              <Icon name="check" size={16} />
              <Trans>Pay by Pix</Trans>
            </span>
          </a>
        );
      })}
      {data.noPlan.map((p) => {
        const forOther = p.id !== me.person.id;
        const name = p.firstName;
        return (
          <a key={`plan-${p.id}`} class="card card-body stack-sm dues-card" href={HREF}>
            <div class="kicker">{forOther ? t`Membership fee · ${name}` : t`Membership fee`}</div>
            <strong>
              <Trans>Choose how you contribute</Trans>
            </strong>
            <span class="small">
              <Trans>Monthly, quarterly or yearly. The club lives on its members' contributions.</Trans>
            </span>
            <span class="btn btn-primary btn-sm dues-card-button">
              <Trans>Choose</Trans>
            </span>
          </a>
        );
      })}
    </>
  );
}

/**
 * Event page (games and other events): whoever was charged from this event sees what they owe for it; admins see the
 * charges made from it and can charge the people taking part.
 */
export function EventChargesView({ event, data }: { event: EventDetail; data: unknown; reload: () => void }) {
  const me = useMe();
  const section = data as EventChargesSection | null;
  if (!section || (!section.canCreate && !section.mine.length && !section.items.length)) return null;
  return (
    <section class="card card-body stack-sm" aria-label={t`Payments`}>
      <h2 class="section-title" style={{ margin: 0 }}>
        <Icon name="chart" size={18} /> <Trans>Payments</Trans>
      </h2>
      {section.mine.length ? (
        <ul class="list">
          {section.mine.map((c) => {
            const amount = brl(c.amountCents);
            const due = fullDate(c.dueOn);
            return (
              <li key={c.id}>
                <a class="list-row" href={HREF}>
                  <span class="main">
                    <span class="title">{c.person.id === me.person.id ? chargeTitle(c) : `${chargeTitle(c)} · ${c.person.firstName}`}</span>
                    <span class="sub">{t`${amount}, due on ${due}`}</span>
                  </span>
                  <ChargePill charge={c} />
                </a>
              </li>
            );
          })}
        </ul>
      ) : null}
      {section.items.length ? (
        <ul class="list">
          {section.items.map((i) => {
            const paid = i.paid;
            const total = i.total;
            return (
              <li key={i.id}>
                <a class="list-row" href={`/verwaltung/cobrancas/${i.id}`}>
                  <span class="main">
                    <span class="title">{i.title}</span>
                    <span class="sub">{t`${paid} of ${total} installments paid or waived`}</span>
                  </span>
                  <Icon name="chevron" size={18} />
                </a>
              </li>
            );
          })}
        </ul>
      ) : null}
      {section.canCreate ? (
        <a class="btn btn-secondary btn-sm" href={`/verwaltung/cobrancas/nova?evento=${event.id}`}>
          <Icon name="plus" size={16} />
          <Trans>Charge the people taking part</Trans>
        </a>
      ) : null}
    </section>
  );
}
