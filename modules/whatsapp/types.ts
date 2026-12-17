// Types of the WhatsApp module, shared by worker and app.
import type { NotificationTopic } from "../../shared/types";

/** Names of the club's templates at Meta, per alert. */
export interface TemplateNames {
  reminder: string;
  cancelled: string;
  changed: string;
  documents: string;
  /** Membership fee with the Pix QR code as its picture header (module dues) */
  fee: string;
  /** Installment of a one-off charge (kit, a game, transport), also with the QR code as its picture (module dues) */
  charge: string;
  /** Authentication template for the code that confirms a number */
  code: string;
}

/** Alerts a person can choose to get on WhatsApp. */
export const KINDS = ["reminders", "changes", "documents", "fees"] as const;
export type Kind = (typeof KINDS)[number];

/** The notification topic each kind of alert belongs to (worker/module-api.ts, ChannelAlert). */
export const KIND_TOPIC: Record<Kind, NotificationTopic> = { reminders: "reminders", changes: "events", documents: "forms", fees: "dues" };

/** With these kinds on, does WhatsApp bring everything it can of these topics? */
export const carriesAll = (kinds: readonly Kind[], topics: readonly NotificationTopic[]) => KINDS.every((k) => kinds.includes(k) || !topics.includes(KIND_TOPIC[k]));

/** The person's own number (Profile → WhatsApp). */
export interface WhatsappMe {
  /** The club has set WhatsApp up */
  available: boolean;
  phone: string | null;
  confirmed: boolean;
  /** A code went to the number and can still be entered (10 minutes, also after the app was closed in between) */
  codeSent: boolean;
  kinds: Kind[];
}

/** Administration → WhatsApp; the token itself never leaves the server. */
export interface WhatsappAdmin {
  phoneNumberId: string;
  hasToken: boolean;
  language: string;
  templates: TemplateNames;
  confirmedNumbers: number;
}
