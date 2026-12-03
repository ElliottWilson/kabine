// App part of the WhatsApp module: the person's number under Profile, the club's settings under Administration.
import { t } from "@lingui/core/macro";
import { defineAppModule } from "../../../src/module-api";
import { lazyPage } from "../../../src/update";
import manifest from "../module";
import { useWhatsappChannel, WhatsappSetup } from "./profile";
import "./whatsapp.css";

export default defineAppModule({
  manifest,
  routes: [
    { path: "/profil/whatsapp", page: lazyPage(() => import("./profile").then((m) => m.WhatsappProfilePage)) },
    { path: "/verwaltung/whatsapp", page: lazyPage(() => import("./admin").then((m) => m.WhatsappAdminPage)) },
  ],
  adminMenu: () => [{ href: "/verwaltung/whatsapp", icon: "phone", title: t`WhatsApp`, sub: t`The club's number at Meta and the message templates` }],
  // "How the club reaches you" (src/pages/reach.tsx), shown after the registration form when joining
  // Profile → Notifications lists it with push and e-mail, instead of an own profile entry
  channel: { name: () => "WhatsApp", icon: "phone", useChannel: useWhatsappChannel, setup: WhatsappSetup },
});
