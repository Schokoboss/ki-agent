# Änderungen

Neueste Änderungen oben. Jede Zeile mit Hash ist ein Commit im Repo.

## 06.12.2026
- **Web: auf der Test-Insel wird jetzt gekämpft** – die Figuren zielen (Arme mit Waffe hoch), schießen in Salven mit
  Leuchtspur, Mündungsfeuer, Rauch und fliegenden Hülsen; Treffer blitzen am Ziel, daneben spritzen Erde oder
  Holzsplitter. Wer beschossen wird, baut manchmal eine Holzwand als Deckung, die unter Beschuss zerbricht. Dazu kommen
  Raketen mit Rauchspur und Explosionen mit Feuerball, dunklem Rauch, Funken, Erdbrocken, Lichtblitz und wackelnder
  Kamera. Figuren springen, fallen um, verschwinden mit Funkeln und landen mit Lichtstrahl neu. Wie viel los ist, hängt
  an der Stufe (Niedrig: 3 Duelle, bis 1.500 Effekt-Teile · Episch: 16 Duelle, bis 14.000 Teile, 6 Lichtblitze). Alle
  Effekte zusammen sind ein einziger Draw-Call, und das Gefecht läuft nach der Uhr: Ein langsames Handy bekommt genauso
  viele Schüsse wie ein schnelles. Ergebnisse von vorher (ohne Gefechte) werden nicht mehr als „Handy bremst“ verglichen.
  Behoben: Fiel die Leistung gleich am Anfang, stand „Nach 0 Sekunden sinken die FPS“. Der automatische Web-Test prüft,
  dass wirklich geschossen, getroffen, gebaut und gesprengt wird, und speichert ein Bild vom Gefecht.

## 05.12.2026
- **Web: Langzeit-Test ausgebaut** – während des Tests zeigt die Bühne jetzt groß die FPS, wie viel weniger als am
  Anfang (mit grün/gelb/rot), die Restzeit, den Akku und einen Mini-Verlauf. Im Ergebnis steht oben ein klares Urteil
  („Bleibt stabil“ bis „Bremst deutlich“), dazu sechs statt vier Kennzahlen (neu: Akku samt % pro Stunde und grobe
  Ruckler), im Diagramm eine Linie für den Anfangswert und ein Streifen, der jede 10-Sekunden-Spanne einfärbt. Eine Box
  sagt konkret, was in Fortnite für lange Runden einzustellen ist (Grafikqualität, FPS-Limit, ggf. 3D-Auflösung).
  Neu sind außerdem „Ergebnis kopieren“ und die Liste der letzten Langzeit-Tests zum Vergleichen. Behoben: Bei kurzen
  Tests stand „0:25 Minuten“. Der automatische Web-Test prüft Live-Anzeige, Urteil, Empfehlung und Liste mit.
- **Lauf-Test: randloses Test-Spiel wieder zurückgenommen** – die Vermutung, die sichtbare Taskleiste lasse den
  Startbildschirm hängen, stimmte nicht: Im Durchlauf danach hing der Startbildschirm schon, bevor Nova Lauf überhaupt
  drückte („Pixel Launcher reagiert nicht“ beim reinen FPS-Messen). Unter der Volllast im Emulator hängt er einfach
  und arbeitet danach liegengebliebene Meldungen ab – eine davon sieht für Nova Lauf aus wie „Startbildschirm vorne“,
  und Nova Lauf hört sicherheitshalber auf, obwohl das Spiel vorne bleibt. Das Protokoll zeigt jetzt gezielt, was
  Android mit dem Startbildschirm macht, und jede Minute, welche App wirklich vorne ist.
- **Leistungs-Test: 28 von 28** – nach Hintergrund-Messung und frischem Spielstart läuft Nova Leistung 10 Minuten
  ohne ANR durch.
- **Nova Lauf: nur bei echtem App-Wechsel aufhören** – im 10-min-Test hörte Nova Lauf nach 4 Minuten von selbst auf,
  obwohl das Spiel vorne blieb: Der Startbildschirm war im Hintergrund neu gestartet, und seine Taskleiste meldete sich
  als neues Fenster. Nova Lauf hielt das für einen Wechsel zum Startbildschirm. Jetzt zählt nur noch eine echte App-Seite
  (Activity) als Wechsel; Taskleiste, Pop-ups und ähnliche Fenster nicht. Im Zweifel hört Nova Lauf weiter lieber auf.
- **Leistungs-Test: Spiel wird wie im echten Leben frisch gestartet** – Grund des letzten ANR laut Protokoll: Beim Wechsel
  ins pausierte Spiel zeichnete die Attrappe sofort mit voller Last weiter, und Nova Leistung kam im Emulator (Grafik per
  Software, ~1 FPS) 5 Sekunden lang nicht zum Zeichnen. Der Test schließt das Spiel jetzt vorher, wie wenn man Fortnite
  aus Nova Leistung heraus startet.
- **Nova Leistung: Messen im Hintergrund, App bleibt ansprechbar** – im 10-min-Test meldete Android einmal „Nova
  Leistung reagiert nicht“ (ANR) und beendete die App samt Hitze-Anzeige. Temperatur, Akku, Speicher und die letzte
  Runde wurden alle 2 Sekunden im Haupt-Faden abgefragt; unter Volllast können solche Abfragen dauern, und in der Zeit
  reagiert die App nicht auf Berührungen. Jetzt fragt ein eigener Hintergrund-Faden ab, und App und Pille zeichnen nur
  neu, wenn sich wirklich etwas geändert hat. Der Test schreibt bei einem ANR jetzt auch den Grund aus dem Protokoll mit.
- **Test-Spiel: nur das vordere Fenster schreibt seine Zahlen** – im Nova-Leistung-Test war die FPS-Messung manchmal
  „nicht messbar“: Nach dem Start über Nova Leistung liefen zwei Fenster der Fortnite-Attrappe, und das alte im
  Hintergrund schrieb seine eingefrorenen Zahlen dazwischen. Die Attrappe startet jetzt wie ein echtes Spiel nur einmal
  (singleTask) und schreibt nur, solange sie vorne ist.
- **Nova Leistung Web: Leistungs-Test ohne Fehlalarme** – im Web-Test zeigte die Seite ohne jedes Bremsen einmal
  „Bremst deutlich“ (77 %), weil der Rechner kurz mit anderem beschäftigt war. Jetzt wird in 12 kurzen Stücken gemessen
  und das Mittel der guten Stücke gezählt (Hitze bremst alle Stücke, eine kurze Störung nur einzelne). Sieht es nach
  Bremsen aus, misst die Seite zur Sicherheit gleich nochmal kurz nach.
- **Nova Leistung Web: Langzeit-Test 5/10/20 Minuten** – die 3D-Insel läuft am Stück wie eine lange Runde Fortnite;
  danach Verlauf als Diagramm, FPS am Anfang/Ende, 1 % Low, Stabilität, „Ab Minute X sinken die FPS um Y %“ und
  Akku-Verbrauch. Bildschirm bleibt an (auch beim FPS-Test). Im Web-Test geprüft: Durchlauf, vorzeitiges Beenden,
  Erkennen des Bremsens und kein Fehlalarm bei gleichbleibenden FPS.
- **Lauf-Test: Ursache für „im Spiel kommt keine Berührung an“ gefunden** – in 3 von 7 Läufen meldete Nova Lauf fertige
  Gesten, das Spiel bekam aber nichts. Die neue Diagnose (Fenster, Eingabe-Warteschlange, kleines Bildschirmfoto) zeigte:
  Unter Volllast reagierte im Emulator der Pixel Launcher nicht, Android legte „Pixel Launcher isn't responding“ mitten
  über das Spiel, und alle Berührungen – auch ein direkter Tipp per adb – landeten in diesem Fenster. Kein Fehler von
  Nova Lauf. Die Tests blenden solche System-Fenster jetzt aus (ANRs unserer Apps stehen weiter im Protokoll) und
  schließen eines, falls es doch erscheint, vor dem Start mit „Warten“. Die Diagnose bleibt für künftige Fälle drin.
- **Nova Lauf: Stopp schon beim Berühren** – das Protokoll im Test zeigte: Während Nova Lauf den Joystick hält,
  vermischt Android ein Tippen auf den roten Knopf manchmal mit dem gehaltenen Finger, dann kam kein Klick an und Nova
  Lauf lief weiter. Jetzt stoppt der Knopf sofort beim Berühren.
- **Nova Lauf: Wächter für verlorene Gesten** – im 10-min-Test unter Volllast kam manchmal eine Druck-Geste nie bei
  Android an (weder fertig noch abgebrochen); Nova Lauf stand dann still, obwohl der Knopf „läuft“ zeigte. Jetzt wird
  nach 5 s ohne Rückmeldung neu angesetzt. Dazu ein kurzes Protokoll (Start, Stopp, Gesten) für die Tests.
- **Nova Leistung Web: FPS-Test mit neuer 3D-Insel und echter Spiele-Last** – die alte Szene war zu einfach (auf dem
  Pixel 10a liefen alle Stufen mit 60 FPS). Jetzt: bunte Insel mit Meer, Strand, Berg, Dörfern, Wald, Gras und
  100 Figuren, Vollbild quer in voller Auflösung, Episch mit 1,8 Mio. Dreiecken, 16 Lichtern, weichen Schatten, SSAO und
  Bloom. Misst vorher die Bildschirm-Hz und bei Stufen am Limit die Reserve (2-/3-/4-/6-fache Last).

## 04.12.2026
- **Nova Lauf: Knopf nach dem Stopp sicher wieder grün** – im 10-min-Test unter Volllast blieb der Knopf nach dem
  Stopp manchmal rot, obwohl Nova Lauf schon losgelassen hatte; der Knopf wird jetzt kurz danach noch einmal gezeichnet.
- **Langzeit-Tests der Handy-Apps** (`handy-tests/`): Nova Lauf und Nova Leistung laufen auf GitHub in einem
  Android-15-Emulator mit Spiel-Attrappen (zählen jede Berührung), die Web-Version in Chromium mit Handy-Profil und
  künstlich gebremster CPU. Standard 10 min je Test, von Hand einstellbar. Die Attrappen zeichnen wie ein Spiel und
  messen FPS/Ruckler – so prüfen die Tests, ob Nova Lauf bzw. die Hitze-Anzeige ein Spiel bremsen (inkl. CPU-Verbrauch).
  Die Attrappe rendert eine 3D-Szene mit Fortnite-ähnlicher Last und Grafik-Stufen Niedrig/Mittel/Hoch/Episch,
  3D-Auflösung und FPS-Limit; der Test misst die FPS je Stufe und läuft lang auf „Hoch“.
- **Nova Leistung** (`handy-leistung/`): Android-App für flüssigeres Zocken – Check vor dem Spielen (Energiesparen,
  Hitze, Laden, Bildschirm-Hz, Speicher, RAM), Live-Hitze mit Androids Drossel-Status, Fortnite/Roblox starten mit
  Hitze-Anzeige über dem Spiel und Bericht der letzten Runde. APK unter Releases → `nova-leistung`.
- **Nova Leistung Web** (`handy-leistung/web/`): dieselbe Hilfe ohne Installation in Chrome (für Handys mit Family Link) –
  Leistungs-Test statt Temperatur (kalt = 100 %, sinkt bei Hitze), Bildschirm-Hz, Akku, Checkliste.
  Unter https://schokoboss.github.io/ki-agent/leistung/.
- **Nova Leistung Web: FPS-Test (wie Fortnite)** – 3D-Szene (WebGL, dieselben Shader wie die Test-Attrappe) auf den
  Stufen Niedrig/Mittel/Hoch/Episch, ca. 30 s; zeigt FPS und Ruckler je Stufe, empfiehlt die Grafik-Stufe für Fortnite
  und erkennt Hitze-Drosselung im Vergleich zum letzten Test. Ohne Installation, auch mit Family Link.

## 25.11.2026
- **Nova Lauf** (`handy-lauf/`): eigene Android-App, die in Roblox den Joystick nach vorne hält (wie W gedrückt
  halten) – schwebender Knopf im Spiel, Joystick-Platz einstellbar, Schutz gegen AFK-Kick, stoppt beim App-Wechsel.
  GitHub baut die APK automatisch (`.github/workflows/handy-lauf-apk.yml`), Download unter Releases → `nova-lauf`.

## 04.11.2026
- Startseite: Karte „Zum Startbildschirm hinzufügen“ (Installieren-Knopf, wo der Browser ihn anbietet).
- Pausen im Zeit-Modus können nie negativ werden (Schutz gegen Uhr-Sprünge).
- Tests im Repo: `python werkzeuge/tests/alle_tests.py [--handy] [--spiele]` – isoliert, fasst echte Chats,
  Arbeitsordner und `config.json` nie an.

## 03.11.2026
- **Dauerbetrieb** (6d1f291): „∞ Bis fertig“ ohne Zeitlimit, Fortsetzen nach Neustart/Absturz (Uhr steht, offene
  Werkzeug-Aufrufe werden geheilt, max. 5 Neustarts), stündlicher Zwischenstand aufs Handy, Autostart ohne Admin,
  Handy-Test auf 6 Profilen, Tippflächen ≥ 40 px.
- **App** (6862a54): Zeit-Auftrag steuern (Pause, +15 min, Jetzt beenden), Abschlussbericht, „Immer erlauben“,
  Einstellungen in Bereichen (Sicherheit, Integrationen, Protokoll mit CSV-Export).
- **Server** (2c1c6a2): Berechtigungen je Bereich (erlauben/fragen/verbieten), Protokoll aller Aktionen,
  MCP-Integrationen (stdio + HTTP), besserer Zeit-Modus.

## 28.10.2026
- Kontext-Überlauf behoben: Budget aus dem echten Kontext + Rettung (045b1bb).

## 16.–17.10.2026
- Erste Version: Server, Werkzeuge, Handy-App (41c1845), Handy-Modus ohne Laptop, Benachrichtigungen, Teilen,
  Laptop-Steuerung, Routinen, Gesprächsmodus, Bilder, Recherche, Minecraft-Shader, Videos, Fernsteuerung,
  Spielmodus, feste Links, Spiele-Werkstatt, Schutz vor vergifteten Chats.
