// App part of the registration forms module: pages, the card at the top of the start page, the dot on the Events tab,
// entries under Profile and Administration, the event page section "Not cleared to play" and protocol sentences.
import { t } from "@lingui/core/macro";
import { defineAppModule } from "../../../src/module-api";
import { lazyPage } from "../../../src/update";
import manifest from "../module";
import { EventsTabDot, FirstStepsRows, FormCards, JoinRedirect, NotClearedEventSection } from "./home";
import "./forms.css";

const admin = () => import("./admin");

export default defineAppModule({
  manifest,
  routes: [
    { path: "/formulare", page: lazyPage(() => import("./home").then((m) => m.MyFormsPage)) },
    { path: "/formulare/:id/:personId", page: lazyPage(() => import("./fill").then((m) => m.FormPage)) },
    { path: "/verwaltung/formulare", page: lazyPage(() => admin().then((m) => m.AdminFormsPage)) },
    { path: "/verwaltung/formulare/:id", page: lazyPage(() => admin().then((m) => m.AdminFormPage)) },
  ],
  adminMenu: () => [{ href: "/verwaltung/formulare", icon: "edit", title: t`Registration forms`, sub: t`Build forms, see answers and who is cleared to play` }],
  profileMenu: () => [{ href: "/formulare", icon: "edit", title: t`My forms`, sub: t`Registration details and documents` }],
  homeCards: FormCards,
  redirect: JoinRedirect,
  firstSteps: FirstStepsRows,
  eventsTabDot: EventsTabDot,
  eventSection: NotClearedEventSection,
  auditTexts: () => ({
    "forms.create": (_e, { who }) => t`${who} created a registration form`,
    "forms.update": (_e, { who }) => t`${who} changed a registration form`,
    "forms.delete": (e, { who }) => {
      const title = String(e.detail?.title ?? "");
      return t`${who} deleted the registration form “${title}” with its answers`;
    },
    "forms.export": (_e, { who }) => t`${who} downloaded the answers of a registration form`,
    "forms.view": (_e, { who, person }) => t`${who} opened the form answers of ${person}`,
    "forms.file": (_e, { who, person }) => t`${who} opened a document of ${person}`,
    "forms.edit": (_e, { who, person }) => t`${who} changed the form answers of ${person}`,
  }),
});
