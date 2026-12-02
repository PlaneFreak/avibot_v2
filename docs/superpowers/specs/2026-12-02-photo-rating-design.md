# AviBot: Englisch, Components V2, Foto-Bewertung (freigegeben 2026-12-02)

**Ziel:** Der Bot spricht Englisch, alle Embeds sind Components V2, und Mitglieder bewerten Fotos von 1 bis 10.

**Nicht-Ziele:** Kein `/setup` nötig, auf dem bestehenden Server wird nichts gelöscht. README und Code-Kommentare bleiben deutsch.

**Fotos**
- Upload in `📤・photo-upload`; der Bot postet in `📷・spots` und löscht danach den Upload.
- Knöpfe 1 bis 10, eine änderbare Stimme pro Person, nicht fürs eigene Foto.
- Punkte = Summe der Bewertungen. Höchstens 3 Fotos pro Person in 24 Stunden, auch mit `/spot`.
- `/spot` und Logbuch bleiben und nutzen dieselbe Bewertung.

**Bestenliste:** Montags die Vorwoche, am 1. der Vormonat (deutsche Zeit) in `🏆・photo-leaderboard`. `/photo-leaderboard` zeigt den Stand. Eine Bewertung zählt zu dem Zeitraum, in dem sie zuerst abgegeben wurde.

**Ansätze**
- Upload per Kanal (gewählt, braucht den Message Content Intent) oder nur per Befehl (ohne Intent, aber nicht gewünscht).
- Summe (gewählt, belohnt Aktivität) oder Durchschnitt (eine einzige 10 würde gewinnen).
- `/spot` mit gleicher Bewertung behalten (gewählt) oder durch den Upload ersetzen (Logbuch ginge verloren).
