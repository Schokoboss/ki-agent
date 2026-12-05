package de.nova.test.spiel;

import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.opengl.GLSurfaceView;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.TextView;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Locale;

/**
 * Test-Attrappe für ein Spiel (nur Emulator): rendert eine 3D-Szene, die ähnlich arbeitet wie Fortnite
 * (siehe {@link Szene}), mit Grafik-Stufen wie dort (Niedrig/Mittel/Hoch/Episch, 3D-Auflösung, FPS-Limit) und
 * misst die eigenen FPS, Ruckler und Bildzeiten. Außerdem zählt sie jede Berührung (Bildschirm-Koordinaten).
 * Alle 2 Sekunden landet eine Zusammenfassung in files/stats.json.
 *
 * Einstellungen per Start-Befehl, z. B.
 *   am start -n com.epicgames.fortnite/de.nova.test.spiel.SpielActivity --es grafik episch --ei aufloesung 100 --ei fps 60
 * Sie werden – wie im echten Spiel – gemerkt und beim nächsten normalen Start wieder benutzt.
 */
public class SpielActivity extends Activity {
    private static final String TAG = "SpielAttrappe";

    private final Handler h = new Handler(Looper.getMainLooper());
    private final Object sperre = new Object();
    private Grafik grafik;
    private Szene szene;
    private GLSurfaceView gl;
    private TextView hud;
    private final long start = SystemClock.uptimeMillis();
    private final ArrayDeque<String> verlauf = new ArrayDeque<>();

    // Berührungen
    private int downs, ups, cancels, moves, zweitfinger;
    private boolean unten;
    private long untenSeit, untenGesamt, letztesEreignis, maxLuecke, ersterDown = -1;
    // Lücke nach Zeitstempel der Ereignisse (wann der Finger sich bewegt hat) – unabhängig davon,
    // wie spät die ausgelastete App sie abarbeitet (das steht in maxAnkunftLuecke).
    private long letzteEreignisZeit, maxAnkunftLuecke;
    private float ersteX = -1, ersteY = -1, minYErsterDruck = Float.MAX_VALUE;

    // Bilder (nur solange das Spiel sichtbar ist) – gezählt im GL-Thread, darum unter `sperre`
    private long letztesBildNs, bilder, bildZeitNs, ruckler, grobeRuckler;
    private final int[] histo = new int[101];   // Bildzeit in ms, 100 = 100 ms und mehr
    private long fensterStartNs;
    private int fensterBilder, fpsJetzt;

    // Nur das Fenster, das gerade vorne ist, schreibt stats.json. Sonst schrieb ein altes Fenster im Hintergrund
    // (z. B. nach einem zweiten Start über ein anderes Startsymbol) seine eingefrorenen Zahlen dazwischen.
    private boolean vorne;

    private final Runnable schreiber = new Runnable() {
        @Override public void run() {
            if (vorne) schreibe();
            h.postDelayed(this, 2000);
        }
    };

    private final Runnable anzeiger = new Runnable() {
        @Override public void run() {
            zeigeHud();
            h.postDelayed(this, 500);
        }
    };

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        grafik = leseEinstellungen(getIntent());
        szene = new Szene(grafik, this::bild);
        gl = new GLSurfaceView(this);
        gl.setEGLContextClientVersion(2);
        gl.setEGLConfigChooser(8, 8, 8, 8, 16, 0);
        gl.setPreserveEGLContextOnPause(true);
        gl.setRenderer(szene);
        gl.setRenderMode(GLSurfaceView.RENDERMODE_CONTINUOUSLY);

        hud = new TextView(this);
        hud.setTextColor(0xFFFFFFFF);
        hud.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        hud.setGravity(Gravity.END);
        int p = Math.round(8 * getResources().getDisplayMetrics().density);
        hud.setPadding(p, p, 3 * p, p);

        FrameLayout f = new FrameLayout(this);
        f.setBackgroundColor(0xFF222222);
        f.addView(gl, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        f.addView(hud, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT,
                FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.END));
        setContentView(f);
        Log.i(TAG, "Grafik " + grafik.name + ", 3D-Auflösung " + grafik.aufloesung + " %, FPS-Limit " + grafik.fpsLimit);
        h.post(schreiber);
        h.post(anzeiger);
    }

    /** Neue Einstellungen im Start-Befehl übernehmen (und merken), sonst die zuletzt benutzten. */
    private Grafik leseEinstellungen(Intent i) {
        SharedPreferences p = getSharedPreferences("einstellungen", MODE_PRIVATE);
        if (i != null && i.hasExtra("grafik")) {
            p.edit().putString("grafik", i.getStringExtra("grafik"))
                    .putInt("aufloesung", i.getIntExtra("aufloesung", 0))
                    .putInt("fps", i.getIntExtra("fps", 0)).commit();
        }
        return Grafik.von(p.getString("grafik", "hoch"), p.getInt("aufloesung", 0), p.getInt("fps", 0));
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        if (i != null && i.hasExtra("grafik")) {   // Einstellungen geändert → wie ein Spiel neu laden
            setIntent(i);
            recreate();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        vorne = true;
        vollbild();
        gl.onResume();
        synchronized (sperre) {
            // Die Zeit im Hintergrund zählt nicht als Bildzeit.
            letztesBildNs = 0;
            fensterStartNs = 0;
            fensterBilder = 0;
        }
    }

    @Override
    public void onWindowFocusChanged(boolean fokus) {
        super.onWindowFocusChanged(fokus);
        if (fokus) vollbild();
    }

    /**
     * Wie Roblox und Fortnite: randlos, Status- und Navigationsleiste ausgeblendet (mit Wischen kurz holbar).
     * Ohne das blieb im Emulator die Navigationsleiste des Startbildschirms (Taskleiste) sichtbar und bekam bei jeder
     * neuen Berührung eine Meldung – unter Volllast hing der Startbildschirm daran und wurde neu gestartet.
     */
    @SuppressWarnings("deprecation")
    private void vollbild() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                c.hide(WindowInsets.Type.systemBars());
            }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    @Override
    protected void onPause() {
        gl.onPause();
        schreibe();          // letzter Stand, bevor ein anderes Fenster nach vorne kommt
        vorne = false;
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        h.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    // ------------------------------------------------------------------ Bilder messen

    private void bild(long ns) {
        synchronized (sperre) {
            bildGezaehlt(ns);
        }
    }

    private void bildGezaehlt(long ns) {
        if (letztesBildNs > 0) {
            long d = ns - letztesBildNs;
            bilder++;
            bildZeitNs += d;
            histo[(int) Math.min(100, d / 1_000_000L)]++;
            if (d > 25_000_000L) ruckler++;        // mehr als 1,5 Bilder bei 60 Hz
            if (d > 50_000_000L) grobeRuckler++;
        }
        letztesBildNs = ns;
        if (fensterStartNs == 0) fensterStartNs = ns;
        fensterBilder++;
        if (ns - fensterStartNs >= 1_000_000_000L) {
            fpsJetzt = Math.round(fensterBilder * 1e9f / (ns - fensterStartNs));
            fensterBilder = 0;
            fensterStartNs = ns;
        }
    }

    private void zeigeHud() {
        int fps;
        long r;
        synchronized (sperre) {
            fps = fpsJetzt;
            r = ruckler;
        }
        hud.setText(String.format(Locale.GERMANY,
                "%s · Grafik %s · 3D-Auflösung %d %% · Limit %d FPS\n%d FPS · %d Ruckler · %d Draw-Calls · %,d Dreiecke"
                        + "\nFinger unten: %s · DOWN %d · UP %d · CANCEL %d",
                getPackageName(), grafik.anzeige(), grafik.aufloesung, grafik.fpsLimit, fps, r, szene.drawCalls,
                szene.dreiecke, unten ? "JA" : "nein", downs, ups, cancels));
    }

    // ------------------------------------------------------------------ Berührungen zählen

    @Override
    public boolean dispatchTouchEvent(MotionEvent e) {
        long t = SystemClock.uptimeMillis();
        long erstesMuster = e.getHistorySize() > 0 ? e.getHistoricalEventTime(0) : e.getEventTime();
        if (unten && letzteEreignisZeit > 0) maxLuecke = Math.max(maxLuecke, erstesMuster - letzteEreignisZeit);
        if (unten && letztesEreignis > 0) maxAnkunftLuecke = Math.max(maxAnkunftLuecke, t - letztesEreignis);
        letztesEreignis = t;
        letzteEreignisZeit = e.getEventTime();
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                downs++;
                unten = true;
                untenSeit = t;
                if (ersterDown < 0) {
                    ersterDown = t - start;
                    ersteX = e.getRawX();
                    ersteY = e.getRawY();
                }
                notiere("DOWN", e, t);
                break;
            case MotionEvent.ACTION_MOVE:
                moves++;
                if (downs == 1) minYErsterDruck = Math.min(minYErsterDruck, e.getRawY());
                break;
            case MotionEvent.ACTION_UP:
                ups++;
                ende(t);
                notiere("UP", e, t);
                break;
            case MotionEvent.ACTION_CANCEL:
                cancels++;
                ende(t);
                notiere("CANCEL", e, t);
                break;
            case MotionEvent.ACTION_POINTER_DOWN:
                zweitfinger++;
                notiere("POINTER_DOWN", e, t);
                break;
            default:
                break;
        }
        return true;
    }

    private void ende(long t) {
        if (unten) {
            untenGesamt += t - untenSeit;
            unten = false;
        }
    }

    private void notiere(String typ, MotionEvent e, long t) {
        String s = String.format(Locale.US, "{\"t\":%d,\"typ\":\"%s\",\"x\":%.0f,\"y\":%.0f}", t - start, typ, e.getRawX(), e.getRawY());
        verlauf.addLast(s);
        while (verlauf.size() > 80) verlauf.removeFirst();
        Log.i(TAG, s);
        schreibe();
    }

    // ------------------------------------------------------------------ stats.json

    private void schreibe() {
        long t = SystemClock.uptimeMillis();
        long gesamt = untenGesamt + (unten ? t - untenSeit : 0);
        float schub = minYErsterDruck == Float.MAX_VALUE || ersteY < 0 ? 0 : minYErsterDruck - ersteY;
        StringBuilder hs = new StringBuilder();
        long nBilder, nZeit, nRuckler, nGrob;
        int nFps;
        synchronized (sperre) {
            for (int i = 0; i < histo.length; i++) {
                if (i > 0) hs.append(',');
                hs.append(histo[i]);
            }
            nBilder = bilder;
            nZeit = bildZeitNs / 1_000_000L;
            nRuckler = ruckler;
            nGrob = grobeRuckler;
            nFps = fpsJetzt;
        }
        String glFehler = szene == null ? "" : szene.fehler.replace("\\", "/").replace("\"", "'").replace("\n", " ");
        String json = String.format(Locale.US,
                "{\"laufzeitMs\":%d,\"ersterDownMs\":%d,\"downs\":%d,\"ups\":%d,\"cancels\":%d,\"moves\":%d,"
                        + "\"zweitfinger\":%d,\"unten\":%b,\"untenMs\":%d,\"maxLueckeMs\":%d,\"maxAnkunftLueckeMs\":%d,\"seitLetztemMs\":%d,"
                        + "\"ersteX\":%.0f,\"ersteY\":%.0f,\"schubY\":%.0f,"
                        + "\"bilder\":%d,\"bildZeitMs\":%d,\"ruckler\":%d,\"grobeRuckler\":%d,\"fpsJetzt\":%d,\"histo\":[%s],"
                        + "\"grafik\":\"%s\",\"aufloesung\":%d,\"fpsLimit\":%d,\"drawCalls\":%d,\"dreiecke\":%d,\"glFehler\":\"%s\","
                        + "\"verlauf\":[%s]}",
                t - start, ersterDown, downs, ups, cancels, moves, zweitfinger, unten, gesamt, maxLuecke, maxAnkunftLuecke,
                letztesEreignis > 0 ? t - letztesEreignis : -1, ersteX, ersteY, schub,
                nBilder, nZeit, nRuckler, nGrob, nFps, hs,
                grafik == null ? "" : grafik.name, grafik == null ? 0 : grafik.aufloesung, grafik == null ? 0 : grafik.fpsLimit,
                szene == null ? 0 : szene.drawCalls, szene == null ? 0 : szene.dreiecke, glFehler,
                String.join(",", verlauf));
        try {
            File tmp = new File(getFilesDir(), "stats.tmp");
            try (FileOutputStream o = new FileOutputStream(tmp)) {
                o.write(json.getBytes(StandardCharsets.UTF_8));
            }
            //noinspection ResultOfMethodCallIgnored
            tmp.renameTo(new File(getFilesDir(), "stats.json"));
        } catch (Exception ex) {
            Log.w(TAG, "stats.json", ex);
        }
    }
}
