# Mitgliedsbeiträge

Monatliche, vierteljährliche oder jährliche Beiträge per Pix, für Vereine in Brasilien, und einmalige Forderungen (Ausrüstung, ein Spiel, Fahrt) für alle im Verein, in bis zu 12 Monatsraten. Die App erzeugt pro Forderung einen Pix-Code (QR und „copia e cola“) aus dem Pix-Schlüssel des Vereins, ohne Bankanbindung: Sie sieht keine Zahlungen. Die Person meldet „Ich habe bezahlt“, ein Admin bestätigt oder antwortet „nicht eingegangen“.

- **Speichert:** den Tarif jedes Mitglieds (`dues_members`) und seine Forderungen (`dues_charges`: Zeitraum, Betrag, Fälligkeit, Referenz, Status, wann gemeldet, wann und von welchem Admin erledigt). Einmalige Forderungen (`dues_items`: Titel, Notiz, Gesamtbetrag, Zahl der Raten, erste Fälligkeit, der Termin, aus dem sie entstand, der Admin, der sie anlegte) und pro Person eine Zeile pro Rate (`dues_item_charges`, dieselben Felder wie bei einem Beitrag). Pix-Schlüssel, Empfängername, Ort, Beträge und erster Monat in `app_meta` (Schlüssel `dues`).
- **Wer es sieht:** die Person, von der gefordert wird (Eltern für ihre Kinder), und die Admins. Trainer und Mitspieler sehen nichts.
- **Gelöscht:** Tarif und offene Forderungen und Raten beim Austritt; bezahlte und erlassene mit der Person. Eine einmalige Forderung mit allem darin, wenn ein Admin sie löscht, was geht, solange darin nichts bezahlt oder gemeldet ist. Im Export.

Ein Anmeldeformular kann nach dem Tarif fragen (Frage *Beitragstarif*); die Antwort setzt ihn hier, und die Startseite fragt nicht noch einmal. Wer dort einen anderen Betrag vorschlägt, hat keinen Tarif und zahlt nichts, bis ein Admin entscheidet: Die Vorschläge stehen oben unter *Verwaltung → Mitgliedsbeiträge*.

Details und Code: siehe [README.md](README.md).
