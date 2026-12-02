# AviBot

Discord-Bot für einen Aviation-Server. Braucht Node.js 24 oder neuer.

## Start

1. Im [Developer Portal](https://discord.com/developers/applications) unter **Bot**:
   - Token zurücksetzen und in `.env` hinter `DISCORD_TOKEN=` eintragen (nie weitergeben)
   - **Server Members Intent** und **Message Content Intent** einschalten (ohne startet der Bot nicht)
2. `npm install`
3. `npm start`. Der Einladungslink steht danach in der Konsole.
4. In den Servereinstellungen die Bot-Rolle **weit nach oben** ziehen. Sie muss über allen Rollen stehen, die der Bot vergeben oder moderieren soll.
5. `/setup` ausführen und das Passwort eingeben.

Der Bot läuft nur, solange `npm start` läuft.

## Setup-Passwort

In `.env` steht nur ein Hash. Neues Passwort erzeugen: `npm run passwort`, danach den Bot neu starten.
`/setup` geht nur mit dem Account, dem der Server gehört, und verlangt zusätzlich das Wort DELETE. Nach 5 Fehlversuchen ist 15 Minuten Pause.
**Es löscht zuerst alle Kanäle (samt Nachrichten) und Rollen** und baut dann neu auf. Das lässt sich nicht rückgängig machen.
Rollen von Bots und Boostern bleiben. Namen von Kanälen und Rollen stehen in `src/lib/layout.js`.

## Honeypot

Beim Start legt der Bot `⚠️・do-not-type` an, falls der Kanal fehlt. Wer dort schreibt, bekommt einen Softban
(Nachrichten der letzten 24 Stunden weg, Rückkehr erlaubt). Serverbesitz und alle mit dem Recht
„Mitglieder im Timeout“ sind ausgenommen. Ändern oder abschalten: `/honeypot`.

## Verify

Neue Mitglieder sehen nur welcome, verify und do-not-type. Ein Klick in verify gibt die Rolle `Verified` und öffnet den Rest.

## Fotos

Fotos in `📤・photo-upload` hochladen. Der Bot postet sie in `📷・spots`, dort bewertet jeder mit 1 bis 10.
Punkte sind die Summe der Bewertungen. Höchstens 3 Fotos pro Person in 24 Stunden. Stand: `/photo-leaderboard`.
Gelöschte Fotos verlieren ihre Punkte, zählen aber weiter zum Limit.

## Automatisches

- Wetteralarm alle 10 Minuten, Squawk-Alarm alle 2 Minuten, News alle 30 Minuten (`NEWS_FEEDS` in `.env`)
- Beste Fotografen: montags für die Vorwoche, am 1. für den Vormonat. Erinnerung 30 Minuten vor Group Flights
- `/setup` schaltet Squawk-Alarm und AutoMod ein

## Daten

aviationweather.gov, adsb.lol, VATSIM, IVAO, OurAirports, Wikipedia. Alles nur zur Information, nicht für die echte Flugplanung.
Eigene Daten liegen in `data/avibot.db`. Diese Datei sichern, wenn du umziehst.

Tests: `npm test`
