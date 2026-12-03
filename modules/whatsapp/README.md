# WhatsApp alerts

Alerts on WhatsApp for people who add and confirm their number: reminders to respond before a deadline, cancellations and changes of date, time or venue, and missing documents of the registration form before a match. Each person chooses which. Sent from the club's own WhatsApp Business number through Meta's Cloud API; Meta charges per message.

- **Stores:** the number of people who add one (`whatsapp_numbers`, E.164), when they agreed, whether it is confirmed, which alerts they want, and a hashed confirmation code for 10 minutes. The club's access token is stored encrypted with a key derived from `APP_SECRET` (`app_meta`, key `whatsapp`).
- **Who sees it:** the number nobody in the app, not even admins. Coaches of the person's teams and admins see whether the person gets alerts on WhatsApp (yes or no), on the team page and in the registration form's answers (worker hook `reaches`). Meta receives the number and the text of each alert to deliver it.
- **Deleted:** when the person removes the number, when the access is deleted, when the person leaves the club. Not in the export.

## Setting it up

1. A phone number that is not on WhatsApp, a Meta business portfolio, a WhatsApp Business account with that number, a payment method, and a system user's permanent token with the WhatsApp permissions.
2. Templates in WhatsApp Manager, category Utility (the code: Authentication), each with a "Visit website" button whose URL is the app's address followed by `{{1}}` (the path in the app):

| Setting | Default name | Body blanks |
| --- | --- | --- |
| Reminder to respond | `lembrete_resposta` | first name, event, date and time, deadline |
| Cancelled | `evento_cancelado` | event, date and time, reason |
| Changed | `evento_alterado` | event, new date and time, venue |
| Missing documents | `documentos_pendentes` | first name, match, date and time, what is missing |
| Confirmation code | `codigo_verificacao` | the code (Authentication template with a copy-code button) |

3. *Administration → WhatsApp*: phone number ID, token, template language (e.g. `pt_BR`), template names; *Send test message* sends Meta's `hello_world` to the admin's own confirmed number.

## How alerts reach WhatsApp

The core passes a structured alert with the message (`notifyPersons(…, { alert })`, `ChannelAlert` in `worker/module-api.ts`) to the worker hook `notify` of every switched-on module, after push and e-mail and after the person's notification settings. This module builds the blanks in the templates' language and sends one template per confirmed number that wants that kind of alert. A failing message is logged and stops nothing else.

## Code

| File | What |
| --- | --- |
| `module.ts` | manifest, privacy |
| `types.ts` | kinds of alerts, API shapes |
| `worker/graph.ts` | Cloud API client, number format |
| `worker/settings.ts` | settings (token sealed), sending, test transport |
| `worker/routes.ts` | `/api/whatsapp/admin`, `/api/whatsapp/me` (number, code, kinds) |
| `worker/index.ts` | the `notify` channel, cleanup when someone leaves |
| `app/profile.tsx`, `app/admin.tsx` | Profile → WhatsApp, Administration → WhatsApp |
| `test/whatsapp.test.ts` | settings, confirming, alerts, switches, migration |
