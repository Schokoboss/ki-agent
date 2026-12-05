package de.nova.leistung;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityManager;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.StatFs;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.Display;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Leistungs-Check vor dem Spielen, Live-Temperatur, Spiele mit Hitze-Anzeige starten, letzte Runde. */
public class MainActivity extends Activity {

    static final String FORTNITE = "com.epicgames.fortnite";
    static final String ROBLOX = "com.roblox.client";

    private static final int GUT = 0, MITTEL = 1, SCHLECHT = 2, INFO = 3;

    private final Handler h = new Handler(Looper.getMainLooper());
    /** Abfragen bei Android laufen im Hintergrund (siehe {@link Werker}), angezeigt wird im Haupt-Faden. */
    private final Handler hinten = Werker.handler();
    private TextView hitzeGross, hitzeText, lastText, rundeText;
    private ProgressBar lastBalken;
    private LinearLayout checkListe, laeuftZeile;
    private float letzteLast = Float.NaN;   // nur im Hintergrund benutzt
    private float maxHz;
    private String wartendesPaket, wartenderName;
    // Nur im Haupt-Faden benutzt:
    private boolean liveUnterwegs, pruefeUnterwegs, pruefeNochmal;
    private int liveStufe = -1;
    private String checkGezeigt;

    private final Runnable takt = new Runnable() {
        @Override public void run() {
            aktualisiereLive();
            h.postDelayed(this, 2000);
        }
    };
    private final Runnable pruefeSpaeter = this::pruefe;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        waehleHoechsteHz();

        ScrollView sv = new ScrollView(this);
        sv.setClipToPadding(false);
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setPadding(dp(20), dp(16), dp(20), dp(28));
        sv.addView(l, new ScrollView.LayoutParams(ScrollView.LayoutParams.MATCH_PARENT, ScrollView.LayoutParams.WRAP_CONTENT));

        TextView titel = text(l, "Nova Leistung", 28);
        titel.setTypeface(Typeface.DEFAULT_BOLD);
        text(l, "Ehrlich gesagt: Keine App kann den Chip schneller machen – „Booster“-Apps tun meistens gar nichts. "
                + "Was wirklich FPS bringt: das Handy kühl halten und die richtigen Einstellungen. "
                + "Genau das prüft diese App, und beim Spielen zeigt sie dir die Hitze an.", 15);

        // --- Hitze jetzt
        ueberschrift(l, "Hitze jetzt");
        hitzeGross = new TextView(this);
        hitzeGross.setTextSize(TypedValue.COMPLEX_UNIT_SP, 30);
        hitzeGross.setTypeface(Typeface.DEFAULT_BOLD);
        hitzeGross.setGravity(Gravity.CENTER);
        hitzeGross.setPadding(dp(16), dp(10), dp(16), dp(10));
        LinearLayout.LayoutParams glp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        glp.topMargin = dp(8);
        l.addView(hitzeGross, glp);
        hitzeText = text(l, "", 15);
        lastBalken = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        lastBalken.setMax(100);
        lastBalken.setMinimumHeight(dp(10));
        l.addView(lastBalken, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(18)));
        lastText = text(l, "", 13);

        // --- Spielen
        ueberschrift(l, "Spielen");
        knopf(l, "▶︎  Fortnite starten (mit Hitze-Anzeige)", v -> spielen(FORTNITE, "Fortnite"));
        knopf(l, "▶︎  Roblox starten (mit Hitze-Anzeige)", v -> spielen(ROBLOX, "Roblox"));
        laeuftZeile = new LinearLayout(this);
        laeuftZeile.setOrientation(LinearLayout.VERTICAL);
        l.addView(laeuftZeile);
        text(laeuftZeile, "Die Hitze-Anzeige läuft. Im Spiel: antippen = Details, ziehen = verschieben, "
                + "lange drücken = aus.", 14);
        knopf(laeuftZeile, "Hitze-Anzeige beenden", v -> {
            startService(new Intent(this, HitzeDienst.class).setAction(HitzeDienst.STOPP));
            h.postDelayed(this::aktualisiereLive, 300);
        });

        // --- Letzte Runde
        ueberschrift(l, "Letzte Runde");
        rundeText = text(l, "", 15);

        // --- Check
        ueberschrift(l, "Check vor dem Spielen");
        checkListe = new LinearLayout(this);
        checkListe.setOrientation(LinearLayout.VERTICAL);
        l.addView(checkListe);
        knopf(l, "Neu prüfen", v -> {
            checkGezeigt = null;   // auch bei gleichem Ergebnis neu aufbauen – man sieht, dass geprüft wurde
            pruefe();
        });

        // --- Tipps
        ueberschrift(l, "In Fortnite einstellen");
        text(l, "Einstellungen → Video/Grafik (die Namen sind je nach Version etwas anders):\n"
                + "• Grafikqualität: Niedrig oder Mittel\n"
                + "• 3D-Auflösung: etwas runter (z. B. 75 %) – bringt viel\n"
                + "• FPS-Limit: den höchsten Wert, den Fortnite anbietet (welche es gibt, legt Epic je Handy fest)\n"
                + "• FPS anzeigen: an – so siehst du, ob es besser wird", 14);

        ueberschrift(l, "Was am meisten hilft");
        text(l, "• Hülle ab beim Zocken, nicht in der Sonne oder unter der Decke spielen.\n"
                + "• Nicht laden beim Spielen – Laden macht zusätzlich heiß.\n"
                + "• Vor einer langen Runde das Handy neu starten.\n"
                + "• Wird es „zu warm“: 2–3 Minuten Pause, dann läuft es wieder flüssig.\n"
                + "• Pixel: Einstellungen → Apps → Spieleinstellungen → Game Dashboard. "
                + "Dort gibt es einen FPS-Zähler und „Nicht stören“ beim Spielen.", 14);

        ueberschrift(l, "Ruckelt es trotzdem?");
        text(l, "Fortnite gibt es kostenlos über Xbox Cloud Gaming im Browser. Dann rechnet ein Server mit "
                + "starker Grafikkarte, und dein Handy zeigt nur das Bild. Braucht gutes WLAN.", 14);
        knopf(l, "Xbox Cloud Gaming öffnen", v -> oeffne(new Intent(Intent.ACTION_VIEW, Uri.parse("https://www.xbox.com/play"))));

        sv.setOnApplyWindowInsetsListener((v, in) -> {
            int li, ob, re, un;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                li = i.left; ob = i.top; re = i.right; un = i.bottom;
            } else {
                li = in.getSystemWindowInsetLeft(); ob = in.getSystemWindowInsetTop();
                re = in.getSystemWindowInsetRight(); un = in.getSystemWindowInsetBottom();
            }
            v.setPadding(li, ob, re, un);
            return in;
        });
        setContentView(sv);
        frageNachBenachrichtigung();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (wartendesPaket != null) {
            String paket = wartendesPaket, name = wartenderName;
            wartendesPaket = null;
            if (Settings.canDrawOverlays(this)) {
                spielen(paket, name);
                return;
            }
            Toast.makeText(this, "Ohne die Erlaubnis gibt es keine Hitze-Anzeige.", Toast.LENGTH_LONG).show();
        }
        h.post(takt);
        pruefe();
        h.postDelayed(pruefeSpaeter, 800);   // Bildschirm-Hz erst nach dem Umschalten messen
    }

    @Override
    protected void onPause() {
        h.removeCallbacks(takt);
        h.removeCallbacks(pruefeSpaeter);
        super.onPause();
    }

    // ------------------------------------------------------------------ Spielen

    private void spielen(String paket, String name) {
        Intent start = getPackageManager().getLaunchIntentForPackage(paket);
        if (start == null) {
            Toast.makeText(this, name + " ist nicht installiert.", Toast.LENGTH_SHORT).show();
            return;
        }
        if (!Settings.canDrawOverlays(this)) {
            new AlertDialog.Builder(this)
                    .setTitle("Erlaubnis für die Hitze-Anzeige")
                    .setMessage("Damit die Temperatur über " + name + " angezeigt wird, braucht Nova Leistung "
                            + "„Über anderen Apps einblenden“. Gleich „Nova Leistung“ einschalten und mit Zurück "
                            + "hierher kommen – dann startet " + name + ".")
                    .setPositiveButton("Erlauben", (d, w) -> {
                        wartendesPaket = paket;
                        wartenderName = name;
                        oeffne(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())));
                    })
                    .setNegativeButton("Ohne Anzeige spielen", (d, w) -> oeffne(start))
                    .show();
            return;
        }
        try {
            startForegroundService(new Intent(this, HitzeDienst.class).putExtra(HitzeDienst.EXTRA_SPIEL, name));
        } catch (RuntimeException ex) {
            Toast.makeText(this, "Hitze-Anzeige ließ sich nicht starten.", Toast.LENGTH_SHORT).show();
        }
        oeffne(start);
    }

    private void frageNachBenachrichtigung() {
        if (Build.VERSION.SDK_INT < 33) return;
        if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return;
        SharedPreferences p = getSharedPreferences("app", MODE_PRIVATE);
        if (p.getBoolean("notizGefragt", false)) return;
        p.edit().putBoolean("notizGefragt", true).apply();
        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1);
    }

    // ------------------------------------------------------------------ Live-Anzeige

    /** Misst im Hintergrund und zeigt danach an. Läuft noch eine Messung, wird keine zweite angestoßen. */
    private void aktualisiereLive() {
        if (liveUnterwegs) return;
        liveUnterwegs = true;
        hinten.post(() -> {
            Messung m = Messung.jetzt(this, true);
            if (Float.isNaN(m.last)) m.last = letzteLast; else letzteLast = m.last;
            String bericht = new Runde(this).bericht();
            boolean dienst = HitzeDienst.laeuft;
            h.post(() -> {
                liveUnterwegs = false;
                if (!isDestroyed()) zeigeLive(m, bericht, dienst);
            });
        });
    }

    /** Ändert nur, was sich wirklich geändert hat – jedes Neuzeichnen kostet unter Volllast Zeit. */
    private void zeigeLive(Messung m, String bericht, boolean dienst) {
        int st = m.stufe();
        setze(hitzeGross, (Float.isNaN(m.grad) ? "–" : String.format(Locale.GERMANY, "%.1f °C", m.grad))
                + "  " + Messung.name(st));
        if (st != liveStufe) {
            liveStufe = st;
            hitzeGross.setTextColor(Messung.textFarbe(st));
            hitzeGross.setBackground(rund(Messung.farbe(st), dp(16)));
            lastBalken.setProgressTintList(ColorStateList.valueOf(Messung.farbe(st)));
        }
        setze(hitzeText, "Akku-Temperatur · " + Messung.drossel(m.thermik)
                + (m.akku >= 0 ? " · Akku " + m.akku + " %" + (m.laedt ? " (lädt)" : "") : ""));
        int p = m.lastProzent();
        if (p >= 0) {
            sichtbar(lastBalken, true);
            if (lastBalken.getProgress() != p) lastBalken.setProgress(p);
            setze(lastText, "Hitze-Last: " + p + " %  (bei 100 % bremst das Handy stark)");
        } else {
            sichtbar(lastBalken, false);
            setze(lastText, "");
        }
        sichtbar(laeuftZeile, dienst);
        setze(rundeText, bericht != null ? bericht
                : "Noch keine Runde. Starte ein Spiel oben – danach steht hier, wie heiß es wurde und ab wann.");
    }

    private static void setze(TextView t, String s) {
        if (!s.contentEquals(t.getText())) t.setText(s);
    }

    private static void sichtbar(View v, boolean ja) {
        int soll = ja ? View.VISIBLE : View.GONE;
        if (v.getVisibility() != soll) v.setVisibility(soll);
    }

    // ------------------------------------------------------------------ Check

    /** Check im Hintergrund sammeln, danach anzeigen. Wird währenddessen nochmal geprüft, folgt ein zweiter Durchgang. */
    private void pruefe() {
        if (pruefeUnterwegs) {
            pruefeNochmal = true;
            return;
        }
        pruefeUnterwegs = true;
        Display d = anzeige();
        float hz = maxHz;
        hinten.post(() -> {
            List<Zeile> z = sammleCheck(d, hz);
            h.post(() -> {
                pruefeUnterwegs = false;
                if (isDestroyed()) return;
                zeigeCheck(z);
                if (pruefeNochmal) {
                    pruefeNochmal = false;
                    pruefe();
                }
            });
        });
    }

    /** Eine Zeile im Check: Punkt (grün/orange/rot/grau), Titel, Erklärung, optional ein Knopf. */
    private static final class Zeile {
        final int status;
        final String titel, text, knopfText;
        final Runnable aktion;

        Zeile(int status, String titel, String text, String knopfText, Runnable aktion) {
            this.status = status;
            this.titel = titel;
            this.text = text;
            this.knopfText = knopfText;
            this.aktion = aktion;
        }
    }

    private void zeigeCheck(List<Zeile> liste) {
        StringBuilder k = new StringBuilder();
        for (Zeile z : liste) k.append(z.status).append('|').append(z.titel).append('|').append(z.text).append('\n');
        String schluessel = k.toString();
        if (schluessel.equals(checkGezeigt)) return;   // nichts geändert – nicht neu aufbauen
        checkGezeigt = schluessel;
        checkListe.removeAllViews();
        for (Zeile z : liste) zeile(z.status, z.titel, z.text, z.knopfText, z.aktion);
    }

    /** Läuft im Hintergrund: fragt Android ab und baut daraus die Zeilen (noch keine Views). */
    private List<Zeile> sammleCheck(Display d, float maxHz) {
        List<Zeile> z = new ArrayList<>();
        Messung m = Messung.jetzt(this, false);

        PowerManager pm = getSystemService(PowerManager.class);
        if (pm != null && pm.isPowerSaveMode()) {
            z.add(new Zeile(SCHLECHT, "Energiesparmodus ist an",
                    "Bremst Spiele stark und begrenzt den Bildschirm auf 60 Hz.",
                    "Energiesparmodus öffnen", () -> oeffne(new Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS))));
        } else {
            z.add(new Zeile(GUT, "Energiesparmodus ist aus", "Gut so.", null, null));
        }

        int st = m.stufe();
        String grad = Float.isNaN(m.grad) ? "" : String.format(Locale.GERMANY, " (%.0f °C)", m.grad);
        if (st >= 2) {
            z.add(new Zeile(SCHLECHT, "Handy ist schon zu warm" + grad,
                    "Erst ein paar Minuten abkühlen lassen (Hülle ab, nicht laden) – sonst bremst es von Anfang an.", null, null));
        } else if (st == 1) {
            z.add(new Zeile(MITTEL, "Handy ist warm" + grad, "Geht, aber kühler wäre besser.", null, null));
        } else {
            z.add(new Zeile(GUT, "Temperatur gut" + grad, "Kühl – beste Voraussetzung.", null, null));
        }

        if (m.laedt) {
            z.add(new Zeile(MITTEL, "Lädt gerade",
                    "Laden beim Zocken macht das Handy zusätzlich heiß. Wenn der Akku reicht: Kabel ab.", null, null));
        } else {
            z.add(new Zeile(GUT, "Lädt nicht", "Gut – so bleibt es kühler.", null, null));
        }
        if (m.akku >= 0 && m.akku < 20) {
            z.add(new Zeile(MITTEL, "Akku nur " + m.akku + " %",
                    "Bei wenig Akku kann der Energiesparmodus von allein angehen. Besser vorher laden.", null, null));
        }

        if (d != null && maxHz > 65f) {
            float hz = d.getRefreshRate();
            if (hz < maxHz - 2f) {
                z.add(new Zeile(MITTEL, String.format(Locale.GERMANY, "Bildschirm läuft mit %.0f Hz statt %.0f Hz", hz, maxHz),
                        "„Flüssiges Display“ einschalten (Einstellungen → Display). Kann auch am Energiesparmodus "
                                + "oder an Hitze liegen. Ohne das gehen in Fortnite keine 90/120 FPS.",
                        "Display-Einstellungen öffnen", () -> oeffne(new Intent(Settings.ACTION_DISPLAY_SETTINGS))));
            } else {
                z.add(new Zeile(GUT, String.format(Locale.GERMANY, "Bildschirm: %.0f Hz", maxHz), "Flüssiges Display ist an.", null, null));
            }
        }

        try {
            StatFs fs = new StatFs(Environment.getDataDirectory().getPath());
            double gb = fs.getAvailableBytes() / 1e9;
            String t = String.format(Locale.GERMANY, "%.1f GB Speicher frei", gb);
            if (gb < 5) {
                z.add(new Zeile(SCHLECHT, "Nur " + t, "Fortnite braucht Platz für Updates, und ein volles Handy wird langsamer. "
                        + "Lösch Videos oder Apps, die du nicht brauchst.", "Speicher öffnen",
                        () -> oeffne(new Intent(Settings.ACTION_INTERNAL_STORAGE_SETTINGS))));
            } else if (gb < 10) {
                z.add(new Zeile(MITTEL, t, "Etwas knapp – mindestens 10 GB frei ist besser.", "Speicher öffnen",
                        () -> oeffne(new Intent(Settings.ACTION_INTERNAL_STORAGE_SETTINGS))));
            } else {
                z.add(new Zeile(GUT, t, "Genug Platz.", null, null));
            }
        } catch (RuntimeException ignored) { }

        ActivityManager am = getSystemService(ActivityManager.class);
        if (am != null) {
            ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
            am.getMemoryInfo(mi);
            double frei = mi.availMem / 1e9, gesamt = mi.totalMem / 1e9;
            String t = String.format(Locale.GERMANY, "Arbeitsspeicher: %.1f von %.0f GB frei", frei, gesamt);
            if (mi.lowMemory || frei < 1.5) {
                z.add(new Zeile(MITTEL, t, "Wenig frei. Das Handy einmal neu starten räumt am gründlichsten auf – "
                        + "oder offene Apps schließen (vom unteren Rand hochwischen und halten).", null, null));
            } else {
                z.add(new Zeile(GUT, t, "Genug frei.", null, null));
            }
        }

        if (getPackageManager().getLaunchIntentForPackage(FORTNITE) == null) {
            z.add(new Zeile(INFO, "Fortnite nicht gefunden", "Ist Fortnite installiert? Dann sollte es hier erkannt werden.", null, null));
        }
        return z;
    }

    private void zeile(int status, String titel, String text, String knopfText, Runnable aktion) {
        LinearLayout reihe = new LinearLayout(this);
        reihe.setOrientation(LinearLayout.HORIZONTAL);
        reihe.setPadding(0, dp(10), 0, dp(2));

        TextView punkt = new TextView(this);
        punkt.setText("●");
        punkt.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        punkt.setTextColor(status == GUT ? 0xFF43A047 : status == MITTEL ? 0xFFFB8C00 : status == SCHLECHT ? 0xFFE53935 : 0xFF9E9E9E);
        punkt.setPadding(0, 0, dp(10), 0);
        reihe.addView(punkt);

        LinearLayout spalte = new LinearLayout(this);
        spalte.setOrientation(LinearLayout.VERTICAL);
        TextView t1 = new TextView(this);
        t1.setText(titel);
        t1.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        t1.setTypeface(Typeface.DEFAULT_BOLD);
        spalte.addView(t1);
        TextView t2 = new TextView(this);
        t2.setText(text);
        t2.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        spalte.addView(t2);
        if (knopfText != null && aktion != null) knopf(spalte, knopfText, v -> aktion.run());
        reihe.addView(spalte, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        checkListe.addView(reihe);
    }

    // ------------------------------------------------------------------ Bildschirm-Hz

    @SuppressWarnings("deprecation")
    private Display anzeige() {
        return Build.VERSION.SDK_INT >= 30 ? getDisplay() : getWindowManager().getDefaultDisplay();
    }

    /** Für diese App die höchste Bildrate anfordern – bleibt es bei 60 Hz, ist „Flüssiges Display“ aus. */
    private void waehleHoechsteHz() {
        Display d = anzeige();
        if (d == null) return;
        Display.Mode jetzt = d.getMode();
        Display.Mode beste = jetzt;
        for (Display.Mode m : d.getSupportedModes()) {
            if (m.getPhysicalWidth() == jetzt.getPhysicalWidth() && m.getPhysicalHeight() == jetzt.getPhysicalHeight()
                    && m.getRefreshRate() > beste.getRefreshRate()) {
                beste = m;
            }
        }
        maxHz = beste.getRefreshRate();
        WindowManager.LayoutParams a = getWindow().getAttributes();
        a.preferredDisplayModeId = beste.getModeId();
        getWindow().setAttributes(a);
    }

    // ------------------------------------------------------------------ Helfer

    private void oeffne(Intent i) {
        try {
            startActivity(i);
        } catch (ActivityNotFoundException ex) {
            Toast.makeText(this, "Ließ sich nicht öffnen.", Toast.LENGTH_SHORT).show();
        }
    }

    private TextView text(LinearLayout l, String s, int sp) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setLineSpacing(dp(3), 1f);
        t.setPadding(0, dp(6), 0, dp(2));
        l.addView(t);
        return t;
    }

    private void ueberschrift(LinearLayout l, String s) {
        TextView t = text(l, s, 19);
        t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, dp(22), 0, dp(2));
    }

    private void knopf(LinearLayout l, String s, View.OnClickListener klick) {
        Button b = new Button(this);
        b.setText(s);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        b.setOnClickListener(klick);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(6);
        l.addView(b, lp);
    }

    private static GradientDrawable rund(int farbe, float radius) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(farbe);
        g.setCornerRadius(radius);
        return g;
    }

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }
}
