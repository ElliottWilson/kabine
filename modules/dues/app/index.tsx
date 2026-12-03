// App part of the membership fees module. Hooks: src/module-api.ts, guide: docs/dev/modules.md.
import { t } from "@lingui/core/macro";
import { defineAppModule } from "../../../src/module-api";
import { lazyPage } from "../../../src/update";
import manifest from "../module";
import { DuesCards } from "./home";
import "./dues.css";

export default defineAppModule({
  manifest,
  routes: [
    { path: "/profil/mensalidades", page: lazyPage(() => import("./mine").then((m) => m.MyDuesPage)) },
    { path: "/verwaltung/mensalidades", page: lazyPage(() => import("./admin").then((m) => m.AdminDuesPage)) },
  ],
  // Players see their fees; others have nothing there (the page says so)
  profileMenu: (me) => (me.memberships.some((m) => m.role === "player") || me.children.length ? [{ href: "/profil/mensalidades", icon: "chart", title: t`Membership fees`, sub: t`Your fees and the Pix code to pay` }] : []),
  // A fee due soon or late, or a plan to choose, on top of the start page
  homeCards: DuesCards,
  adminMenu: () => [{ href: "/verwaltung/mensalidades", icon: "chart", title: t`Membership fees`, sub: t`Pix, prices, charges and payments` }],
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
  }),
});
