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
- **Later (part 2):** charges created each month by the cron, reminders 3 days before, on the due date and weekly until paid.

## Code

| File | What |
| --- | --- |
| `module.ts` | manifest, notification topic `dues`, privacy |
| `shared/pix.ts`, `shared/periods.ts` | Pix BR Code, periods and due dates |
| `worker/domain.ts`, `worker/routes.ts`, `worker/index.ts` | settings, charges, API, cleanup when someone leaves |
| `app/mine.tsx` | Profile → Membership fees (`/profil/mensalidades`) |
| `app/admin.tsx` | Administration → Membership fees (`/verwaltung/mensalidades`) |
| `test/dues.test.ts` | Pix code, due dates, charges, payments, permissions, migration |
