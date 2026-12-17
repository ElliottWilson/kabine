# WhatsApp-Nachrichten

Nachrichten über WhatsApp für alle, die ihre Nummer eintragen und bestätigen: Erinnerungen zum Antworten vor einer Frist, Absagen und Änderungen von Datum, Uhrzeit oder Ort, fehlende Dokumente des Anmeldeformulars vor einem Spiel, und Zahlungen mit ihrem Pix-QR-Code: Mitgliedsbeiträge und Einmalzahlungen wie Ausrüstung, ein Spiel oder eine Fahrt (Modul `dues`). Jede Person wählt aus. Verschickt von der eigenen WhatsApp-Business-Nummer des Vereins über die Cloud API von Meta; Meta berechnet jede Nachricht.

- **Speichert:** die Nummer derer, die eine eintragen (`whatsapp_numbers`), wann sie zugestimmt haben, ob sie bestätigt ist, welche Nachrichten sie möchten, und für 10 Minuten einen gehashten Bestätigungscode. Der Zugriffstoken des Vereins liegt verschlüsselt in `app_meta`.
- **Wer es sieht:** die Nummer niemand in der App, auch keine Admins. Trainer der Mannschaften der Person und Admins sehen, ob die Person Nachrichten über WhatsApp bekommt (ja oder nein), auf der Mannschaftsseite und in den Antworten des Anmeldeformulars (Worker-Hook `reaches`). Meta erhält die Nummer und den Text jeder Nachricht, um sie zuzustellen, und holt bei Zahlungen das Bild des Pix-QR-Codes ab.
- **Gelöscht:** wenn die Person die Nummer entfernt, der Zugang gelöscht wird oder die Person den Verein verlässt. Nicht im Export.

Mit der Vereinseinstellung *Alle sind erreichbar* (Verwaltung → Verein) zählt WhatsApp als Weg zu einer Person, wenn Erinnerungen, Änderungen und (mit den Mitgliedsbeiträgen) Zahlungen an sind. Solange es der einzige Weg ist, lassen sich diese nicht ausschalten. Die Nummer entfernen geht immer; die App fragt dann nach einem anderen Weg.

Einrichtung, Vorlagen und Code: [README.md](README.md).
