// Types of the WhatsApp module, shared by worker and app.
/** Names of the club's templates at Meta, per alert. */
export interface TemplateNames {
  reminder: string;
  cancelled: string;
  changed: string;
  documents: string;
  /** Authentication template for the code that confirms a number */
  code: string;
}

/** Alerts a person can choose to get on WhatsApp. */
export const KINDS = ["reminders", "changes", "documents"] as const;
export type Kind = (typeof KINDS)[number];

/** The person's own number (Profile → WhatsApp). */
export interface WhatsappMe {
  /** The club has set WhatsApp up */
  available: boolean;
  phone: string | null;
  confirmed: boolean;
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
