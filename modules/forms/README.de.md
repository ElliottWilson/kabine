# Anmeldeformulare

Admins erstellen Formulare, die Spieler ausfüllen: Anmeldedaten und die Dokumente, die ein Verband verlangt, bevor jemand spielen darf (Ausweis, ärztliches Attest, Versicherung). Felder mit *zum Spielen nötig* entscheiden, ob ein Spieler spielberechtigt ist; Trainer sehen auf der Terminseite, wer es nicht ist, ohne Einzelheiten.

- **Speichert:** die Antworten je Person und Formular (`form_answers`, JSON) und hochgeladene Dokumente (`form_files`, in D1: Fotos auf dem Gerät auf höchstens 2000 px und 1,5 MB verkleinert, PDFs bis 1,8 MB), dazu, wer vor einem Spiel erinnert wurde (`form_game_reminders`).
- **Wer es sieht:** die Person, ihre Eltern und die Admins. Trainer sehen nur, dass jemand nicht spielberechtigt ist. Öffnet ein Admin Antworten, ein Dokument oder den CSV-Export, steht das im Protokoll.
- **Gelöscht:** wenn die Person den Verein verlässt, wenn ein Dokument entfernt oder ersetzt wird, oder wenn ein Admin das Formular löscht. Dokumente sind nicht im Datenexport.

*Telefon* und *CPF* werden beim Tippen und beim Speichern geprüft (CPF mit Prüfziffern, Telefon mit Vorwahl und Länge) und für alle gleich gespeichert (`529.982.247-25`, `+55 21 99999-1234`).

Die Frage *Beitragstarif* (nur mit dem Modul Mitgliedsbeiträge, einmal pro Formular) holt Optionen und Preise aus den Mitgliedsbeiträgen und setzt dort den Tarif der Person. Das Formular zeigt immer den aktuellen Tarif, auch einen später unter *Zahlungen* geänderten; erneutes Speichern bringt also keinen alten zurück. Mit „Sonstiges“ schlägt die Person einen Betrag vor und hat keinen Tarif, bis ein Admin ihn unter *Verwaltung → Mitgliedsbeiträge* festlegt.

*Alle Dokumente herunterladen* im Formular einer Person packt alle Dokumente, die das Formular zeigt, in eine ZIP-Datei, benannt nach Person und Feld, zum Beispiel für den Verband. Die Person, ihre Eltern und Admins haben den Knopf, also alle, die auch jedes Dokument einzeln öffnen dürfen. Die Datei entsteht auf ihrem Gerät und wird sonst nirgends gespeichert; bei einem Admin steht jedes enthaltene Dokument im Protokoll. Für die Kopie ist der Verein verantwortlich.

Einzelheiten zu Feldern, Regeln, Erinnerungen und Code: [README.md](README.md).
