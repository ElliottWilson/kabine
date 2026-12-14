// App part of the membership fees module. Hooks: src/module-api.ts, guide: docs/dev/modules.md.
import { t } from "@lingui/core/macro";
import { defineAppModule } from "../../../src/module-api";
import { lazyPage } from "../../../src/update";
import manifest from "../module";
import { DuesCards, EventChargesView } from "./home";
import "./dues.css";

const items = () => import("./items");

export default defineAppModule({
  manifest,
  routes: [
    { path: "/profil/mensalidades", page: lazyPage(() => import("./mine").then((m) => m.MyDuesPage)) },
    { path: "/verwaltung/mensalidades", page: lazyPage(() => import("./admin").then((m) => m.AdminDuesPage)) },
    { path: "/verwaltung/cobrancas", page: lazyPage(() => items().then((m) => m.AdminItemsPage)) },
    // Before ":id", which would match "nova" too (the router takes the first match)
    { path: "/verwaltung/cobrancas/nova", page: lazyPage(() => items().then((m) => m.NewItemPage)) },
    { path: "/verwaltung/cobrancas/:id", page: lazyPage(() => items().then((m) => m.AdminItemPage)) },
  ],
  // Players see their fees, parents their children's; anyone charged once also gets the link in the push and e-mail
  profileMenu: (me) =>
    me.memberships.some((m) => m.role === "player") || me.children.length
      ? [{ href: "/profil/mensalidades", icon: "chart", title: t`Payments`, sub: t`Membership fees and other charges, with the Pix code to pay` }]
      : [],
  // A fee or payment due soon or late, or a plan to choose, on top of the start page
  homeCards: DuesCards,
  // Games and other events: what was charged from it
  eventSection: EventChargesView,
  adminMenu: () => [
    { href: "/verwaltung/mensalidades", icon: "chart", title: t`Membership fees`, sub: t`Pix, prices, charges and payments` },
    { href: "/verwaltung/cobrancas", icon: "chart", title: t`One-off charges`, sub: t`Kit, games, transport: charge by Pix, in installments if needed` },
  ],
  auditTexts: () => ({
    "dues.charges": (e, { who }) => {
      const count = Number(e.detail?.count ?? 0);
      return t`${who} created ${count} membership fee charges`;
    },
    "dues.settle": (e, { who, person }) => {
      const to = String(e.detail?.to ?? "");
      return to === "paid" ? t`${who} confirmed a fee of ${person} as paid` : to === "waived" ? t`${who} waived a fee of ${person}` : t`${who} reopened a fee of ${person}`;
    },
    "dues.export": (_e, { who }) => t`${who} downloaded the membership fees of a month`,
    "dues.remind": (_e, { who, person }) => t`${who} sent ${person} a reminder of a fee`,
    "dues.item": (e, { who }) => {
      const title = String(e.detail?.title ?? "");
      const count = Number(e.detail?.count ?? 0);
      return t`${who} charged ${count} people for “${title}”`;
    },
    "dues.item_persons": (e, { who }) => {
      const title = String(e.detail?.title ?? "");
      const count = Number(e.detail?.count ?? 0);
      return t`${who} added ${count} people to the charge “${title}”`;
    },
    "dues.item_remove": (e, { who, person }) => {
      const title = String(e.detail?.title ?? "");
      return t`${who} removed ${person} from the charge “${title}”`;
    },
    "dues.item_delete": (e, { who }) => {
      const title = String(e.detail?.title ?? "");
      return t`${who} deleted the charge “${title}”`;
    },
    "dues.item_settle": (e, { who, person }) => {
      const to = String(e.detail?.to ?? "");
      return to === "paid"
        ? t`${who} confirmed a payment of ${person}`
        : to === "waived"
          ? t`${who} waived a payment of ${person}`
          : t`${who} reopened a payment of ${person}`;
    },
    "dues.item_remind": (_e, { who, person }) => t`${who} sent ${person} a reminder of a payment`,
    "dues.export_all": (_e, { who }) => t`${who} downloaded every fee and payment`,
  }),
});
