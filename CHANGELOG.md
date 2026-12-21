# Änderungen

Neueste Änderungen oben. Jede Zeile mit Hash ist ein Commit im Repo.

## 21.12.2026
- **KI-Werkstatt** (`simulator/ki-werkstatt.html`): Simulator fürs Handy, in dem man eine lokale KI baut –
  Daten sammeln, Modellgröße wählen, trainieren, Feinschliff, quantisieren, Test-Chat, 6 Missionen, Labor mit Forschung.
  Eine Datei, läuft im Browser ohne Installation, Spielstand im Browser.
- KI-Werkstatt mit realistischen Token-Zahlen: Datenquellen in echter Größe (bis 50 Bio. Token), Training bis
  30 Bio. Token, Vergleich mit echten Modellen, Rechenaufwand in FLOP und H100-Stunden, deutsche Wörter = mehr Token.
- **Raketen-Werkstatt** (`simulator/raketen-werkstatt.html`): Raketen aus Stufen, Triebwerken, Tanks und Boostern bauen
  (Δv nach Ziolkowski) und mit echter Physik fliegen – Erde und Mond in echter Größe und Entfernung, Erddrehung,
  Luftwiderstand, Hitze beim Wiedereintritt, Fallschirm. 7 Missionen bis zur Mondlandung, Autopilot, Bahnkarte, Zeitraffer.
- Raketen-Werkstatt mit neuer Grafik: schattierte Raketen mit Düsen, Flossen, Verkleidung und Rettungsturm,
  Flammen je Treibstoff, Rauch und Staub, Startrampe mit Turm, Tag und Nacht, Wolken, Lufthülle, Mondkrater,
  Explosionen, abfallende Stufen und Booster, Plasma beim Wiedereintritt. Bahnkarte mit Kontinenten und Flugspur.
  Dazu Countdown, Töne und Vibration (abschaltbar), Medaille bei geschafften Missionen und eine Werkstatt-Ansicht
  der Rakete auf der Startrampe neben dem Bauplan.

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
