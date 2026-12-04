package de.nova.leistung;

import android.content.Context;
import android.content.SharedPreferences;

import java.util.Locale;

/** Merkt sich, wie die letzte Spielrunde gelaufen ist (Dauer, höchste Temperatur, ab wann zu warm). */
final class Runde {
    private final SharedPreferences p;

    Runde(Context c) {
        p = c.getSharedPreferences("runde", Context.MODE_PRIVATE);
    }

    void beginne(String spiel) {
        p.edit().clear()
                .putLong("start", System.currentTimeMillis())
                .putLong("ende", System.currentTimeMillis())
                .putString("spiel", spiel)
                .putBoolean("laeuft", true)
                .apply();
    }

    void messe(Messung m) {
        long jetzt = System.currentTimeMillis();
        long dauer = jetzt - p.getLong("start", jetzt);
        int stufe = m.stufe();
        SharedPreferences.Editor e = p.edit().putLong("ende", jetzt);
        if (!Float.isNaN(m.grad) && m.grad > p.getFloat("maxGrad", -100f)) e.putFloat("maxGrad", m.grad);
        if (stufe >= 1 && p.getLong("warmNach", -1) < 0) e.putLong("warmNach", dauer);
        if (stufe >= 2 && p.getLong("zuWarmNach", -1) < 0) e.putLong("zuWarmNach", dauer);
        e.apply();
    }

    void beende() {
        p.edit().putBoolean("laeuft", false).putLong("ende", System.currentTimeMillis()).apply();
    }

    /** Kurzer Bericht für die App, oder null, wenn es noch keine Runde gab. */
    String bericht() {
        long start = p.getLong("start", 0);
        if (start == 0) return null;
        long ende = p.getLong("ende", start);
        long min = Math.max(0, (ende - start) / 60000);
        StringBuilder b = new StringBuilder();
        if (p.getBoolean("laeuft", false)) b.append("Läuft gerade: ");
        b.append(p.getString("spiel", "Spiel")).append(", ").append(min).append(" min");
        float max = p.getFloat("maxGrad", -100f);
        if (max > -100f) b.append(String.format(Locale.GERMANY, "\nHöchste Temperatur: %.1f °C", max));
        long zuWarm = p.getLong("zuWarmNach", -1);
        long warm = p.getLong("warmNach", -1);
        if (zuWarm >= 0) {
            b.append("\nZu warm ab Minute ").append(zuWarm / 60000).append(" – ab da sinken die FPS.");
            if (zuWarm < 10 * 60000) {
                b.append("\nTipp: Es wird schnell heiß. Hülle ab, nicht laden, in Fortnite die Grafik eine Stufe runter.");
            } else {
                b.append("\nTipp: Nach so langer Zeit hilft eine kurze Pause, damit das Handy abkühlt.");
            }
        } else if (warm >= 0) {
            b.append("\nWurde ab Minute ").append(warm / 60000).append(" warm, aber nicht zu warm. Gut!");
        } else {
            b.append("\nBlieb die ganze Zeit kühl. Super!");
        }
        return b.toString();
    }
}
