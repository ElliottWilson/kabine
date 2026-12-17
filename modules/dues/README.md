# Membership fees

Monthly, quarterly or yearly fees paid by Pix, for clubs in Brazil, and one-off charges (kit, a game, transport) for anyone in the club, in up to 12 monthly installments. The app makes a Pix code (QR and "copia e cola") per charge from the club's Pix key, without a bank connection: it does not see payments. The person reports "I have paid", an admin confirms or answers "not received".

- **Stores:** each member's plan (`dues_members`: monthly, quarterly, yearly or exempt, an own amount if set) and their charges (`dues_charges`: period, amount, due date, reference, status, when reported, when and by which admin settled). One-off charges (`dues_items`: title, note, total amount, number of installments, first due date, the event it was made from, the admin who made it) and per person one row per installment (`dues_item_charges`, the same fields as a fee charge). The club's Pix key, recipient name, city, prices and first month in `app_meta` (key `dues`).
- **Who sees it:** the person charged (parents in charge for their children) and the admins. Coaches and teammates see nothing.
- **Deleted:** plan and unpaid charges and installments when the person leaves the club; paid and waived ones with the person. A one-off charge with everything in it when an admin deletes it, which is possible while nothing in it is paid or reported. In the export.

## How it works

- **Plans and prices:** Monthly, Quarterly (quarters January to March, …), Yearly (calendar year). Admins set the prices and a first month; a member chooses their plan (not exempt, an admin sets that and own amounts). A change applies from the next charge.
- **Due date:** the last Monday of the month on or before its last day (`shared/periods.ts`): a month in that month, a quarter in its first month, a year in January.
- **Charges:** an admin creates the charges due in a month (Administration → Membership fees); each member with a plan gets the one their plan has due that month, never twice, and nothing for a month an earlier charge covers (e.g. after switching from yearly to monthly). Members are notified (topic `dues`).
- **Pix code:** `shared/pix.ts`, the static BR Code of the Banco Central (EMV, CRC16) with key, name, city, amount and the charge's reference as txid, so the club finds the payment in its statement. Tested against the Banco Central's example.
- **Statuses:** open (late after the due date), reported ("I have paid": waiting for an admin), paid, waived. "Not received" puts a report back to open and tells the member; reports waiting more than 7 days are listed at the top of the admin page.
- **Daily (cron, from 9:00 local, once a day, `worker/reminders.ts`):** the charges due this month are created from the first month on (so an admin does not have to; the button stays for catching up), and open charges are reminded 3 days before the due date, on it, and then weekly until paid (`dues_charges.last_reminded_on`). "I have paid" pauses them; "Not received" starts them again. Push, and e-mail for whoever has no push or chose "Also by e-mail" (the topic `dues` is marked `mail`).
- **Joining mid-period:** a quarterly or yearly plan without a charge covering the month is charged monthly (the plan's share of an own amount, else the club's monthly price) until its next period starts.
- **Start page:** a card for a fee due within 3 days or late, and one for members without a plan yet.
- **From a registration form:** a form can ask for the plan (question type *Membership fee plan*, [forms](../forms/README.md)); the answer sets it here, and the start page does not ask again. Whoever suggests another amount there has no plan and is charged nothing until an admin decides: the suggestions are listed at the top of *Administration → Membership fees*. Setting a plan (with an own amount, if agreed) settles one; saving *No plan* turns it down, and the app asks the person to choose again.
- **E-mails** (new charge, reminders) carry the amount, due date, reference and the Pix "copia e cola", through the `mail` option of `notifyPersons`, so a member can pay straight from the mail: an HTML version shows the amount in the club's color and the QR code inside the message (a PNG from `worker/qr-png.ts`, `cid:pix-qr`); mail apps without HTML get the text and the QR as an attachment.
- **WhatsApp** (module `whatsapp`, for people who confirmed a number and kept "Payments" on): the template `mensalidade` with the QR code as its picture, from a public link with a secret token per charge (`GET /api/dues/qr/<reference>/<token>.png`, HMAC of the reference with `APP_SECRET`), which answers 404 once the charge is paid or waived. Alert `fee_due` in `worker/module-api.ts`. One-off charges have a template of their own, see below.

## One-off charges

For things that are not the membership fee: kit, a game, a bus to an away game. Only admins create, confirm and export them (Administration → One-off charges, `/verwaltung/cobrancas`).

- **Who pays:** anyone active in a team or group, not only members with a plan (coaches and parents too). The form picks people by team or one by one. From an event (a game or a special event, not a training) the button *Charge the people taking part* on the event page fills in who said yes (or, where no answer counts as yes, who did not say no).
- **Installments:** 1 to 12, monthly from the first due date (31 January, then 28 February, `shared/installments.ts`); the remainder of the division goes on the first one, and each installment is at least R$ 1. Every installment is a charge of its own with its own Pix code, reference (`<abbr>X<item>P<person>N<installment>`, never equal to a fee's) and status.
- **Afterwards:** an admin can change the title and note, add people (they get the same installments), remove a person (only their open installments go), and delete the whole charge while nothing in it is paid or reported. The amount and installments stay as they are, since people may already have paid.
- **Notifications and reminders:** the same as for fees (topic `dues`): a push and e-mail with the Pix code when charged, then 3 days before each due date, on it, and weekly after it until paid. On WhatsApp the template `cobranca_avulsa` (alert `charge_due`): what it is for with the installment ("Kit 2027, parcela 1 de 3"), amount, due date and reference, and the installment's QR code as the picture, from the same link as a fee's. The start page shows installments due within 3 days or late; *Profile → Payments* (`/profil/mensalidades`) lists them with the fees, and people without a plan see only their charges there.
- **Event page:** the person charged (and parents) see their own charges from that event; admins see each charge with how many have paid.
- **Export:** *Download everything as CSV* on both admin pages downloads one CSV with every fee and every installment (name, kind, what, installment, amount, due date, reference, status, reported, settled, by whom), for the treasurer's spreadsheet.

## Code

| File | What |
| --- | --- |
| `module.ts` | manifest, notification topic `dues`, privacy |
| `shared/pix.ts`, `shared/periods.ts` | Pix BR Code, periods and due dates |
| `shared/installments.ts` | installments of a one-off charge and their due dates |
| `worker/domain.ts`, `worker/routes.ts`, `worker/index.ts` | settings, charges, API, the event page section, cleanup when someone leaves |
| `worker/items.ts` | one-off charges: create, change, people, delete, the CSV of everything |
| `worker/reminders.ts` | the daily run: charges of the month, reminders until paid; the fee e-mail with Pix code and QR |
| `worker/qr-png.ts` | a QR code as a PNG (e-mail attachment) |
| `app/home.tsx` | start page cards, the event page section |
| `app/mine.tsx` | Profile → Payments (`/profil/mensalidades`) |
| `app/admin.tsx` | Administration → Membership fees (`/verwaltung/mensalidades`) |
| `app/items.tsx` | Administration → One-off charges (`/verwaltung/cobrancas`, `/nova`, `/:id`) |
| `test/dues.test.ts` | Pix code, due dates, charges, payments, permissions, migration |
| `test/items.test.ts` | one-off charges: installments, payers, events, reminders, export, leaving, migration |
