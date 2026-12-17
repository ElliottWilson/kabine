# WhatsApp alerts

Alerts on WhatsApp for people who add and confirm their number: reminders to respond before a deadline, cancellations and changes of date, time or venue, missing documents of the registration form before a match, and payments with their Pix QR code: membership fees and one-off charges such as kit, a game or transport (module `dues`). Each person chooses which. Sent from the club's own WhatsApp Business number through Meta's Cloud API; Meta charges per message.

- **Stores:** the number of people who add one (`whatsapp_numbers`, E.164), when they agreed, whether it is confirmed, which alerts they want, and a hashed confirmation code for 10 minutes. The club's access token is stored encrypted with a key derived from `APP_SECRET` (`app_meta`, key `whatsapp`).
- **Who sees it:** the number nobody in the app, not even admins. Coaches of the person's teams and admins see whether the person gets alerts on WhatsApp (yes or no), on the team page and in the registration form's answers (worker hook `reaches`). Meta receives the number and the text of each alert to deliver it, and for payments fetches the picture of the Pix QR code.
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
| Membership fee | `mensalidade` | first name, amount, due date, reference; header: a picture (the fee's Pix QR code) |
| One-off charge | `cobranca_avulsa` | first name, what (title, and the installment if there are several), amount, due date, reference; header: a picture (the installment's Pix QR code) |
| Confirmation code | `codigo_verificacao` | the code (Authentication template with a copy-code button) |

3. *Administration → WhatsApp*: phone number ID, token, template language (e.g. `pt_BR`), template names; *Send test message* sends the confirmation code template with the sample code 000000 to the admin's own confirmed number (Meta's `hello_world` only goes out from Meta's own test numbers, error 131058).

The fee and charge templates have an image header: the app sends a link to the charge's QR code as a PNG (`/api/dues/qr/<reference>/<token>.png`, module `dues`), which Meta fetches when sending. The link opens without signing in, carries a secret token per charge and stops working once the charge is paid or waived. Most bank apps in Brazil read a QR code from a saved picture; the button opens the payments page in the app, where the code can be copied. Both go to people who kept "Payments" on among their WhatsApp alerts, for a new charge and for each reminder.

Text submitted for Carioca (pt_BR, Utility; Meta refuses a blank at the very start or end), membership fee:

> Olá, {{1}}! Lembrete da sua mensalidade do Carioca Rugby: {{2}}, com vencimento em {{3}} (referência {{4}}). Para pagar por Pix, leia o QR code da imagem no app do seu banco ou abra o app do clube para copiar o código.

One-off charge (header: Image; one message for a new charge and for each reminder, so the text says neither):

> Olá, {{1}}! Cobrança do Carioca Rugby: {{2}}, no valor de {{3}}, com vencimento em {{4}} (referência {{5}}). Para pagar por Pix, leia o QR code da imagem no app do seu banco ou abra o app do clube para copiar o código.

Sample values for Meta's review: `Ana`, `Uniforme 2027, parcela 1 de 3`, `R$ 100,00`, `qua 10/02`, `CRX12P34N1`; a sample picture is any QR code PNG.

Both with the button "Pagar no app", URL: the app's address followed by `{{1}}` (example `profil/mensalidades`). Until Meta approves a template, its messages fail, are logged and stop nothing else; push and e-mail still go out.

## How alerts reach WhatsApp

The core passes a structured alert with the message (`notifyPersons(…, { alert })`, `ChannelAlert` in `worker/module-api.ts`) to the worker hook `notify` of every switched-on module, after push and e-mail and after the person's notification settings. This module builds the blanks in the templates' language and sends one template per confirmed number that wants that kind of alert. A failing message is logged and stops nothing else.

With the club setting *Everyone can be reached* (Administration → Club), WhatsApp counts as a person's way to be reached when reminders, changes and (with the membership fees) payments are on. While it is their only one, these cannot be switched off; removing the number always works, and the app then asks for another way.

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
