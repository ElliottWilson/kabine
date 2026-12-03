# Membership fees

Monthly, quarterly or yearly fees paid by Pix, for clubs in Brazil. The app makes a Pix code (QR and "copia e cola") per charge from the club's Pix key, without a bank connection: it does not see payments. The member reports "I have paid", an admin confirms or answers "not received".

- **Stores:** each member's plan (`dues_members`: monthly, quarterly, yearly or exempt, an own amount if set) and their charges (`dues_charges`: period, amount, due date, reference, status, when reported, when and by which admin settled). The club's Pix key, recipient name, city, prices and first month in `app_meta` (key `dues`).
- **Who sees it:** the member (parents in charge for their children) and the admins. Coaches and teammates see nothing.
- **Deleted:** plan and unpaid charges when the person leaves the club; paid and waived charges with the person. In the export.

## How it works

- **Plans and prices:** Monthly, Quarterly (quarters January to March, …), Yearly (calendar year). Admins set the prices and a first month; a member chooses their plan (not exempt, an admin sets that and own amounts). A change applies from the next charge.
- **Due date:** the last Monday of the month on or before its last day (`shared/periods.ts`): a month in that month, a quarter in its first month, a year in January.
- **Charges:** an admin creates the charges due in a month (Administration → Membership fees); each member with a plan gets the one their plan has due that month, never twice, and nothing for a month an earlier charge covers (e.g. after switching from yearly to monthly). Members are notified (topic `dues`).
- **Pix code:** `shared/pix.ts`, the static BR Code of the Banco Central (EMV, CRC16) with key, name, city, amount and the charge's reference as txid, so the club finds the payment in its statement. Tested against the Banco Central's example.
- **Statuses:** open (late after the due date), reported ("I have paid": waiting for an admin), paid, waived. "Not received" puts a report back to open and tells the member; reports waiting more than 7 days are listed at the top of the admin page.
- **Daily (cron, from 9:00 local, once a day, `worker/reminders.ts`):** the charges due this month are created from the first month on (so an admin does not have to; the button stays for catching up), and open charges are reminded 3 days before the due date, on it, and then weekly until paid (`dues_charges.last_reminded_on`). "I have paid" pauses them; "Not received" starts them again. Push, and e-mail for whoever has no push or chose "Also by e-mail" (the topic `dues` is marked `mail`).
- **Joining mid-period:** a quarterly or yearly plan without a charge covering the month is charged monthly (the plan's share of an own amount, else the club's monthly price) until its next period starts.
- **Start page:** a card for a fee due within 3 days or late, and one for members without a plan yet.
- **E-mails** (new charge, reminders) carry the amount, due date, reference and the Pix "copia e cola", through the `mail` option of `notifyPersons`, so a member can pay straight from the mail: an HTML version shows the amount in the club's color and the QR code inside the message (a PNG from `worker/qr-png.ts`, `cid:pix-qr`); mail apps without HTML get the text and the QR as an attachment.
- **WhatsApp** (module `whatsapp`, for members who confirmed a number and kept "Membership fees" on): the template `mensalidade` with the QR code as its picture, from a public link with a secret token per charge (`GET /api/dues/qr/<reference>/<token>.png`, HMAC of the reference with `APP_SECRET`), which answers 404 once the charge is paid or waived. Alert `fee_due` in `worker/module-api.ts`.

## Code

| File | What |
| --- | --- |
| `module.ts` | manifest, notification topic `dues`, privacy |
| `shared/pix.ts`, `shared/periods.ts` | Pix BR Code, periods and due dates |
| `worker/domain.ts`, `worker/routes.ts`, `worker/index.ts` | settings, charges, API, cleanup when someone leaves |
| `worker/reminders.ts` | the daily run: charges of the month, reminders until paid; the fee e-mail with Pix code and QR |
| `worker/qr-png.ts` | a QR code as a PNG (e-mail attachment) |
| `app/home.tsx` | start page cards |
| `app/mine.tsx` | Profile → Membership fees (`/profil/mensalidades`) |
| `app/admin.tsx` | Administration → Membership fees (`/verwaltung/mensalidades`) |
| `test/dues.test.ts` | Pix code, due dates, charges, payments, permissions, migration |
