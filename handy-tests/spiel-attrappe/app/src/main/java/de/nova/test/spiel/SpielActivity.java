package de.nova.test.spiel;

import android.app.Activity;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.WindowManager;
import android.widget.TextView;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.Locale;

/**
 * Test-Attrappe für ein Spiel (nur Emulator): dunkler Vollbild-Bildschirm, der jede Berührung zählt
 * (in Bildschirm-Koordinaten) und alle 2 Sekunden eine Zusammenfassung nach files/stats.json schreibt. Damit prüft der Langzeit-Test,
 * ob Nova Lauf den „Joystick“ wirklich durchgehend gedrückt hält.
 */
public class SpielActivity extends Activity {
    private static final String TAG = "SpielAttrappe";

    private final Handler h = new Handler(Looper.getMainLooper());
    private final long start = SystemClock.uptimeMillis();
    private final ArrayDeque<String> verlauf = new ArrayDeque<>();
    private TextView anzeige;

    private int downs, ups, cancels, moves, zweitfinger;
    private boolean unten;
    private long untenSeit, untenGesamt, letztesEreignis, maxLuecke, ersterDown = -1;
    private float ersteX = -1, ersteY = -1, minYErsterDruck = Float.MAX_VALUE;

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
        anzeige = new TextView(this);
        anzeige.setBackgroundColor(0xFF222222);
        anzeige.setTextColor(0xFFFFFFFF);
        anzeige.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        anzeige.setGravity(Gravity.CENTER);
        setContentView(anzeige);
        h.post(schreiber);
    }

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

    private void schreibe() {
        long t = SystemClock.uptimeMillis();
        long gesamt = untenGesamt + (unten ? t - untenSeit : 0);
        float schub = minYErsterDruck == Float.MAX_VALUE || ersteY < 0 ? 0 : minYErsterDruck - ersteY;
        String json = String.format(Locale.US,
                "{\"laufzeitMs\":%d,\"ersterDownMs\":%d,\"downs\":%d,\"ups\":%d,\"cancels\":%d,\"moves\":%d,"
                        + "\"zweitfinger\":%d,\"unten\":%b,\"untenMs\":%d,\"maxLueckeMs\":%d,\"seitLetztemMs\":%d,"
                        + "\"ersteX\":%.0f,\"ersteY\":%.0f,\"schubY\":%.0f,\"verlauf\":[%s]}",
                t - start, ersterDown, downs, ups, cancels, moves, zweitfinger, unten, gesamt, maxLuecke,
                letztesEreignis > 0 ? t - letztesEreignis : -1, ersteX, ersteY, schub, String.join(",", verlauf));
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
        if (anzeige != null) {
            anzeige.setText(String.format(Locale.GERMANY, "Spiel-Attrappe (%s)\nFinger unten: %s · DOWN %d · UP %d · CANCEL %d\n%d s gedrückt von %d s",
                    getPackageName(), unten ? "JA" : "nein", downs, ups, cancels, gesamt / 1000, (t - start) / 1000));
        }
    }
}
