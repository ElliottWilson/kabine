// Shared pieces of the membership fees pages: amounts, period names, status, the Pix box.
import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { renderSVG } from "uqr";
import { intlTag } from "../../../shared/dates";
import { monthLabel } from "../../../src/format";
import { currentLocale } from "../../../src/i18n";
import { Icon } from "../../../src/icons";
import { Button, copyText } from "../../../src/ui";
import type { ChargeView, Plan } from "../types";

/** "R$ 100,00" in the app's language */
export function brl(cents: number): string {
  return new Intl.NumberFormat(intlTag(currentLocale()), { style: "currency", currency: "BRL" }).format(cents / 100);
}

/** "100", "100,50" or "1.000" typed in reais → centavos; null when it is not an amount */
export function parseBrl(text: string): number | null {
  const s = text.trim().replace(/[R$\s]/g, "");
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+([.,]\d{1,2})?$/.test(s)) return null;
  const normalized = s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : /\.\d{3}$/.test(s) ? s.replace(/\./g, "") : s;
  const cents = Math.round(Number(normalized) * 100);
  return cents > 0 ? cents : null;
}

export const planLabels = (): Record<Plan, string> => ({
  monthly: t`Monthly fee`,
  quarterly: t`Quarterly fee`,
  yearly: t`Yearly fee`,
  exempt: t`Exempt`,
});

/** "janeiro 2027", "1st quarter 2027", "2027" */
export function periodLabel(period: string): string {
  const q = /^(\d{4})-Q([1-4])$/.exec(period);
  if (q) {
    const n = q[2]!;
    const year = q[1]!;
    return t`Quarter ${n} ${year}`;
  }
  if (/^\d{4}$/.test(period)) return period;
  return monthLabel(`${period}-01T00:00`);
}

/** "Monthly fee · janeiro 2027", "Kit", "Tour · installment 2 of 3" */
export function chargeTitle(c: Pick<ChargeView, "plan" | "period" | "item">): string {
  if (c.item) {
    const title = c.item.title;
    const n = c.item.installment;
    const count = c.item.installments;
    return count > 1 ? t`${title} · installment ${n} of ${count}` : title;
  }
  return c.plan && c.period ? `${planLabels()[c.plan]} · ${periodLabel(c.period)}` : "";
}

/** The API path of a charge: fees and one-off charges have ids of their own. */
export function chargePath(c: Pick<ChargeView, "kind" | "id">, admin = false): string {
  return `/dues/${admin ? "admin/" : ""}${c.kind === "item" ? "item-charges" : "charges"}/${c.id}`;
}

export function ChargePill({ charge }: { charge: ChargeView }) {
  if (charge.status === "paid")
    return (
      <span class="pill pill-yes">
        <Trans>Paid</Trans>
      </span>
    );
  if (charge.status === "waived")
    return (
      <span class="pill pill-muted">
        <Trans>Waived</Trans>
      </span>
    );
  if (charge.status === "reported")
    return (
      <span class="pill pill-open">
        <Trans>Awaiting confirmation</Trans>
      </span>
    );
  return charge.late ? (
    <span class="pill pill-late">
      <Trans>Late</Trans>
    </span>
  ) : (
    <span class="pill pill-muted">
      <Trans context="fee status">Open</Trans>
    </span>
  );
}

/** Every fee and one-off charge ever made, with names and status, for the treasurer's records. */
export function ExportAllButton() {
  return (
    <a class="btn btn-secondary" href="/api/dues/admin/export" download>
      <Icon name="download" size={18} />
      <Trans>Download everything as CSV</Trans>
    </a>
  );
}

/** The Pix code as a QR (for paying from another device) and as "copia e cola" (on the phone itself). */
export function PixBox({ pix }: { pix: string }) {
  return (
    <div class="stack-sm">
      <div class="qr" role="img" aria-label={t`Pix QR code`} dangerouslySetInnerHTML={{ __html: renderSVG(pix, { border: 1 }) }} />
      <div class="url-box dues-pix">{pix}</div>
      <Button icon="copy" block onClick={() => copyText(pix, t`Pix code copied. Paste it in your bank app under Pix copia e cola.`)}>
        <Trans>Copy Pix code</Trans>
      </Button>
    </div>
  );
}
