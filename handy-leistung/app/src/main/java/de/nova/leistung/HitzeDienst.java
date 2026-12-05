package de.nova.leistung;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.graphics.PixelFormat;
import android.graphics.Point;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.Icon;
import android.hardware.display.DisplayManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.TypedValue;
import android.view.Display;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.widget.TextView;

import java.util.Locale;

/**
 * Hitze-Anzeige beim Spielen: kleine farbige Pille über dem Spiel (🌡 38° kühl/warm/zu warm/heiß),
 * misst alle 2 Sekunden und warnt einmal deutlich, wenn das Handy anfängt zu bremsen.
 * Antippen = Details, lange drücken = beenden, ziehen = verschieben.
 */
public class HitzeDienst extends Service {

    static final String STOPP = "de.nova.leistung.STOPP";
    static final String EXTRA_SPIEL = "spiel";
    private static final int NOTIZ_ID = 7;
    private static final String KANAL = "hitze";

    /** Läuft die Anzeige gerade? (für die App) */
    static volatile boolean laeuft;

    private final Handler h = new Handler(Looper.getMainLooper());
    /** Gemessen wird im Hintergrund (siehe {@link Werker}), die Pille wird im Haupt-Faden gezeichnet. */
    private final Handler hinten = Werker.handler();
    private WindowManager wm;
    private TextView pille;
    private WindowManager.LayoutParams lp;
    private boolean pilleDa;
    private Runde runde;
    private volatile Messung letzte;
    private volatile boolean aktiv;
    private volatile long detailBis, warnungBis;
    // Nur im Hintergrund benutzt:
    private float letzteLast = Float.NaN;
    private int letzteStufe = -1;
    private long letzteWarnung;
    // Nur im Haupt-Faden benutzt: was die Pille gerade zeigt
    private String pillenText;
    private int pillenStufe = -1;

    private final Runnable takt = new Runnable() {
        @Override public void run() {
            if (!aktiv) return;
            messen();
            hinten.postDelayed(this, 2000);
        }
    };

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && STOPP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        Notification n = notiz("Misst die Temperatur …");
        if (Build.VERSION.SDK_INT >= 34) startForeground(NOTIZ_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(NOTIZ_ID, n);
        if (!aktiv) {
            aktiv = true;
            laeuft = true;
            String spiel = intent != null ? intent.getStringExtra(EXTRA_SPIEL) : null;
            Runde r = runde = new Runde(this);
            // Alles mit der Runde passiert nacheinander im Hintergrund: beginnen, messen, beenden.
            hinten.post(() -> r.beginne(spiel != null ? spiel : "Spiel"));
            zeigePille();
            hinten.post(takt);
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        aktiv = false;
        laeuft = false;
        hinten.removeCallbacks(takt);
        h.removeCallbacksAndMessages(null);
        if (pilleDa) {
            try { wm.removeView(pille); } catch (RuntimeException ignored) { }
            pilleDa = false;
        }
        Runde r = runde;
        if (r != null) hinten.post(r::beende);   // erst nach einer gerade laufenden Messung
        super.onDestroy();
    }

    // ------------------------------------------------------------------ Messen

    /** Läuft im Hintergrund. */
    private void messen() {
        Messung m = Messung.jetzt(this, true);
        if (Float.isNaN(m.last)) m.last = letzteLast; else letzteLast = m.last;
        runde.messe(m);
        int st = m.stufe();
        long jetzt = SystemClock.uptimeMillis();
        // Deutlich warnen, wenn es (wieder) zu warm wird – höchstens einmal pro Minute.
        if (st >= 2 && st > letzteStufe && jetzt - letzteWarnung > 60_000) {
            warnungBis = jetzt + 6000;
            letzteWarnung = jetzt;
        }
        if (st != letzteStufe) {
            NotificationManager nm = getSystemService(NotificationManager.class);
            if (nm != null) nm.notify(NOTIZ_ID, notiz(gradText(m) + " · " + Messung.name(st)
                    + (st >= 2 ? " – FPS sinken" : "")));
        }
        letzteStufe = st;
        letzte = m;
        h.post(this::zeichne);
    }

    private static String gradText(Messung m) {
        return Float.isNaN(m.grad) ? "–" : String.format(Locale.GERMANY, "%.0f °C", m.grad);
    }

    // ------------------------------------------------------------------ Pille über dem Spiel

    private void zeigePille() {
        if (pilleDa || !Settings.canDrawOverlays(this)) return;
        wm = getSystemService(WindowManager.class);
        pille = new TextView(this);
        pille.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        pille.setTypeface(Typeface.DEFAULT_BOLD);
        pille.setPadding(dp(10), dp(5), dp(10), dp(5));
        pille.setAlpha(0.9f);
        pille.setText("🌡 …");
        pille.setTextColor(0xFFFFFFFF);
        pille.setBackground(rund(0xFF455A64));

        lp = new WindowManager.LayoutParams(
                WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT,
                WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                        | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN
                        | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS,
                PixelFormat.TRANSLUCENT);
        lp.gravity = Gravity.TOP | Gravity.LEFT;
        lp.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= 30
                ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        SharedPreferences pos = getSharedPreferences("pille", MODE_PRIVATE);
        Point s = bildschirm();
        lp.x = Math.max(0, Math.min(s.x - dp(60), pos.getInt("x", s.x / 2 - dp(45))));
        lp.y = Math.max(0, Math.min(s.y - dp(30), pos.getInt("y", dp(2))));
        pille.setOnTouchListener(new Anfasser(pos));
        try {
            wm.addView(pille, lp);
            pilleDa = true;
        } catch (RuntimeException ex) {
            pilleDa = false;
        }
    }

    private void zeichne() {
        if (!pilleDa || letzte == null) return;
        Messung m = letzte;
        int st = m.stufe();
        long jetzt = SystemClock.uptimeMillis();
        String grad = Float.isNaN(m.grad) ? "–" : String.format(Locale.GERMANY, "%.0f°", m.grad);
        String text;
        if (jetzt < warnungBis) {
            text = "🌡 " + grad + " · " + (st >= 3 ? "HEISS – kurz Pause machen!" : "zu warm – FPS sinken");
        } else if (jetzt < detailBis) {
            int p = m.lastProzent();
            text = "🌡 " + grad + " · Hitze " + (p >= 0 ? p + " %" : "?") + " · " + Messung.drossel(m.thermik)
                    + " · lange drücken = aus";
        } else {
            text = "🌡 " + grad + " " + Messung.name(st);
        }
        // Nur ändern, was sich geändert hat – jedes Neuzeichnen über dem Spiel kostet Zeit.
        if (!text.equals(pillenText)) {
            pillenText = text;
            pille.setText(text);
        }
        if (st != pillenStufe) {
            pillenStufe = st;
            pille.setTextColor(Messung.textFarbe(st));
            pille.setBackground(rund(Messung.farbe(st)));
        }
    }

    /** Ziehen = verschieben, Tippen = Details, lange drücken = Anzeige beenden. */
    private final class Anfasser implements View.OnTouchListener {
        private final SharedPreferences pos;
        private final int schwelle = ViewConfiguration.get(HitzeDienst.this).getScaledTouchSlop();
        private float sx, sy;
        private int lx, ly;
        private boolean bewegt;

        Anfasser(SharedPreferences pos) { this.pos = pos; }

        @Override
        public boolean onTouch(View v, MotionEvent e) {
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    sx = e.getRawX();
                    sy = e.getRawY();
                    lx = lp.x;
                    ly = lp.y;
                    bewegt = false;
                    return true;
                case MotionEvent.ACTION_MOVE:
                    float dx = e.getRawX() - sx, dy = e.getRawY() - sy;
                    if (!bewegt && Math.hypot(dx, dy) > schwelle) bewegt = true;
                    if (bewegt) {
                        lp.x = lx + Math.round(dx);
                        lp.y = ly + Math.round(dy);
                        try { wm.updateViewLayout(pille, lp); } catch (RuntimeException ignored) { }
                    }
                    return true;
                case MotionEvent.ACTION_UP:
                    if (bewegt) {
                        pos.edit().putInt("x", lp.x).putInt("y", lp.y).apply();
                    } else if (e.getEventTime() - e.getDownTime() >= 600) {
                        stopSelf();
                    } else {
                        detailBis = SystemClock.uptimeMillis() + 4000;
                        zeichne();
                        h.postDelayed(HitzeDienst.this::zeichne, 4100);
                    }
                    return true;
                case MotionEvent.ACTION_CANCEL:
                    return true;
                default:
                    return false;
            }
        }
    }

    // ------------------------------------------------------------------ Benachrichtigung

    private Notification notiz(String text) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null && nm.getNotificationChannel(KANAL) == null) {
            nm.createNotificationChannel(new NotificationChannel(KANAL, "Hitze-Anzeige", NotificationManager.IMPORTANCE_LOW));
        }
        PendingIntent oeffnen = PendingIntent.getActivity(this, 0,
                new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        PendingIntent stopp = PendingIntent.getService(this, 1,
                new Intent(this, HitzeDienst.class).setAction(STOPP),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        return new Notification.Builder(this, KANAL)
                .setSmallIcon(R.drawable.ic_notiz)
                .setContentTitle("Hitze-Anzeige läuft")
                .setContentText(text)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(oeffnen)
                .addAction(new Notification.Action.Builder((Icon) null, "Beenden", stopp).build())
                .build();
    }

    // ------------------------------------------------------------------ Helfer

    @SuppressWarnings("deprecation")
    private Point bildschirm() {
        Point p = new Point();
        DisplayManager dm = getSystemService(DisplayManager.class);
        Display d = dm != null ? dm.getDisplay(Display.DEFAULT_DISPLAY) : null;
        if (d != null) d.getRealSize(p);
        if (p.x <= 0 || p.y <= 0) {
            p.x = getResources().getDisplayMetrics().widthPixels;
            p.y = getResources().getDisplayMetrics().heightPixels;
        }
        return p;
    }

    private GradientDrawable rund(int farbe) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(farbe);
        g.setCornerRadius(dp(14));
        return g;
    }

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }
}
