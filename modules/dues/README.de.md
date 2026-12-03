# Mitgliedsbeiträge

Monatliche, vierteljährliche oder jährliche Beiträge per Pix, für Vereine in Brasilien. Die App erzeugt pro Forderung einen Pix-Code (QR und „copia e cola“) aus dem Pix-Schlüssel des Vereins, ohne Bankanbindung: Sie sieht keine Zahlungen. Das Mitglied meldet „Ich habe bezahlt“, ein Admin bestätigt oder antwortet „nicht eingegangen“.

- **Speichert:** den Tarif jedes Mitglieds (`dues_members`) und seine Forderungen (`dues_charges`: Zeitraum, Betrag, Fälligkeit, Referenz, Status, wann gemeldet, wann und von welchem Admin erledigt). Pix-Schlüssel, Empfängername, Ort, Beträge und erster Monat in `app_meta` (Schlüssel `dues`).
- **Wer es sieht:** das Mitglied (Eltern für ihre Kinder) und die Admins. Trainer und Mitspieler sehen nichts.
- **Gelöscht:** Tarif und offene Forderungen beim Austritt; bezahlte und erlassene mit der Person. Im Export.

Details und Code: siehe [README.md](README.md).
