package de.nova.test.spiel;

import android.app.Activity;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.util.TypedValue;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Locale;
import java.util.Random;

/**
 * Test-Attrappe für ein Spiel (nur Emulator): zeichnet wie ein Spiel ununterbrochen bewegte Figuren und misst
 * dabei die eigenen FPS (Bilder pro Sekunde), Ruckler und Bildzeiten. Außerdem zählt sie jede Berührung
 * (in Bildschirm-Koordinaten). Alle 2 Sekunden landet eine Zusammenfassung in files/stats.json.
 * Damit prüft der Langzeit-Test, ob Nova Lauf den „Joystick“ durchgehend hält und ob Nova Lauf bzw.
 * Nova Leistung das Spiel bremsen.
 */
public class SpielActivity extends Activity {
    private static final String TAG = "SpielAttrappe";
    private static final int HINTERGRUND = 0xFF222222;
    /** Bläuliche Töne – weit weg von den Farben, nach denen der Test sucht (grüner/roter Knopf, Hitze-Pille). */
    private static final int[] FARBEN = {0xFF344978, 0xFF4A548C, 0xFF606EA0, 0xFF3C3C48};
    private static final int FIGUREN = 300;

    private final Handler h = new Handler(Looper.getMainLooper());
    private final long start = SystemClock.uptimeMillis();
    private final ArrayDeque<String> verlauf = new ArrayDeque<>();

    // Berührungen
    private int downs, ups, cancels, moves, zweitfinger;
    private boolean unten;
    private long untenSeit, untenGesamt, letztesEreignis, maxLuecke, ersterDown = -1;
    private float ersteX = -1, ersteY = -1, minYErsterDruck = Float.MAX_VALUE;

    // Bilder (nur solange das Spiel sichtbar ist)
    private long letztesBildNs, bilder, bildZeitNs, ruckler, grobeRuckler;
    private final int[] histo = new int[101];   // Bildzeit in ms, 100 = 100 ms und mehr
    private long fensterStartNs;
    private int fensterBilder, fpsJetzt;

    private final Runnable schreiber = new Runnable() {
        @Override public void run() {
            schreibe();
            h.postDelayed(this, 2000);
        }
    };

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        setContentView(new Spielfeld(this));
        h.post(schreiber);
    }

    @Override
    protected void onResume() {
        super.onResume();
        // Die Zeit im Hintergrund zählt nicht als Bildzeit.
        letztesBildNs = 0;
        fensterStartNs = 0;
        fensterBilder = 0;
    }

    // ------------------------------------------------------------------ Bilder messen

    private void bild(long ns) {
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

    /** Spielfeld: bewegte Quadrate, wird jedes Bild neu gezeichnet – wie ein Spiel. */
    private final class Spielfeld extends View {
        private final Paint farbe = new Paint();
        private final Paint schrift = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final float[] x = new float[FIGUREN], y = new float[FIGUREN], vx = new float[FIGUREN], vy = new float[FIGUREN];
        private final float seite;
        private boolean verteilt;
        private long letzteBewegungNs, textBis;
        private String zeile1 = "", zeile2 = "";

        Spielfeld(Context c) {
            super(c);
            float d = getResources().getDisplayMetrics().density;
            seite = 14 * d;
            schrift.setColor(0xFFFFFFFF);
            schrift.setTextAlign(Paint.Align.CENTER);
            schrift.setTextSize(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 16, getResources().getDisplayMetrics()));
            Random r = new Random(7);
            for (int i = 0; i < FIGUREN; i++) {
                vx[i] = (r.nextFloat() - 0.5f) * 400 * d;
                vy[i] = (r.nextFloat() - 0.5f) * 400 * d;
                x[i] = r.nextFloat();
                y[i] = r.nextFloat();
            }
        }

        @Override
        protected void onDraw(Canvas c) {
            long ns = System.nanoTime();
            bild(ns);
            int w = getWidth(), hh = getHeight();
            if (!verteilt && w > 0) {
                for (int i = 0; i < FIGUREN; i++) {
                    x[i] *= w - seite;
                    y[i] *= hh - seite;
                }
                verteilt = true;
            }
            float dt = letzteBewegungNs == 0 ? 0 : Math.min(0.1f, (ns - letzteBewegungNs) / 1e9f);
            letzteBewegungNs = ns;
            c.drawColor(HINTERGRUND);
            for (int i = 0; i < FIGUREN; i++) {
                x[i] += vx[i] * dt;
                y[i] += vy[i] * dt;
                if (x[i] < 0 || x[i] > w - seite) { vx[i] = -vx[i]; x[i] = Math.max(0, Math.min(w - seite, x[i])); }
                if (y[i] < 0 || y[i] > hh - seite) { vy[i] = -vy[i]; y[i] = Math.max(0, Math.min(hh - seite, y[i])); }
                farbe.setColor(FARBEN[i & 3]);
                c.drawRect(x[i], y[i], x[i] + seite, y[i] + seite, farbe);
            }
            long jetzt = SystemClock.uptimeMillis();
            if (jetzt >= textBis) {
                textBis = jetzt + 500;
                zeile1 = String.format(Locale.GERMANY, "Spiel-Attrappe (%s) · %d FPS · %d Ruckler", getPackageName(), fpsJetzt, ruckler);
                zeile2 = String.format(Locale.GERMANY, "Finger unten: %s · DOWN %d · UP %d · CANCEL %d",
                        unten ? "JA" : "nein", downs, ups, cancels);
            }
            c.drawText(zeile1, w / 2f, hh / 2f, schrift);
            c.drawText(zeile2, w / 2f, hh / 2f + schrift.getTextSize() * 1.5f, schrift);
            postInvalidateOnAnimation();
        }
    }

    // ------------------------------------------------------------------ Berührungen zählen

    @Override
    public boolean dispatchTouchEvent(MotionEvent e) {
        long t = SystemClock.uptimeMillis();
        if (unten && letztesEreignis > 0) maxLuecke = Math.max(maxLuecke, t - letztesEreignis);
        letztesEreignis = t;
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
        for (int i = 0; i < histo.length; i++) {
            if (i > 0) hs.append(',');
            hs.append(histo[i]);
        }
        String json = String.format(Locale.US,
                "{\"laufzeitMs\":%d,\"ersterDownMs\":%d,\"downs\":%d,\"ups\":%d,\"cancels\":%d,\"moves\":%d,"
                        + "\"zweitfinger\":%d,\"unten\":%b,\"untenMs\":%d,\"maxLueckeMs\":%d,\"seitLetztemMs\":%d,"
                        + "\"ersteX\":%.0f,\"ersteY\":%.0f,\"schubY\":%.0f,"
                        + "\"bilder\":%d,\"bildZeitMs\":%d,\"ruckler\":%d,\"grobeRuckler\":%d,\"fpsJetzt\":%d,\"histo\":[%s],"
                        + "\"verlauf\":[%s]}",
                t - start, ersterDown, downs, ups, cancels, moves, zweitfinger, unten, gesamt, maxLuecke,
                letztesEreignis > 0 ? t - letztesEreignis : -1, ersteX, ersteY, schub,
                bilder, bildZeitNs / 1_000_000L, ruckler, grobeRuckler, fpsJetzt, hs, String.join(",", verlauf));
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
