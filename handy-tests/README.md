# Langzeit-Tests für die Handy-Apps

Läuft automatisch auf GitHub (`.github/workflows/handy-tests.yml`), kein Handy nötig:

| Test | Wo | Was geprüft wird |
|---|---|---|
| `lauf` | Android-15-Emulator | Nova Lauf hält den „Joystick“ in einer Roblox-Attrappe lange durch: Finger bleibt unten, AFK-Schutz lässt alle 2 min kurz los, keine Aussetzer, Speicher stabil, Stopp-Knopf und App-Wechsel hören sicher auf. **FPS des Spiels ohne/mit Nova Lauf**, Ruckler, CPU-Verbrauch. |
| `leistung` | Android-15-Emulator | Nova Leistung: Check-Liste, Start der Fortnite-Attrappe mit Hitze-Pille, simulierter Hitze-Verlauf (33 → 47 → 36 °C) plus Android-Drosselung, Farbe der Pille, Warn-Benachrichtigung, Bericht „Zu warm ab Minute …“, Beenden. **FPS der Fortnite-Attrappe ohne/mit Hitze-Anzeige**, Ruckler, CPU-Verbrauch. |
| `web` | Chromium mit Pixel-7-Profil | Web-Version: misst immer wieder, im mittleren Drittel wird die CPU auf die Hälfte gebremst (wie ein heißes Handy). Erkennt die Seite das? Gibt es Fehlalarme? JavaScript-Fehler? |

**Spiel-Attrappen** (`spiel-attrappe/`): kleine Test-Apps mit den Paketnamen von Roblox bzw. Fortnite, damit
die Apps dort ihren Knopf/ihre Anzeige zeigen. Sie zeichnen wie ein Spiel ununterbrochen 300 bewegte Figuren und
messen dabei ihre FPS, Ruckler (Bilder > 25 ms) und Bildzeiten; außerdem zählen sie jede Berührung
(DOWN/UP/CANCEL, Lücken, gehaltene Zeit). Alles landet in `files/stats.json`. Nur für den Emulator – werden nie veröffentlicht.

## Starten

- Automatisch bei jeder Änderung unter `handy-tests/`.
- Von Hand: GitHub → Actions → „Handy-Apps Langzeit-Tests“ → *Run workflow*, dort die Dauer in Minuten wählen
  (Standard 10).

Ergebnis: Zusammenfassung des Laufs sowie Artefakte `ergebnis-lauf`, `ergebnis-leistung`, `ergebnis-web`
(Bericht, Bildschirmfotos, Logcat).

Lokal (mit laufendem Emulator/Handy über adb und gebauten APKs in `apks/`):

```
python3 handy-tests/handy_test.py lauf
LANGZEIT_MINUTEN=5 python3 handy-tests/handy_test.py leistung
SEITE_URL=http://127.0.0.1:8000/ LANGZEIT_MINUTEN=2 node handy-tests/web-langzeit.js
```

Grenzen: Der Emulator hat keinen echten Temperaturfühler – Hitze und Drosselung werden mit
`dumpsys battery set temp` und `cmd thermalservice override-status` vorgespielt. Ob Roblox den Joystick genauso
annimmt wie die Attrappe, zeigt erst ein Test am echten Handy. Echtes Fortnite läuft im Emulator nicht (nur ARM-Handys,
sperrt Emulatoren, braucht einen echten Grafikchip) – die FPS-Werte zeigen deshalb nur, ob **unsere Apps** ein Spiel
bremsen, nicht wie viele FPS Fortnite auf dem Pixel schafft.
