#!/usr/bin/env python3
"""Langzeit-Tests für Nova Lauf und Nova Leistung im Android-Emulator (läuft auf dem GitHub-Runner).

    python3 handy-tests/handy_test.py lauf       # hält Nova Lauf den „Joystick“ wirklich durchgehend?
    python3 handy-tests/handy_test.py leistung   # zeigt Nova Leistung die Hitze richtig an, auch lange?

Umgebung: APK_DIR (Standard: apks), LANGZEIT_MINUTEN (Standard: 10), ERGEBNIS (Standard: ergebnis).
Statt der echten Spiele laufen Attrappen (handy-tests/spiel-attrappe) mit denselben Paketnamen,
die jede Berührung mitzählen und eine 3D-Szene mit Grafik-Stufen wie in Fortnite rendern (FPS-Messung). Der Bericht landet in ERGEBNIS/bericht.md, in der Job-Zusammenfassung
und im Log.
"""
import json
import os
import re
import shutil
import statistics
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

APK_DIR = os.environ.get("APK_DIR", "apks")
MINUTEN = float(os.environ.get("LANGZEIT_MINUTEN", "10"))
OUT = os.environ.get("ERGEBNIS", "ergebnis")

LAUF = "de.nova.lauf"
LEISTUNG = "de.nova.leistung"
ROBLOX = "com.roblox.client"
FORTNITE = "com.epicgames.fortnite"
SPIEL_ACTIVITY = "de.nova.test.spiel.SpielActivity"

HINTERGRUND = (0x22, 0x22, 0x22)   # Hintergrund der Spiel-Attrappe


# --------------------------------------------------------------------------- adb

def adb_pfad():
    a = shutil.which("adb")
    if a:
        return a
    for v in ("ANDROID_HOME", "ANDROID_SDK_ROOT"):
        p = os.path.join(os.environ.get(v, ""), "platform-tools", "adb")
        if os.path.exists(p):
            return p
    sys.exit("adb nicht gefunden")


ADB = adb_pfad()


def adb(*args, check=True, binaer=False, timeout=120, eingabe=None):
    r = subprocess.run([ADB, *args], capture_output=True, timeout=timeout, input=eingabe)
    if check and r.returncode != 0:
        raise RuntimeError(f"adb {' '.join(args)} → {r.returncode}: {r.stderr.decode(errors='replace')[:400]}")
    return r.stdout if binaer else r.stdout.decode("utf-8", errors="replace")


def sh(cmd, check=False, timeout=120):
    return adb("shell", cmd, check=check, timeout=timeout)


def warte(sek):
    time.sleep(sek)


def installiere(apk, *extra):
    pfad = os.path.join(APK_DIR, apk)
    print(f"Installiere {pfad} …", flush=True)
    adb("install", "-r", *extra, pfad, timeout=300)


def wach_halten():
    sh("svc power stayon true")
    sh("settings put system screen_off_timeout 2147483647")
    sh("input keyevent KEYCODE_WAKEUP")
    sh("wm dismiss-keyguard")
    sh("settings put global heads_up_notifications_enabled 0")
    # Unter Volllast (Spiel-Attrappe in Software-Grafik) reagiert im Emulator manchmal der Pixel Launcher nicht –
    # dann legt Android ein „App reagiert nicht“-Fenster mitten über das Spiel, und jede Berührung landet dort.
    # Auf einem echten Handy kommt das so kaum vor; im Test sollen solche Fenster gar nicht erst erscheinen.
    # Abstürze und ANRs unserer Apps stehen weiter im Protokoll (Prüfung „Kein Absturz / ANR“).
    sh("settings put global hide_error_dialogs 1")
    sh("settings put secure anr_show_background 0")
    # Spiele laufen randlos (Leisten ausgeblendet); der einmalige Hinweis dazu soll keine Berührung abfangen.
    sh("settings put secure immersive_mode_confirmations confirmed")
    # Hinweis: Im Emulator-Image erscheint das Launcher-Fenster trotzdem manchmal – darum schließt der Test es
    # vor wichtigen Schritten mit „Warten“ (schliesse_systemdialog).


def systemdialog():
    """Name eines „App reagiert nicht“- oder Absturz-Fensters, das gerade über allem liegt – sonst ""."""
    m = re.search(r"Window\{\w+ u\d+ (Application (?:Not Responding|Error): [\w.]+)\}", sh("dumpsys window windows"))
    return m.group(1) if m else ""


def schliesse_systemdialog(b, paket=None):
    """Liegt so ein Fenster über dem Spiel: notieren und mit „Warten“ schließen (die App läuft dann weiter).
    Danach muss `paket` (das Spiel) wieder vorne sein – sonst wird es wieder nach vorne geholt."""
    for _ in range(3):
        name = systemdialog()
        if not name:
            break
        knoten = list(ui_knoten())
        warten = next((n for n in knoten if n.get("resource-id") == "android:id/aerr_wait"), None)
        if warten is None:
            warten = next((n for n in knoten if re.fullmatch(r"Wait|Warten", n.get("text", ""))), None)
        if warten is not None:
            x, y = mitte(warten.get("bounds"))
            tippe(x, y)
            b.notiz(f"Android-Fenster über dem Spiel: „{name}“ – mit „Warten“ geschlossen")
        else:
            b.notiz(f"Android-Fenster über dem Spiel: „{name}“ – kein „Warten“ gefunden, darum Zurück-Taste")
            sh("input keyevent KEYCODE_BACK")
        warte(3)
    if paket and vorne() != paket:
        b.notiz(f"Danach war {vorne() or '?'} vorne – {paket} wieder nach vorne geholt")
        if paket == LEISTUNG:
            sh(f"am start -W -n {LEISTUNG}/.MainActivity", timeout=60)
            warte(4)
        else:
            starte_attrappe(paket)


def pid(paket):
    return sh(f"pidof {paket}").strip()


def pss_kb(paket):
    t = sh(f"dumpsys meminfo {paket}")
    m = re.search(r"TOTAL PSS:\s+(\d+)", t) or re.search(r"^\s*TOTAL\s+(\d+)", t, re.M)
    return int(m.group(1)) if m else -1


def abstuerze(pakete):
    t = adb("logcat", "-d", "-b", "crash", check=False) + adb("logcat", "-d", "-s", "ActivityManager:E", check=False)
    zeilen = []
    anr = False
    for z in t.splitlines():
        if any(p in z for p in pakete) and ("FATAL" in z or "ANR in" in z or "Process:" in z or "crash" in z.lower()):
            zeilen.append(z.strip())
            anr = "ANR in" in z
        elif anr and "Reason:" in z:
            # Grund des ANR (z. B. „Input dispatching timed out … Waited 5001ms for MotionEvent“) – zur Fehlersuche.
            zeilen[-1] += " – " + z.split("Reason:", 1)[1].strip()
            anr = False
    return zeilen


def vorne():
    t = sh("dumpsys activity activities")
    m = re.search(r"(?:topResumedActivity|mResumedActivity|ResumedActivity)[^\n]*?\{[^}]*?\s([\w.]+)/", t)
    return m.group(1) if m else ""


def lies_datei(paket, pfad):
    return sh(f"run-as {paket} cat {pfad}")


# --------------------------------------------------------------------------- Bildschirm

def bildschirmfoto():
    """Rohes Bildschirmfoto → (breite, höhe, RGBA-Bytes). Kopfgröße ergibt sich aus der Länge.
    Unter voller 3D-Last im Emulator kommt das Bild manchmal abgeschnitten oder gar nicht – dann neu versuchen."""
    grund = ""
    for versuch in range(4):
        try:
            roh = adb("exec-out", "screencap", binaer=True, timeout=120)
        except (subprocess.TimeoutExpired, RuntimeError) as f:
            grund = f"{type(f).__name__}"
            warte(3)
            continue
        w = int.from_bytes(roh[0:4], "little")
        h = int.from_bytes(roh[4:8], "little")
        kopf = len(roh) - w * h * 4
        if w > 0 and h > 0 and 12 <= kopf <= 32:
            return w, h, roh[kopf:]
        grund = f"{len(roh)} Bytes, {w}x{h}"
        warte(3)
    raise RuntimeError(f"Bildschirmfoto unlesbar ({grund})")


def mische(farbe, alpha=1.0, unter=HINTERGRUND):
    r, g, b = (farbe >> 16) & 255, (farbe >> 8) & 255, farbe & 255
    return tuple(round(alpha * c + (1 - alpha) * u) for c, u in zip((r, g, b), unter))


def farb_treffer(bild, farben, toleranz=6, schritt=3):
    """Ein Durchgang über das Bild: für jede Farbe die Liste der passenden Pixel (jedes `schritt`-te)."""
    w, h, px = bild
    treffer = [[] for _ in farben]
    hr, hg, hb = HINTERGRUND
    for y in range(0, h, schritt):
        zeile = y * w * 4
        for x in range(0, w, schritt):
            i = zeile + x * 4
            r, g, b = px[i], px[i + 1], px[i + 2]
            if r == hr and g == hg and b == hb:
                continue
            for k, (fr, fg, fb) in enumerate(farben):
                if abs(r - fr) <= toleranz and abs(g - fg) <= toleranz and abs(b - fb) <= toleranz:
                    treffer[k].append((x, y))
                    break
    return treffer


def finde_farbe(bild, rgb, toleranz=6, schritt=3, min_pixel=2000):
    """Mittelpunkt (Median) einer größeren Fläche in dieser Farbe → (x, y, anzahl) oder None."""
    t = farb_treffer(bild, [rgb], toleranz, schritt)[0]
    if len(t) * schritt * schritt < min_pixel:
        return None
    return int(statistics.median(p[0] for p in t)), int(statistics.median(p[1] for p in t)), len(t)


def tippe(x, y):
    sh(f"input tap {x} {y}")


# --------------------------------------------------------------------------- Oberfläche (uiautomator)

def ui_knoten():
    """Bedienelemente auf dem Bildschirm (uiautomator). Unter Volllast meldet uiautomator manchmal einen Fehler
    (z. B. „could not get idle state“) oder hängt – dann bis zu viermal neu versuchen und den Grund ausgeben."""
    grund = ""
    for versuch in range(4):
        try:
            sh("rm -f /sdcard/ui.xml")
            grund = sh("uiautomator dump /sdcard/ui.xml", timeout=90).strip()
            t = sh("cat /sdcard/ui.xml")
        except subprocess.TimeoutExpired:
            grund, t = "uiautomator antwortet nicht (90 s)", ""
        if "<hierarchy" in t:
            try:
                return ET.fromstring(t[t.index("<?xml"):] if "<?xml" in t else t).iter("node")
            except ET.ParseError:
                grund = "ui.xml unvollständig"
        warte(2 + versuch * 2)
    print(f"uiautomator: keine Bedienelemente lesbar ({grund[:200]}) – vorne: {vorne()}", flush=True)
    return iter(())


def ui_texte():
    return [n.get("text", "") for n in ui_knoten() if n.get("text")]


def mitte(bounds):
    a = [int(v) for v in re.findall(r"\d+", bounds)]
    return (a[0] + a[2]) // 2, (a[1] + a[3]) // 2


def wische_hoch():
    sh("input swipe 540 1700 540 700 400")
    warte(1)


def ganz_nach_oben():
    for _ in range(8):
        sh("input swipe 540 600 540 1900 150")
    warte(1)


def finde_text(muster, wischen=8):
    """Sucht einen Text (Regex) auf dem Bildschirm, wischt dabei nach unten weiter. → (text, x, y) oder None."""
    rx = re.compile(muster)
    for i in range(wischen + 1):
        for n in ui_knoten():
            t = n.get("text", "")
            if t and rx.search(t):
                x, y = mitte(n.get("bounds"))
                return t, x, y
        if i < wischen:
            wische_hoch()
    return None


def alle_texte(wischen=8):
    gesehen = []
    for i in range(wischen + 1):
        for t in ui_texte():
            if t not in gesehen:
                gesehen.append(t)
        if i < wischen:
            wische_hoch()
    return gesehen


# --------------------------------------------------------------------------- Bericht

class Bericht:
    def __init__(self, titel):
        self.titel = titel
        self.pruefungen = []   # (ok, name, detail)
        self.notizen = []
        self.tabelle = []
        self.kopf = []
        self.abschnitte = []   # (titel, kopf, zeilen)

    def pruefe(self, ok, name, detail=""):
        ok = bool(ok)
        self.pruefungen.append((ok, name, detail))
        print(f"{'✅' if ok else '❌'} {name}" + (f" – {detail}" if detail else ""), flush=True)
        return ok

    def notiz(self, text):
        self.notizen.append(text)
        print("ℹ️  " + text, flush=True)

    def text(self):
        z = [f"## {self.titel}", ""]
        n_ok = sum(1 for p in self.pruefungen if p[0])
        z.append(f"**{n_ok} von {len(self.pruefungen)} Prüfungen bestanden** · Langzeit: {MINUTEN:g} min")
        z.append("")
        for ok, name, detail in self.pruefungen:
            z.append(f"- {'✅' if ok else '❌'} {name}" + (f" – {detail}" if detail else ""))
        if self.notizen:
            z += ["", "**Notizen**", ""] + [f"- {n}" for n in self.notizen]
        for titel, kopf, zeilen in self.abschnitte:
            z += ["", f"**{titel}**", "", "| " + " | ".join(kopf) + " |", "|" + "---|" * len(kopf)]
            z += ["| " + " | ".join(str(c) for c in r) + " |" for r in zeilen]
        if self.tabelle:
            z += ["", "**Verlauf**", "", "| " + " | ".join(self.kopf) + " |", "|" + "---|" * len(self.kopf)]
            z += ["| " + " | ".join(str(c) for c in r) + " |" for r in self.tabelle]
        return "\n".join(z) + "\n"

    def speichere(self):
        os.makedirs(OUT, exist_ok=True)
        t = self.text()
        with open(os.path.join(OUT, "bericht.md"), "w", encoding="utf-8") as f:
            f.write(t)
        if os.environ.get("GITHUB_STEP_SUMMARY"):
            with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as f:
                f.write(t + "\n")
        print("\n===== BERICHT =====\n" + t + "===== ENDE =====", flush=True)
        return all(p[0] for p in self.pruefungen)


def sichere_logcat(name):
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, f"logcat-{name}.txt"), "w", encoding="utf-8") as f:
        f.write(adb("logcat", "-d", "-v", "time", check=False, timeout=120))


def bild_speichern(name):
    try:
        png = adb("exec-out", "screencap", "-p", binaer=True, timeout=60)
        os.makedirs(OUT, exist_ok=True)
        with open(os.path.join(OUT, name + ".png"), "wb") as f:
            f.write(png)
    except Exception as ex:  # nur zur Ansicht – darf den Test nicht stoppen
        print("Bildschirmfoto fehlgeschlagen:", ex)


def vorschau_png(breite=480):
    """Kleines PNG vom Bildschirm (für die Diagnose im Job-Protokoll, als Base64)."""
    import base64
    import zlib
    w, h, px = bildschirmfoto()
    f = max(1, w // breite)
    bw, bh = w // f, h // f
    zeilen = bytearray()
    for y in range(bh):
        zeilen.append(0)
        z = y * f * w * 4
        for x in range(bw):
            i = z + x * f * 4
            zeilen += px[i:i + 3]

    def stueck(art, daten):
        return (len(daten).to_bytes(4, "big") + art + daten
                + (zlib.crc32(art + daten) & 0xFFFFFFFF).to_bytes(4, "big"))
    png = (b"\x89PNG\r\n\x1a\n" + stueck(b"IHDR", bw.to_bytes(4, "big") + bh.to_bytes(4, "big") + bytes([8, 2, 0, 0, 0]))
           + stueck(b"IDAT", zlib.compress(bytes(zeilen), 9)) + stueck(b"IEND", b""))
    return w, h, base64.b64encode(png).decode()


def diagnose_beruehrung(name, bild=True):
    """Warum kommt keine Berührung im Spiel an? Fenster, Drehung, Eingabe-Warteschlange und ein kleines Bild
    ins Job-Protokoll schreiben (die Artefakte sind von außen nicht immer abrufbar)."""
    print(f"----- Diagnose {name} -----", flush=True)
    try:
        t = sh("dumpsys window displays")
        print("Fenster/Drehung:", " | ".join(sorted(set(re.findall(
            r"(?:mCurrentFocus|mFocusedApp|mRotation|mCurrentRotation|mLastOrientation|cur)=[^\s,}]+", t)))[:12]))
        t = sh("dumpsys power")
        print("Bildschirm:", " | ".join(re.findall(r"(?:mWakefulness|Display Power: state|mHoldingDisplaySuspendBlocker)=?[^\n]*", t)[:4]))
        t = sh("dumpsys input")
        zeilen = t.splitlines()
        wichtig = re.compile(r"TouchState|TouchedWindow|touchedWindows|RecentQueue|PendingEvent|InboundQueue|Dropp|"
                             r"LastDrop|orientation=|logicalFrame|SurfaceOrientation|ViewportOrientation|"
                             r"MotionEvent\(|name='|frame=\[|touchableRegion|inputConfig|flags=", re.IGNORECASE)
        n = 0
        for z in zeilen:
            if wichtig.search(z):
                print("  " + z.strip()[:230])
                n += 1
                if n >= 140:
                    print("  …")
                    break
        t = sh("dumpsys accessibility")
        print("Bedienungshilfe:", " | ".join(z.strip()[:160] for z in t.splitlines()
              if re.search(r"gesture|Gesture|InputFilter|inputFilter|touch|Touch|motion|Motion", z))[:1500])
        if not bild:
            print("----- Ende Diagnose -----", flush=True)
            return
        w, h, b64 = vorschau_png()
        # Kommt eine Berührung direkt per adb (ohne Bedienungshilfe) im Spiel an?
        vor = (spiel_stats() or {}).get("downs")
        tippe(min(w, h) // 2, min(w, h) // 2)      # liegt im Hoch- wie im Querformat im Spiel
        warte(3)
        print(f"Test-Tipp per adb ins Spiel: DOWN {vor} → {(spiel_stats() or {}).get('downs')}", flush=True)
        print(f"Bildschirmfoto {w}x{h}, verkleinert:")
        print(f"----- BILD {name} -----")
        for i in range(0, len(b64), 200):
            print(b64[i:i + 200])
        print("----- BILD ENDE -----", flush=True)
    except Exception as ex:   # Diagnose darf den Test nie stoppen
        print("Diagnose fehlgeschlagen:", ex, flush=True)
    print("----- Ende Diagnose -----", flush=True)


# =========================================================================== Nova Lauf

GRUEN = mische(0x2E7D32)
ROT = mische(0xC62828)


def stats(paket):
    """files/stats.json der Spiel-Attrappe (Berührungen und Bilder). Unter Volllast schlägt das Lesen manchmal fehl
    (run-as antwortet nicht rechtzeitig) – dann bis zu dreimal neu versuchen."""
    for versuch in range(3):
        t = lies_datei(paket, "files/stats.json").strip()
        try:
            d = json.loads(t)
            if isinstance(d, dict) and "bilder" in d:
                return d
        except ValueError:
            pass
        warte(1.5)
    return None


def spiel_stats():
    return stats(ROBLOX)


def fps_zwischen(a, b):
    """FPS, Anteil Ruckler und Bildzeit, unter der 95 % der Bilder liegen – zwischen zwei stats.json-Ständen."""
    if not a or not b:
        return None
    n = b["bilder"] - a["bilder"]
    ms = b["bildZeitMs"] - a["bildZeitMs"]
    if n <= 0 or ms <= 0:
        return None
    h = [y - x for x, y in zip(a["histo"], b["histo"])]
    ziel, summe, p95 = 0.95 * sum(h), 0, 100
    for i, c in enumerate(h):
        summe += c
        if summe >= ziel:
            p95 = i + 1
            break
    return {"fps": n * 1000 / ms, "ruckler": (b["ruckler"] - a["ruckler"]) * 100 / n,
            "grob": b["grobeRuckler"] - a["grobeRuckler"], "p95": p95, "bilder": n}


def spiel_protokoll(paket, a, b):
    """Warum ließen sich die FPS nicht messen? Stand der Attrappe und was Android über sie protokolliert hat."""
    print(f"----- Spiel {paket}: stats vorher bilder={a and a.get('bilder')}, nachher bilder={b and b.get('bilder')}, "
          f"PID jetzt {pid(paket) or '–'}, vorne {vorne()}", flush=True)
    t = adb("logcat", "-d", "-v", "time", "-b", "main,system,crash", check=False, timeout=120)
    zeilen = [z for z in t.splitlines() if paket in z and re.search(r"ANR|[Kk]ill|died|crash|FATAL|Force|Start proc|not responding", z)]
    print("\n".join(zeilen[-30:]) or "(nichts im Protokoll)")
    print("----- Ende Spiel-Protokoll -----", flush=True)


def fps_text(f):
    if not f:
        return "–"
    return (f"{f['fps']:.1f} FPS, {f['ruckler']:.1f} % Ruckler (> 25 ms), {f['grob']} grobe (> 50 ms), "
            f"95 % der Bilder ≤ {f['p95']} ms")


def miss_fps(paket, sek, foto_alle=0):
    """FPS des Spiels über `sek` Sekunden (gemessen im Render-Thread der Attrappe).
    foto_alle: so oft ein Bildschirmfoto wie später im Test, damit der Vergleich fair ist."""
    a = stats(paket)
    ende = time.time() + sek
    while time.time() < ende:
        warte(min(foto_alle or sek, max(0.5, ende - time.time())))
        if foto_alle and time.time() < ende:
            bildschirmfoto()
    return fps_zwischen(a, stats(paket)), None


def cpu_ticks(p):
    """Verbrauchte Rechenzeit eines Prozesses in 1/100 s (utime + stime aus /proc/PID/stat)."""
    t = sh(f"cat /proc/{p}/stat")
    try:
        teile = t[t.rindex(")") + 2:].split()
        return int(teile[11]) + int(teile[12])
    except (ValueError, IndexError):
        return None


GRAFIK_THREADS = re.compile(r"RenderThread|hwui|swiftshader|marl|gralloc|GPU|vulkan|EGL|GLThread",
                            re.IGNORECASE)


def cpu_threads(p):
    """Rechenzeit je Thread-Name (1/100 s). Im Emulator gibt es keine Grafikkarte: Zeichnen (RenderThread,
    SwiftShader) läuft dort über den Prozessor – auf einem echten Handy macht das die GPU."""
    t = sh(f'for f in /proc/{p}/task/*/stat; do cat "$f"; echo; done')
    werte = {}
    for z in t.splitlines():
        if "(" not in z or ")" not in z:
            continue
        name = z[z.index("(") + 1:z.rindex(")")]
        teile = z[z.rindex(")") + 2:].split()
        try:
            werte[name] = werte.get(name, 0) + int(teile[11]) + int(teile[12])
        except (ValueError, IndexError):
            pass
    return werte


def cpu_aufteilung(vorher, nachher, sek):
    """→ (gesamt %, davon Zeichnen %, die 4 teuersten Threads als Text)."""
    if not vorher or not nachher or sek <= 0:
        return None, None, ""
    diff = {n: nachher.get(n, 0) - vorher.get(n, 0) for n in nachher}
    diff = {n: d for n, d in diff.items() if d > 0}
    gesamt = sum(diff.values()) / sek
    grafik = sum(d for n, d in diff.items() if GRAFIK_THREADS.search(n)) / sek
    top = ", ".join(f"{n} {d / sek:.1f} %" for n, d in sorted(diff.items(), key=lambda x: -x[1])[:4])
    return gesamt, grafik, top


def pruefe_speicher(b, werte):
    """Kein Speicherleck: nach dem Einlaufen (erstes Viertel) darf der Speicher kaum noch wachsen."""
    g = [v for v in werte if v > 0]
    if len(g) < 3:
        return
    basis = g[max(1, len(g) // 4)]
    zuwachs = g[-1] - basis
    b.pruefe(zuwachs < 4 * 1024 or zuwachs < 0.15 * basis, "Speicher bleibt stabil (kein Speicherleck)",
             f"Start {g[0] / 1024:.1f} MB, eingelaufen {basis / 1024:.1f} MB, Ende {g[-1] / 1024:.1f} MB "
             f"(höchstens {max(g) / 1024:.1f})")


def vergleiche_fps(b, app, ohne, mit, cpu):
    """cpu = (gesamt %, davon Zeichnen %, Text) aus cpu_aufteilung."""
    b.pruefe(ohne and mit and mit["fps"] >= 0.9 * ohne["fps"], f"{app} kostet kaum FPS",
             f"Spiel ohne {app}: {ohne['fps']:.1f} FPS → mit: {mit['fps']:.1f} FPS "
             f"({(mit['fps'] / ohne['fps'] - 1) * 100:+.1f} %)" if ohne and mit else "nicht messbar")
    if ohne and mit:
        b.pruefe(mit["ruckler"] <= ohne["ruckler"] + 3, f"{app} macht das Spiel nicht ruckeliger",
                 f"Ruckler ohne: {ohne['ruckler']:.1f} % → mit: {mit['ruckler']:.1f} %")
    gesamt, grafik, top = cpu
    if gesamt is None:
        b.pruefe(False, f"{app} braucht wenig Rechenzeit", "nicht messbar")
        return
    eigen = gesamt - grafik
    # Bewertet wird die Rechenzeit der App selbst. Das Zeichnen von Knopf/Pille läuft im Emulator ohne
    # Grafikkarte über den Prozessor (SwiftShader) – auf dem Pixel macht das die GPU nebenbei.
    b.pruefe(eigen < 5, f"{app} braucht wenig Rechenzeit",
             f"{eigen:.1f} % eines Prozessorkerns für die App selbst; dazu {grafik:.1f} % fürs Zeichnen "
             f"(im Emulator per Software statt Grafikkarte), zusammen {gesamt:.1f} %")
    b.notiz(f"{app} – Rechenzeit je Thread: {top}")


def warte_bis_unten(sek):
    """Unter Volllast kann der erste Druck abgebrochen und kurz danach neu angesetzt werden – bis zu sek warten."""
    ende = time.time() + sek
    s = {}
    while time.time() < ende:
        warte(2)
        s = spiel_stats() or {}
        if s.get("unten") is True:
            break
    return s


def farben_bei(stelle, r=12):
    """Häufigste Farben rund um eine Stelle im Bildschirmfoto (zur Fehlersuche im Bericht)."""
    try:
        w, h, daten = bildschirmfoto()
    except (RuntimeError, subprocess.SubprocessError):
        return "kein Bild"
    if not stelle:
        return "Stelle unbekannt"
    zaehler = {}
    for y in range(max(0, stelle[1] - r), min(h, stelle[1] + r)):
        for x in range(max(0, stelle[0] - r), min(w, stelle[0] + r)):
            i = (y * w + x) * 4
            f = "#%02x%02x%02x" % tuple(daten[i:i + 3])
            zaehler[f] = zaehler.get(f, 0) + 1
    return ", ".join(f"{f} ×{n}" for f, n in sorted(zaehler.items(), key=lambda x: -x[1])[:4])


def lauf_protokoll(b):
    """Was Nova Lauf selbst protokolliert hat (Start, Stopp, Gesten). Bei Fehlern kommt es ins Job-Protokoll."""
    zeilen = adb("logcat", "-d", "-v", "time", "-s", "NovaLauf:*", check=False, timeout=60).splitlines()
    zeilen = [z for z in zeilen if "NovaLauf" in z]
    verloren = sum("ohne Rückmeldung" in z for z in zeilen)
    abgebrochen = sum("abgebrochen" in z for z in zeilen)
    b.notiz(f"Protokoll von Nova Lauf: {len(zeilen)} Zeilen, {verloren} verlorene Gesten neu angesetzt, "
            f"{abgebrochen} abgebrochene Gesten")
    if not all(p[0] for p in b.pruefungen):
        print("----- Protokoll Nova Lauf (Anfang und Ende) -----")
        print("\n".join(zeilen[:40] + (["…"] if len(zeilen) > 100 else []) + zeilen[max(40, len(zeilen) - 60):]))
        print("----- Ende Protokoll -----", flush=True)
        system_ereignisse()


def system_ereignisse():
    """Was Android mit Apps gemacht hat (ANR, beendet, neu gestartet, nach vorne geholt) – die letzten 40 Einträge.
    Zeigt z. B., ob der Startbildschirm im Hintergrund hing und neu gestartet wurde."""
    t = adb("logcat", "-d", "-v", "time", "-b", "events", check=False, timeout=60)
    tags = ("am_anr", "am_kill", "am_proc_died", "am_proc_start", "wm_set_resumed_activity", "am_crash")
    zeilen = [z for z in t.splitlines() if any(f"/{g}(" in z for g in tags)]
    print("----- Android-Ereignisse (ANR, beendet, gestartet, vorne) -----")
    print("\n".join(zeilen[-40:]) or "(keine)")
    print("----- Ende Ereignisse -----", flush=True)


def lauf_knopf(farbe, versuche=10):
    for _ in range(versuche):
        f = finde_farbe(bildschirmfoto(), farbe)
        if f:
            return f
        warte(1.5)
    return None


def gebunden():
    """Ist der Bedienungshilfe-Dienst von Nova Lauf wirklich verbunden (nicht nur eingetragen)?"""
    t = sh("dumpsys accessibility")
    zeilen = [z for z in t.splitlines() if "Bound services" in z]
    if not zeilen:                      # anderes Ausgabeformat: dann reicht der Eintrag
        return LAUF in t
    return any(LAUF in z or "Nova Lauf" in z or "LaufDienst" in z for z in zeilen)


def bedienungshilfe_an(b):
    """Bedienungshilfe einschalten. Direkt nach der Installation kennt Android den Dienst manchmal noch nicht –
    dann aus- und wieder einschalten, bis er verbunden ist."""
    dienst = f"{LAUF}/{LAUF}.LaufDienst"
    for versuch in range(1, 4):
        sh("settings put secure accessibility_enabled 0")
        sh("settings delete secure enabled_accessibility_services")
        warte(2)
        sh(f"settings put secure enabled_accessibility_services {dienst}")
        sh("settings put secure accessibility_enabled 1")
        for _ in range(15):
            warte(2)
            if gebunden():
                if versuch > 1:
                    b.notiz(f"Bedienungshilfe erst beim {versuch}. Versuch verbunden")
                return True
        t = sh("dumpsys accessibility")
        print("dumpsys accessibility (Auszug):", "\n".join(z for z in t.splitlines()
              if "services" in z.lower() or LAUF in z)[:1500], flush=True)
    return False


def starte_attrappe(paket, grafik=None, aufloesung=0, fps=0, neu=False):
    """Spiel-Attrappe (Roblox- oder Fortnite-Paket) starten – optional mit Grafik-Einstellungen wie in Fortnite
    (niedrig/mittel/hoch/episch, 3D-Auflösung in %, FPS-Limit). Die Attrappe merkt sie sich wie ein Spiel."""
    extra = ""
    if grafik:
        extra = f" --es grafik {grafik} --ei aufloesung {aufloesung} --ei fps {fps}"
    sh(f"am start {'-S ' if neu else ''}-W -n {paket}/{SPIEL_ACTIVITY}{extra}", timeout=90)
    warte(3)


def szene_sichtbar():
    """Anteil der Bildpunkte unterhalb des HUD-Streifens, die nicht leerer Hintergrund sind, und Zahl der Farbtöne."""
    w, h, px = bildschirmfoto()
    anders, farben, n = 0, set(), 0
    for y in range(int(h * 0.3), h, 9):
        for x in range(0, w, 9):
            i = (y * w + x) * 4
            rgb = (px[i], px[i + 1], px[i + 2])
            n += 1
            if rgb != HINTERGRUND:
                anders += 1
                farben.add((rgb[0] // 8, rgb[1] // 8, rgb[2] // 8))
    return anders / max(1, n), len(farben)


def grafik_vergleich(b, paket):
    """Wie Fortnite: dieselbe Szene auf Niedrig, Mittel, Hoch und Episch – wie viele FPS schafft sie jeweils?"""
    ergebnis = {}
    zeilen = []
    for stufe in ("niedrig", "mittel", "hoch", "episch"):
        starte_attrappe(paket, grafik=stufe, neu=True)
        warte(8)                                   # Laden + Aufwärmen
        f, _ = miss_fps(paket, 30)
        s = stats(paket) or {}
        ergebnis[stufe] = (f, s)
        zeilen.append([stufe.capitalize(), f"{s.get('aufloesung', '?')} %", s.get("drawCalls", "?"),
                       f"{s.get('dreiecke', 0):,}".replace(",", "."), f"{f['fps']:.1f}" if f else "–",
                       f"{f['ruckler']:.1f} %" if f else "–", f"{f['p95']} ms" if f else "–"])
        print(f"Grafik {stufe}: {fps_text(f)} · {s.get('drawCalls')} Draw-Calls, {s.get('dreiecke')} Dreiecke, "
              f"GL-Fehler: {s.get('glFehler')!r}", flush=True)
        if stufe == "episch":
            anteil, toene = szene_sichtbar()
            b.pruefe(anteil > 0.6 and toene > 20, "3D-Szene ist auf dem Bildschirm zu sehen",
                     f"{anteil * 100:.0f} % der Fläche bemalt, {toene} Farbtöne")
            bild_speichern("spiel-episch")
    b.abschnitte.append(("FPS je Grafik-Stufe (wie die Voreinstellungen in Fortnite)",
                         ["Grafik", "3D-Auflösung", "Draw-Calls/Bild", "Dreiecke/Bild", "FPS", "Ruckler",
                          "95 % der Bilder ≤"], zeilen))
    fehler = {k: v[1].get("glFehler") for k, v in ergebnis.items() if v[1].get("glFehler") or not v[1].get("drawCalls")}
    b.pruefe(not fehler, "3D-Szene läuft auf allen vier Grafik-Stufen ohne GL-Fehler",
             "; ".join(f"{k}: {v or 'zeichnet nicht'}" for k, v in fehler.items()))
    fn, fe = ergebnis["niedrig"][0], ergebnis["episch"][0]
    b.pruefe(fn and fe and fn["fps"] > 1.2 * fe["fps"], "Grafik runterstellen bringt mehr FPS (Niedrig statt Episch)",
             f"Niedrig {fn['fps']:.1f} FPS, Episch {fe['fps']:.1f} FPS (×{fn['fps'] / fe['fps']:.1f})"
             if fn and fe else "nicht messbar")

    # FPS-Limit wie im Spiel: 30 FPS einstellen
    starte_attrappe(paket, grafik="niedrig", fps=30, neu=True)
    warte(8)
    f30, _ = miss_fps(paket, 25)
    if fn and fn["fps"] > 33:
        b.pruefe(f30 and 25 <= f30["fps"] <= 31.5, "FPS-Limit 30 wird eingehalten", fps_text(f30))
    else:
        b.notiz(f"FPS-Limit 30 nicht prüfbar – schon Niedrig schafft hier nur {fn['fps']:.1f} FPS" if fn
                else "FPS-Limit nicht prüfbar")
    return ergebnis


def test_lauf():
    b = Bericht("Nova Lauf – Langzeit-Test im Emulator")
    adb("logcat", "-G", "16M", check=False)     # großer Puffer: das Protokoll von Nova Lauf soll ganz drin bleiben
    adb("logcat", "-c", check=False)
    wach_halten()
    installiere("lauf.apk", "-g")
    installiere("roblox-attrappe.apk", "-g")

    # Einstellungen vorgeben (wie nach dem Einrichten in der App): Joystick bei 25 % / 70 %,
    # 90 dp nach vorne, alle 2 Minuten kurz loslassen (AFK-Schutz), Knopf oben links.
    prefs = ("<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<map>\n"
             '    <float name="zielX" value="0.25" />\n    <float name="zielY" value="0.7" />\n'
             '    <int name="wegDp" value="90" />\n    <int name="afk" value="2" />\n'
             '    <boolean name="nurRoblox" value="true" />\n'
             '    <int name="knopfX" value="600" />\n    <int name="knopfY" value="40" />\n</map>\n')
    with open("/tmp/lauf.xml", "w") as f:
        f.write(prefs)
    adb("push", "/tmp/lauf.xml", "/data/local/tmp/lauf.xml")
    sh(f"cat /data/local/tmp/lauf.xml | run-as {LAUF} sh -c 'mkdir -p shared_prefs && cat > shared_prefs/lauf.xml'")
    b.pruefe('name="afk" value="2"' in lies_datei(LAUF, "shared_prefs/lauf.xml"), "Einstellungen gesetzt (AFK alle 2 min)")

    b.pruefe(bedienungshilfe_an(b), "Bedienungshilfe „Nova Lauf“ ist verbunden")

    starte_attrappe(ROBLOX, grafik="mittel", neu=True)   # Roblox ist leichter als Fortnite → „Mittel“
    b.pruefe(vorne() == ROBLOX, "Roblox-Attrappe ist vorne", vorne())
    knopf = lauf_knopf(GRUEN)
    if knopf is None:
        # Knopf fehlt: Dienst einmal neu verbinden und das Spiel neu öffnen.
        b.notiz("Knopf beim ersten Öffnen nicht da – Bedienungshilfe neu verbunden")
        sh("input keyevent KEYCODE_HOME")
        bedienungshilfe_an(b)
        starte_attrappe(ROBLOX)
        knopf = lauf_knopf(GRUEN)
    bild_speichern("lauf-1-knopf")
    if not b.pruefe(knopf is not None, "Grüner W-Knopf erscheint über „Roblox“",
                    f"bei {knopf[0]},{knopf[1]}" if knopf else "nicht gefunden"):
        lauf_protokoll(b)
        sichere_logcat("lauf")
        return b.speichere()

    # ---------------------------------------------------------------- FPS ohne Halten
    p_start = pid(LAUF)
    c0, t_c0 = cpu_ticks(p_start), time.time()
    warte(5)
    ohne, ohne_gfx = miss_fps(ROBLOX, 45)
    s = spiel_stats() or {}
    b.pruefe(ohne and ohne["fps"] > 0 and not s.get("glFehler"), "Roblox-Attrappe rendert 3D (Grafik Mittel)",
             f"{fps_text(ohne)}; {s.get('drawCalls')} Draw-Calls, {s.get('dreiecke')} Dreiecke pro Bild"
             + (f"; GL-Fehler: {s.get('glFehler')}" if s.get("glFehler") else ""))
    b.notiz(f"Spiel ohne Nova Lauf: {fps_text(ohne)}")
    c1 = cpu_ticks(p_start)
    if c0 is not None and c1 is not None:
        b.notiz(f"Nova Lauf im Leerlauf (Knopf sichtbar, nichts gedrückt): {(c1 - c0) / (time.time() - t_c0):.1f} % CPU")

    # ---------------------------------------------------------------- Start
    if systemdialog():
        schliesse_systemdialog(b, ROBLOX)
        knopf = lauf_knopf(GRUEN) or knopf
    tippe(knopf[0], knopf[1])
    warte(4)
    s = spiel_stats() or {}
    if not b.pruefe(s.get("unten") is True and s.get("downs") == 1, "W gedrückt: Finger liegt auf dem Joystick",
                    f"DOWN {s.get('downs')}, unten={s.get('unten')}"):
        diagnose_beruehrung("erster Start")
    else:
        diagnose_beruehrung("erster Start (klappt – zum Vergleich)", bild=False)
    b.pruefe(s.get("schubY", 0) < -100, "Joystick wird nach vorne geschoben",
             f"{s.get('schubY')} px nach oben (Start {s.get('ersteX')},{s.get('ersteY')})")
    b.pruefe(lauf_knopf(ROT, 3) is not None, "Knopf wird rot (läuft)")
    bild_speichern("lauf-2-laeuft")

    # ---------------------------------------------------------------- Langzeit
    pss_werte = [pss_kb(LAUF)]
    s_start = s_vorher = spiel_stats()
    c_start = cpu_threads(p_start)
    t0 = time.time()
    ende = t0 + MINUTEN * 60
    b.kopf = ["Minute", "Finger unten", "DOWN", "UP", "CANCEL", "Größte Lücke", "Gedrückt", "FPS", "Ruckler",
              "Speicher (MB)"]
    while time.time() < ende:
        warte(min(60, max(1, ende - time.time())))
        s = spiel_stats() or {}
        m = pss_kb(LAUF)
        pss_werte.append(m)
        f = fps_zwischen(s_vorher, s)
        s_vorher = s
        anteil = s.get("untenMs", 0) / max(1, s.get("laufzeitMs", 1) - s.get("ersterDownMs", 0))
        b.tabelle.append([round((time.time() - t0) / 60, 1), "ja" if s.get("unten") else "NEIN", s.get("downs"),
                          s.get("ups"), s.get("cancels"), f"{s.get('maxLueckeMs')} ms", f"{anteil * 100:.1f} %",
                          f"{f['fps']:.1f}" if f else "–", f"{f['ruckler']:.1f} %" if f else "–", f"{m / 1024:.1f}"])
        print(f"[{(time.time() - t0) / 60:5.1f} min] {json.dumps({k: v for k, v in s.items() if k != 'verlauf'})} pss={m}",
              flush=True)
        dialog = systemdialog()
        if dialog:   # nur notieren – ein Tipp zum Schließen würde Nova Laufs gehaltenen Finger stören
            b.notiz(f"Minute {(time.time() - t0) / 60:.1f}: Android-Fenster „{dialog}“ liegt über dem Spiel")

    s = spiel_stats() or {}
    cpu = cpu_aufteilung(c_start, cpu_threads(p_start), time.time() - t0)
    mit = fps_zwischen(s_start, s)
    b.notiz(f"Spiel, während Nova Lauf {MINUTEN:g} min den Joystick hält: {fps_text(mit)}")
    vergleiche_fps(b, "Nova Lauf", ohne, mit, cpu)
    sek = (s.get("laufzeitMs", 0) - s.get("ersterDownMs", 0)) / 1000
    erwartet = 1 + int(sek // 120.5)
    anteil = s.get("untenMs", 0) / max(1, sek * 1000)
    b.pruefe(abs(s.get("downs", 0) - erwartet) <= 2, "AFK-Schutz: alle 2 Minuten kurz losgelassen und neu gedrückt",
             f"{s.get('downs')} mal gedrückt in {sek / 60:.1f} min (erwartet ≈ {erwartet})")
    b.pruefe(anteil >= 0.97, "Joystick fast durchgehend gehalten", f"{anteil * 100:.2f} % der Zeit")
    # Zwischen zwei Halte-Stücken bleibt der Finger unten – eine Lücke heißt nur „kurz keine Bewegung gemeldet“.
    # Im Emulator ohne Grafikchip rechnet die 3D-Szene alle Prozessorkerne voll, dann kommen die Stücke später.
    b.pruefe(s.get("maxLueckeMs", 99999) <= 5000, "Keine Aussetzer beim Halten (Finger bleibt unten)",
             f"größte Lücke zwischen Berührungs-Ereignissen: {s.get('maxLueckeMs')} ms bei voll ausgelastetem "
             f"Emulator (beim Spiel angekommen: {s.get('maxAnkunftLueckeMs')} ms)")
    b.pruefe(s.get("cancels", 99) <= 3, "Kaum abgebrochene Gesten", f"{s.get('cancels')} CANCEL")
    b.pruefe(s.get("zweitfinger", 0) == 0, "Nie ein zweiter Finger", f"{s.get('zweitfinger')}")
    b.pruefe(s.get("unten") is True, "Nach der Langzeit-Phase immer noch gedrückt")
    pruefe_speicher(b, pss_werte)
    b.pruefe(pid(LAUF) == p_start and p_start != "", "Nova Lauf lief ohne Neustart durch", f"PID {p_start}")

    # ---------------------------------------------------------------- Stopp
    knopf = lauf_knopf(ROT, 3)
    if b.pruefe(knopf is not None, "Roter Stopp-Knopf gefunden"):
        tippe(knopf[0], knopf[1])
        warte(3)
        vor = spiel_stats() or {}
        warte(5)
        nach = spiel_stats() or {}
        b.pruefe(nach.get("unten") is False, "Stopp: Finger losgelassen", f"unten={nach.get('unten')}")
        b.pruefe(nach.get("downs") == vor.get("downs"), "Stopp: drückt danach nicht mehr", f"DOWN {vor.get('downs')} → {nach.get('downs')}")
        rot_stelle = knopf
        knopf = lauf_knopf(GRUEN, 8)
        if not b.pruefe(knopf is not None, "Knopf wieder grün", f"bei {knopf[0]},{knopf[1]}" if knopf else
                        f"an der Knopf-Stelle zu sehen: {farben_bei(rot_stelle)}"):
            knopf = rot_stelle          # der Knopf bleibt an seinem Platz – App-Wechsel trotzdem prüfen
    bild_speichern("lauf-3-gestoppt")

    # ---------------------------------------------------------------- App-Wechsel
    if knopf:
        if systemdialog():
            schliesse_systemdialog(b, ROBLOX)
            knopf = lauf_knopf(GRUEN) or knopf
        tippe(knopf[0], knopf[1])
        s1 = warte_bis_unten(15)
        if not b.pruefe(s1.get("unten") is True, "Zweiter Start klappt", f"DOWN {s1.get('downs')}"):
            diagnose_beruehrung("zweiter Start")
        sh("input keyevent KEYCODE_HOME")
        warte(4)
        b.pruefe(lauf_knopf(GRUEN, 1) is None and lauf_knopf(ROT, 1) is None,
                 "Auf dem Startbildschirm ist der Knopf weg")
        starte_attrappe(ROBLOX)
        warte(5)
        s2 = spiel_stats() or {}
        b.pruefe(s2.get("unten") is False and s2.get("downs") == s1.get("downs"),
                 "App gewechselt → hört sicher auf und drückt nicht von selbst weiter",
                 f"DOWN {s1.get('downs')} → {s2.get('downs')}, unten={s2.get('unten')}")
        b.pruefe(lauf_knopf(GRUEN, 3) is not None, "Zurück in „Roblox“: grüner Knopf wieder da")

    fehler = abstuerze([LAUF, ROBLOX])
    b.pruefe(not fehler, "Kein Absturz / ANR", "; ".join(fehler[:3]))
    lauf_protokoll(b)
    sichere_logcat("lauf")
    return b.speichere()


# =========================================================================== Nova Leistung

STUFEN = ["kühl", "warm", "zu warm", "heiß"]
PILLE = [mische(c, 0.9) for c in (0x2E7D32, 0xF9A825, 0xEF6C00, 0xC62828)]


def pillen_stufe():
    """Welche Farbe hat die Hitze-Pille gerade? 0 = grün … 3 = rot, -1 = keine Pille gefunden."""
    treffer = farb_treffer(bildschirmfoto(), PILLE, toleranz=8, schritt=3)
    n = [len(t) * 9 for t in treffer]
    beste = max(range(len(n)), key=lambda i: n[i])
    return beste if n[beste] >= 1500 else -1


def notiz_text():
    """Text der Benachrichtigung von Nova Leistung (z. B. „44 °C · zu warm – FPS sinken“)."""
    for teil in sh("dumpsys notification --noredact").split("NotificationRecord("):
        if f"pkg={LEISTUNG}" in teil:
            m = re.search(r"android\.text=\w+ \((.*)\)\s*$", teil, re.M)
            if m:
                return m.group(1)
    return ""


def dienst_laeuft():
    t = sh(f"dumpsys activity services {LEISTUNG}")
    return "HitzeDienst" in t, "isForeground=true" in t


def max_hz():
    """Höchste Bildwiederholrate, die das Display kann (aus dumpsys display)."""
    werte = [float(x) for z in sh("dumpsys display").splitlines() if "upportedModes" in z
             for x in re.findall(r"fps=([\d.]+)", z)]
    return max(werte) if werte else 60.0


def setze_temp(grad):
    sh(f"dumpsys battery set temp {round(grad * 10)}")


def test_leistung():
    b = Bericht("Nova Leistung – Langzeit-Test im Emulator")
    adb("logcat", "-G", "16M", check=False)     # großer Puffer: was mit dem Spiel passiert, soll ganz drin bleiben
    adb("logcat", "-c", check=False)
    wach_halten()
    installiere("leistung.apk", "-g")
    installiere("fortnite-attrappe.apk", "-g")
    sh(f"appops set {LEISTUNG} SYSTEM_ALERT_WINDOW allow")
    sh(f"pm grant {LEISTUNG} android.permission.POST_NOTIFICATIONS")
    sh("dumpsys battery unplug")
    sh("dumpsys battery set status 3")
    sh("dumpsys battery set level 80")
    setze_temp(33)
    sh("cmd thermalservice override-status 0")

    # ---------------------------------------------------------------- FPS des Spiels ohne Hitze-Anzeige
    grafik_vergleich(b, FORTNITE)
    # Für die lange Runde: „Hoch“ (wird gemerkt – Nova Leistung startet das Spiel später ganz normal).
    starte_attrappe(FORTNITE, grafik="hoch", neu=True)
    warte(8)
    foto_alle = max(20, MINUTEN * 60 / 40)
    ohne, ohne_gfx = miss_fps(FORTNITE, 45, foto_alle=foto_alle / 2)
    b.pruefe(ohne and ohne["fps"] > 0, "Fortnite-Attrappe läuft auf „Hoch“ (FPS messbar)", fps_text(ohne))
    b.notiz(f"Spiel ohne Hitze-Anzeige (Grafik Hoch): {fps_text(ohne)}")

    # ---------------------------------------------------------------- Check-Liste
    # Wie beim echten Spielen: Fortnite ist noch zu, wenn man es aus Nova Leistung startet (die Attrappe merkt sich
    # „Hoch“). Lief es pausiert im Hintergrund weiter, zeichnete es beim Zurückholen sofort mit voller Last – im
    # Emulator (Grafik per Software, ~1 FPS) kam Nova Leistung dann nicht mehr zum Zeichnen, Android meldete
    # „reagiert nicht“ (FocusEvent) und beendete die App. Auf einem Handy mit Grafikchip passiert das so nicht.
    sh(f"am force-stop {FORTNITE}")
    sh(f"am start -W -n {LEISTUNG}/.MainActivity", timeout=60)
    warte(4)
    schliesse_systemdialog(b, LEISTUNG)
    bild_speichern("leistung-1-app")
    texte = alle_texte(6)
    if not texte:
        # Nichts lesbar (uiautomator unter Volllast oder App nicht vorne): App nochmal nach vorne holen und neu lesen.
        b.notiz(f"Beim ersten Lesen keine Texte (vorne: {vorne() or '?'}) – zweiter Versuch")
        sh(f"am start -W -n {LEISTUNG}/.MainActivity", timeout=60)
        warte(10)
        texte = alle_texte(6)
    for erwartet, name in (("Energiesparmodus ist aus", "Check: Energiesparmodus aus erkannt"),
                           ("Lädt nicht", "Check: „lädt nicht“ erkannt"),
                           ("Temperatur gut", "Check: Temperatur 33 °C = gut")):
        treffer = [t for t in texte if erwartet in t]
        if not b.pruefe(bool(treffer), name, treffer[0] if treffer else "nicht gefunden") and texte:
            print("Gelesene Texte:", " | ".join(texte[:25]), flush=True)
    b.pruefe(bool(texte) and not any("Fortnite nicht gefunden" in t for t in texte), "Check: Fortnite wird als installiert erkannt",
             "" if texte else "keine Texte lesbar")
    # Die Hz-Zeile gibt es nur auf Handys mit mehr als 60 Hz (z. B. 120 Hz) – sonst gibt es nichts einzustellen.
    hz_zeilen = [t for t in texte if re.search(r"\d+ Hz", t)]
    if max_hz() > 65:
        b.pruefe(bool(hz_zeilen), "Check: Bildschirm-Hz geprüft", hz_zeilen[0] if hz_zeilen else "nicht gefunden")
    else:
        b.pruefe(bool(texte) and not hz_zeilen, "Check: Hz-Zeile auf einem reinen 60-Hz-Bildschirm richtig weggelassen",
                 hz_zeilen[0] if hz_zeilen else "Emulator kann nur 60 Hz" if texte else "keine Texte lesbar")

    # ---------------------------------------------------------------- Spiel starten
    ganz_nach_oben()
    knopf = finde_text(r"Fortnite starten")
    if not b.pruefe(knopf is not None, "Knopf „Fortnite starten“ gefunden"):
        sichere_logcat("leistung")
        return b.speichere()
    tippe(knopf[1], knopf[2])
    warte(6)
    b.pruefe(vorne() == FORTNITE, "Fortnite-Attrappe wurde gestartet", vorne())
    da, fg = dienst_laeuft()
    b.pruefe(da and fg, "Hitze-Anzeige läuft als Vordergrund-Dienst")
    st = pillen_stufe()
    b.pruefe(st == 0, "Pille über dem Spiel zeigt „kühl“ (grün)", STUFEN[st] if st >= 0 else "keine Pille gefunden")
    bild_speichern("leistung-2-pille-kuehl")

    # ---------------------------------------------------------------- Langzeit mit Hitze-Verlauf
    # 0–60 %: 33 → 47 °C, 60–70 %: 47 °C halten, 70–100 %: abkühlen auf 36 °C.
    # 15–25 %: Android meldet „Drosselung mittel“ (Thermal-Status MODERATE), obwohl der Akku noch kühl ist.
    p_start = pid(LEISTUNG)
    s_start = s_vorher = stats(FORTNITE)
    c_start = cpu_threads(p_start)
    t0 = time.time()
    dauer = MINUTEN * 60
    b.kopf = ["Minute", "Akku °C", "Android-Drosselung", "Pille", "Benachrichtigung", "FPS", "Speicher (MB)"]
    gesehen_pille, gesehen_notiz, pss_werte = set(), [], []
    drossel_pille = drossel_notiz = None
    naechste_probe = 0
    status_jetzt = 0
    while True:
        f = (time.time() - t0) / dauer
        if f >= 1:
            break
        grad = 33 + 14 * f / 0.6 if f < 0.6 else 47 if f < 0.7 else 47 - 11 * (f - 0.7) / 0.3
        setze_temp(grad)
        soll = 2 if 0.15 <= f < 0.25 else 0
        if soll != status_jetzt:
            sh(f"cmd thermalservice override-status {soll}")
            status_jetzt = soll
            if soll:
                warte(5)
                drossel_pille, drossel_notiz = pillen_stufe(), notiz_text()
        if time.time() >= naechste_probe:
            naechste_probe = time.time() + foto_alle
            warte(3)   # Dienst misst alle 2 s
            st = pillen_stufe()
            n = notiz_text()
            m = pss_kb(LEISTUNG)
            gesehen_pille.add(st)
            if n and (not gesehen_notiz or gesehen_notiz[-1] != n):
                gesehen_notiz.append(n)
            pss_werte.append(m)
            s = stats(FORTNITE)
            fz = fps_zwischen(s_vorher, s)
            s_vorher = s
            b.tabelle.append([round((time.time() - t0) / 60, 1), f"{grad:.1f}", "mittel" if status_jetzt else "keine",
                              STUFEN[st] if st >= 0 else "–", n, f"{fz['fps']:.1f}" if fz else "–", f"{m / 1024:.1f}"])
            print(f"[{(time.time() - t0) / 60:5.1f} min] {grad:.1f} °C status={status_jetzt} pille={st} notiz={n!r} pss={m} "
                  f"spiel-bilder={s.get('bilder') if s else '?'} spiel-pid={pid(FORTNITE) or '–'} vorne={vorne()}", flush=True)
            if st == 3:
                bild_speichern("leistung-3-pille-heiss")
        warte(10)
    s_ende = stats(FORTNITE)
    cpu = cpu_aufteilung(c_start, cpu_threads(p_start), time.time() - t0)
    lang = fps_zwischen(s_start, s_ende)
    b.notiz(f"Spiel mit Hitze-Anzeige ({MINUTEN:g} min, Grafik Hoch, während der Test laufend Temperatur setzt, "
            f"Speicher und Benachrichtigung abfragt): {fps_text(lang)}")
    # Fair vergleichen: „mit“ genauso messen wie vorher „ohne“ (45 s, gleich viele Bildschirmfotos). In der langen
    # Phase kosten die vielen Abfragen des Tests (dumpsys) im Emulator selbst FPS.
    mit, _ = miss_fps(FORTNITE, 45, foto_alle=foto_alle / 2)
    b.notiz(f"Spiel mit Hitze-Anzeige, 45 s gemessen wie vorher ohne: {fps_text(mit)}")
    vergleiche_fps(b, "Hitze-Anzeige", ohne, mit, cpu)
    if not lang or not mit:
        spiel_protokoll(FORTNITE, s_start, s_ende)
    sh("cmd thermalservice reset")
    setze_temp(36)
    warte(5)

    b.pruefe(drossel_pille is not None and drossel_pille >= 2,
             "Android-Drosselung wird erkannt, auch wenn der Akku noch kühl ist",
             f"Pille: {STUFEN[drossel_pille] if drossel_pille is not None and drossel_pille >= 0 else '–'}, "
             f"Benachrichtigung: {drossel_notiz!r}")
    b.pruefe({0, 3} <= gesehen_pille, "Pille wechselt mit der Hitze die Farbe (grün … rot)",
             ", ".join(STUFEN[s] for s in sorted(gesehen_pille) if s >= 0))
    b.pruefe(any("zu warm" in n or "heiß" in n for n in gesehen_notiz), "Benachrichtigung warnt „zu warm/heiß – FPS sinken“",
             " → ".join(gesehen_notiz[:8]))
    b.pruefe(pillen_stufe() == 0, "Nach dem Abkühlen wieder grün")
    da, fg = dienst_laeuft()
    b.pruefe(da and fg and pid(LEISTUNG) == p_start, "Hitze-Anzeige lief ohne Neustart durch", f"PID {p_start}")
    pruefe_speicher(b, pss_werte)

    runde = lies_datei(LEISTUNG, "shared_prefs/runde.xml")
    m = re.search(r'name="maxGrad" value="([\d.]+)"', runde)
    b.pruefe(m and float(m.group(1)) >= 46.5, "Runde merkt sich die Höchsttemperatur", f"{m.group(1) if m else '–'} °C")
    b.pruefe('name="zuWarmNach"' in runde, "Runde merkt sich, ab wann es zu warm war")

    # ---------------------------------------------------------------- Beenden über die App
    sh(f"am start -W -n {LEISTUNG}/.MainActivity", timeout=60)
    warte(3)
    ganz_nach_oben()
    knopf = finde_text(r"Hitze-Anzeige beenden")
    if b.pruefe(knopf is not None, "Knopf „Hitze-Anzeige beenden“ da"):
        tippe(knopf[1], knopf[2])
        warte(3)
        da, _ = dienst_laeuft()
        b.pruefe(not da, "Hitze-Anzeige beendet")
    ganz_nach_oben()
    bericht = finde_text(r"Zu warm ab Minute")
    b.pruefe(bericht is not None, "Bericht „Letzte Runde“ sagt, ab wann es zu warm war",
             bericht[0].replace("\n", " / ") if bericht else "nicht gefunden")
    bild_speichern("leistung-4-bericht")

    sh("dumpsys battery reset")
    fehler = abstuerze([LEISTUNG, FORTNITE])
    b.pruefe(not fehler, "Kein Absturz / ANR", "; ".join(fehler[:3]))
    sichere_logcat("leistung")
    return b.speichere()


# ===========================================================================

if __name__ == "__main__":
    if len(sys.argv) != 2 or sys.argv[1] not in ("lauf", "leistung"):
        sys.exit(__doc__)
    try:
        ok = test_lauf() if sys.argv[1] == "lauf" else test_leistung()
    except Exception as ex:
        print("ABBRUCH:", repr(ex), flush=True)
        try:
            sichere_logcat(sys.argv[1])
            bild_speichern("abbruch")
        except Exception:
            pass
        raise
    sys.exit(0 if ok else 1)
