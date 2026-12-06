# Nova Leistung – flüssiger zocken auf dem Handy

Android-App für das Pixel: prüft vor dem Spielen alles, was die FPS drückt, und zeigt beim Spielen eine kleine
Hitze-Anzeige über Fortnite oder Roblox.

**Ehrlich vorweg:** Keine App kann den Chip schneller machen, „Booster“ tun meistens gar nichts (seit Android 14
dürfen Apps nicht einmal andere Apps schließen). Was wirklich FPS bringt: das Handy kühl halten und die richtigen
Einstellungen. Genau dabei hilft Nova Leistung.

## Web-Version (ohne Installation)

**https://schokoboss.github.io/ki-agent/leistung/** – läuft einfach in Chrome, auch auf Handys mit Family Link, auf
denen „Apps aus unbekannten Quellen“ gesperrt ist. Webseiten dürfen keine Temperatur lesen, deshalb misst sie die
**Rechenleistung**: einmal kalt messen (= 100 %), nach einer Runde Fortnite nochmal – sinkt der Wert, bremst das Handy
wegen Hitze. Dazu: Bildschirm-Hz (60/90/120), Akku/Laden, Checkliste mit „So geht's“ und Xbox Cloud Gaming.
**FPS-Test (wie Fortnite):** eine bunte 3D-Insel (WebGL, eigene Szene: Meer, Strand, Berg, Dörfer, Wald, Gras,
100 Spieler im Gefecht: Schüsse mit Leuchtspur und Mündungsfeuer, Treffer, Raketen, Explosionen mit Feuer, Rauch und
Lichtblitz, Holzwände als Deckung, Springen, Umfallen, neu Landen – je Stufe mehr Effekte) läuft im Vollbild quer in voller Bildschirmauflösung nacheinander auf Niedrig, Mittel, Hoch und
Episch (ca. 40 s). Die Last steigt wie in einem Spiel – von ca. 70 Tsd. Dreiecken, 260 Draw-Calls und 1 Licht (Niedrig,
50 % Auflösung) bis 1,8 Mio. Dreiecken, 3.400 Draw-Calls, 16 Lichtern, weichen Schatten, Umgebungsverdeckung (SSAO),
Bloom und dichtem Gras (Episch). Vorher misst der Test die Hz des Bildschirms; schafft eine Stufe das Limit, misst er
mit 2-, 3-, 4- und 6-facher Last, wie viel **Reserve** noch da ist. Tabelle mit FPS und Rucklern, Empfehlung für die
Grafik-Stufe in Fortnite und Vergleich mit dem letzten Test (weniger FPS danach = Handy bremst wegen Hitze). Gibt der
Grafikchip auf einer Stufe auf, zählt sie als „zu schwer“.
**Langzeit-Test (wird das Handy heiß?):** dieselbe Insel 5, 10 oder 20 Minuten am Stück auf einer gewählten Stufe
(vorgewählt: die Stufe, die beim FPS-Test noch rund 60 FPS schaffte). **Während des Tests** zeigt die Bühne groß die
FPS, den Vergleich mit dem Anfang (grün „stabil“, gelb „etwas langsamer“, rot „deutlich langsamer“), Restzeit, Akku und
einen Mini-Verlauf. **Danach:** Urteil oben („Bleibt stabil“ / „Schwankt“ / „Bremst etwas“ / „Bremst deutlich“), sechs
Kennzahlen (FPS am Anfang/Ende mit Abfall in %, 1 % Low, wie viel der Zeit stabil, Akku samt % pro Stunde, grobe
Ruckler), Verlauf als Diagramm (FPS je 10 s mit Anfangs-Linie, farbigem Zustands-Streifen und **ab welcher Minute die
FPS sinken**; Wert beim Berühren, auch als Tabelle mit „% vom Anfang“), eine Box mit konkreten Fortnite-Einstellungen
für lange Runden (Grafikqualität, FPS-Limit, ggf. 3D-Auflösung), „Ergebnis kopieren“ und die Liste der letzten
Langzeit-Tests zum Vergleichen (kalt gegen warm, Hoch gegen Mittel).
Der Bildschirm bleibt während der Tests an (Wake Lock). Beenden geht jederzeit – ab einer Minute zählt das Gemessene.
Quelle: `web/`, veröffentlicht von `.github/workflows/handy-leistung-web.yml` nach `gh-pages/leistung/`.

## Installieren

1. Am Handy in Chrome öffnen:
   **https://github.com/Schokoboss/ki-agent/releases/download/nova-leistung/NovaLeistung.apk**
2. Antippen → „Installieren“ (Chrome einmal erlauben, Apps zu installieren; bei Play Protect „Trotzdem installieren“).
3. Beim ersten „Fortnite starten“ fragt die App nach **„Über anderen Apps einblenden“** – das braucht die Hitze-Anzeige.

## Was die App macht

- **Hitze jetzt:** Akku-Temperatur, ob Android schon bremst, und die **Hitze-Last** (bei 100 % bremst das Handy stark).
- **Check vor dem Spielen:** Energiesparmodus, Temperatur, Laden, Akku, Bildschirm-Hz (60 statt 120 Hz =
  „Flüssiges Display“ aus), freier Speicher, freier Arbeitsspeicher – mit Knopf direkt zur passenden Einstellung.
- **Fortnite/Roblox starten mit Hitze-Anzeige:** kleine Pille im Spiel (`🌡 38° kühl/warm/zu warm/heiß`).
  Wird es zu warm, warnt sie deutlich („zu warm – FPS sinken“). Antippen = Details, ziehen = verschieben,
  lange drücken = aus. Beenden geht auch über die Benachrichtigung.
- **Letzte Runde:** Dauer, höchste Temperatur, ab welcher Minute es zu warm wurde – plus Tipp.
- Tipps für die Fortnite-Grafik und Xbox Cloud Gaming (Fortnite kostenlos im Browser, rechnet auf einem Server).

## Technik

- `Messung.java`: Akku-Temperatur (`ACTION_BATTERY_CHANGED`), `PowerManager.getCurrentThermalStatus()` und
  `getThermalHeadroom()`; daraus die Stufe kühl/warm/zu warm/heiß.
- `HitzeDienst.java`: Vordergrund-Dienst (`specialUse`) mit `TYPE_APPLICATION_OVERLAY`-Pille, misst alle 2 s.
- `Runde.java`: Bericht der letzten Runde. `MainActivity.java`: Check, Live-Anzeige, Spiele starten.
- Gebaut wird auf GitHub (`.github/workflows/handy-leistung-apk.yml`) bei jeder Änderung in `handy-leistung/`.
