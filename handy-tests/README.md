# Langzeit-Tests für die Handy-Apps

Läuft automatisch auf GitHub (`.github/workflows/handy-tests.yml`), kein Handy nötig:

| Test | Wo | Was geprüft wird |
|---|---|---|
| `lauf` | Android-15-Emulator | Nova Lauf hält den „Joystick“ in einer Roblox-Attrappe lange durch: Finger bleibt unten, AFK-Schutz lässt alle 2 min kurz los, keine Aussetzer, Speicher stabil, Stopp-Knopf und App-Wechsel hören sicher auf. **FPS des Spiels (Grafik „Mittel“) ohne/mit Nova Lauf**, Ruckler, CPU-Verbrauch. |
| `leistung` | Android-15-Emulator | Nova Leistung: Check-Liste, Start der Fortnite-Attrappe mit Hitze-Pille, simulierter Hitze-Verlauf (33 → 47 → 36 °C) plus Android-Drosselung, Farbe der Pille, Warn-Benachrichtigung, Bericht „Zu warm ab Minute …“, Beenden. **FPS je Grafik-Stufe (Niedrig/Mittel/Hoch/Episch) und FPS-Limit 30**, dann 10 min auf „Hoch“: FPS ohne/mit Hitze-Anzeige, Ruckler, CPU-Verbrauch. |
| `web` | Chromium mit Pixel-7-Profil | Web-Version: misst immer wieder, im mittleren Drittel wird die CPU auf die Hälfte gebremst (wie ein heißes Handy). Erkennt die Seite das? Gibt es Fehlalarme? JavaScript-Fehler? Danach einmal der FPS-Test (3D-Insel auf allen vier Stufen) und der Langzeit-Modus (auf 40 s verkürzt mit `?testdauer=40`; einmal durch, einmal vorzeitig beendet, dazu die Auswertung mit ausgedachten Zahlen: erkennt sie „Ab Minute 6 −25 %“, und bleibt sie bei gleichen FPS ruhig?). Nach einem Push wartet der Test bis 8 min, bis die neue Seite online ist, sonst testet er die Seite aus dem Repo. |

**Spiel-Attrappen** (`spiel-attrappe/`): kleine Test-Apps mit den Paketnamen von Roblox bzw. Fortnite, damit
die Apps dort ihren Knopf/ihre Anzeige zeigen. Sie rendern mit OpenGL ES eine 3D-Szene, die ähnlich arbeitet wie
Fortnite: großes Gelände, bis zu 1.600 Gebäude (je ein Draw-Call), 100 Spieler, die herumlaufen, bis zu 8 Lichter
pro Bildpunkt, Schattenkarte, Bloom und Vignette. Dazu Grafik-Einstellungen wie im Spiel:

| Stufe | Gelände | Objekte | Lichter | Schatten | Nachbearbeitung | 3D-Auflösung |
|---|---|---|---|---|---|---|
| Niedrig | 64×64 | 150 | 1 | aus | aus | 75 % |
| Mittel | 128×128 | 400 | 2 | aus | Bloom | 85 % |
| Hoch | 200×200 | 900 | 4 | 512 | Bloom | 100 % |
| Episch | 250×250 | 1.600 | 8 | 1024 (weich) | Bloom 2-stufig | 100 % |

Start mit Einstellungen (werden wie im Spiel gemerkt):
`am start -n com.epicgames.fortnite/de.nova.test.spiel.SpielActivity --es grafik episch --ei aufloesung 100 --ei fps 60`

Gemessen werden FPS, Ruckler (Bilder > 25 ms) und Bildzeiten im Render-Thread, dazu jede Berührung
(DOWN/UP/CANCEL, Lücken, gehaltene Zeit). Alles landet in `files/stats.json`; oben bleibt ein dunkler HUD-Streifen,
in dem die Anzeigen von Nova Lauf/Leistung sitzen (die Szene ist absichtlich bläulich, damit der Test deren Farben
sicher findet). Nur für den Emulator – werden nie veröffentlicht.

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
bremsen, nicht wie viele FPS Fortnite auf dem Pixel schafft. Der Emulator rechnet die Grafik ohne Grafikchip
(SwiftShader) – die FPS-Zahlen sind deshalb viel niedriger als auf einem Handy; aussagekräftig sind die Vergleiche
(Niedrig gegen Episch, mit gegen ohne App). Aus demselben Grund zählt beim CPU-Verbrauch nur die Rechenzeit der App selbst (Grenze 5 % eines
Prozessorkerns): Das Zeichnen von Knopf und Pille (RenderThread/SwiftShader) macht auf dem Pixel die Grafikkarte, im
Emulator der Prozessor – es steht getrennt im Bericht, zusammen mit den teuersten Threads.
