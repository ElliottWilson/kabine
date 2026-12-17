# Registration forms

Admins build forms that players fill in: registration details, and the documents a federation asks for before someone may play (ID, medical certificate, insurance). Fields marked *needed to play* decide whether a player is cleared to play; coaches see who is not, on the event page, without the details.

- **Stores:** the answers per person and form (`form_answers`, JSON) and uploaded documents (`form_files`, in D1: photos shrunk on the device to at most 2000 px and 1.5 MB, PDFs up to 1.8 MB), plus which players were reminded before a game (`form_game_reminders`).
- **Who sees it:** the person, their parents and the admins. Coaches only see that someone is not cleared to play. An admin opening someone's answers, a document or the CSV export is recorded in the protocol.
- **Deleted:** when the person leaves the club, when a document is removed or replaced, or when an admin deletes the form. Documents are not part of the data export.

## How a form works

- *Telephone* and *CPF* are checked while typing and again on saving: a CPF by its two check digits, a phone number by area code and length (numbers without `+` count as the club's country). They are stored the same way for everyone (`529.982.247-25`, `+55 21 99999-1234`), so lists for a federation match. A wrong one is refused with the name of the question.
- Field types: short and long text, phone number, CPF, number, date, choice (one, optionally "Other" with a text, which is then required), choice (several), yes/no, consent checkbox, photo or PDF (optionally with an "issued on" or "valid until" date).
- *Membership fee plan* (only with the membership fees module, once per form): the options and prices come from the membership fees, and the answer sets the person's plan there. The form always shows the plan the person has now, also one chosen or changed under *Payments*, so saving the form again never brings an old plan back. "Other" takes an amount the person suggests; they have no plan until an admin sets one under *Administration → Membership fees*. Someone exempt sees that and cannot change it. While the membership fees are off or not set up, players do not get the question.
- *Required to save*: the form cannot be saved without it. *Needed to play*: the form can be saved, but the player is not cleared to play until it is there and valid.
- *Valid*: a date (or a document's date) counts only if it is from this calendar year, or until it has passed.
- *One of a group*: fields with the same group name need only one answer (e.g. CPF or passport).
- *Only when*: a field applies only when another answer is one of some values, is answered, or (for a date of birth) is under an age. Fields that do not apply are hidden.
- The same rules run in the app (live) and in the worker (`shared/rules.ts`).
- *Fill in when joining*: the app opens the form before anything else (hook `redirect`) until the answers required to save are given; profile, help, legal pages and administration stay reachable. Documents can follow later. Forms that still wait are also the first rows of *First steps* on the start page (hook `firstSteps`).

## Download all documents

*Download all documents* on a person's form puts every document the form shows into one ZIP file, named by person and field ("Rui Matos - Atestado medico.pdf"), for example to send them to the federation. The person, their parents and admins have it, the same people who may open each document. The file is built on their device and stored nowhere else; for an admin every document in it is recorded in the protocol. The club is responsible for the copy.

## Reminders

- Due date: 3 days and 1 day before, to whoever has not answered or lacks a required answer.
- Before games: players taking part who are not cleared to play, once per game, 5 days before.
- Topic "Forms" under *Profile → Notifications*.

## Code

| File | What |
| --- | --- |
| `module.ts` | manifest, privacy, notification topic |
| `types.ts`, `shared/rules.ts`, `shared/cpf.ts` | field definitions, status and checks (worker and app); phone numbers: `shared/phone.ts` of the core |
| `worker/routes.ts`, `worker/domain.ts` | API: admin, answers, files, CSV export |
| `worker/plan.ts` | the fee plan question: options and current plan from the membership fees (hook `feePlans`), suggested amounts (hook `feeSuggestions`) |
| `worker/index.ts` | cron reminders, event page data for coaches, cleanup when someone leaves |
| `shared/documents.ts` | which documents go into the ZIP file, and their names |
| `app/fill.tsx` | filling in, all documents as a ZIP file (`/formulare/:id/:personId`) |
| `app/home.tsx` | start page card, tab dot, My forms (`/formulare`), event section |
| `app/admin.tsx` | list, answers and builder (`/verwaltung/formulare`) |
| `test/forms.test.ts` | rules, permissions, documents, reminders, migration |
