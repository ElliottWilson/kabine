// Start page (app hook homeCards): a fee due within 3 days or late, and a plan still to choose. Nothing otherwise.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { fullDate } from "../../../src/format";
import { Icon } from "../../../src/icons";
import { useMe } from "../../../src/session";
import { useQuery } from "../../../src/store";
import type { DuesWaiting } from "../types";
import { brl, chargeTitle } from "./common";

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
        return (
          <a key={c.id} class="card card-body stack-sm dues-card" href={HREF}>
            <div class="kicker">{forOther ? t`Membership fee · ${name}` : t`Membership fee`}</div>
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
