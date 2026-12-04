package de.nova.leistung;

import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.BatteryManager;
import android.os.Build;
import android.os.PowerManager;

/**
 * Ein Blick auf die Hitze des Handys: Akku-Temperatur, Androids Drossel-Stufe und – wo verfügbar –
 * die „Hitze-Last“ (getThermalHeadroom: 0 = alles locker, 1 = Handy bremst stark).
 */
final class Messung {
    float grad = Float.NaN;     // Akku-Temperatur in °C
    int akku = -1;              // Akkustand in %
    boolean laedt;
    int thermik;                // PowerManager.THERMAL_STATUS_*
    float last = Float.NaN;     // Hitze-Last 0..1 (NaN = unbekannt)

    static Messung jetzt(Context c, boolean mitLast) {
        Messung m = new Messung();
        Intent b = c.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (b != null) {
            int t = b.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, Integer.MIN_VALUE);
            if (t != Integer.MIN_VALUE) m.grad = t / 10f;
            int stand = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
            int skala = b.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
            if (stand >= 0 && skala > 0) m.akku = Math.round(stand * 100f / skala);
            int status = b.getIntExtra(BatteryManager.EXTRA_STATUS, -1);
            m.laedt = b.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0
                    || status == BatteryManager.BATTERY_STATUS_CHARGING;
        }
        PowerManager pm = c.getSystemService(PowerManager.class);
        if (pm != null) {
            m.thermik = pm.getCurrentThermalStatus();
            // Höchstens ~1× pro Sekunde abfragen, sonst kommt NaN zurück.
            if (mitLast && Build.VERSION.SDK_INT >= 30) m.last = pm.getThermalHeadroom(10);
        }
        return m;
    }

    /** 0 = kühl, 1 = warm, 2 = zu warm (FPS sinken), 3 = heiß. */
    int stufe() {
        int s = 0;
        if (thermik >= PowerManager.THERMAL_STATUS_SEVERE) s = 3;
        else if (thermik == PowerManager.THERMAL_STATUS_MODERATE) s = 2;
        else if (thermik == PowerManager.THERMAL_STATUS_LIGHT) s = 1;
        if (!Float.isNaN(last)) {
            if (last >= 1f) s = Math.max(s, 3);
            else if (last >= 0.85f) s = Math.max(s, 2);
            else if (last >= 0.7f) s = Math.max(s, 1);
        }
        if (!Float.isNaN(grad)) {
            if (grad >= 46f) s = Math.max(s, 3);
            else if (grad >= 42f) s = Math.max(s, 2);
            else if (grad >= 39f) s = Math.max(s, 1);
        }
        return s;
    }

    /** Hitze-Last in Prozent (0–100) oder -1, wenn unbekannt. */
    int lastProzent() {
        if (Float.isNaN(last)) return -1;
        return Math.max(0, Math.min(100, Math.round(last * 100)));
    }

    static String name(int stufe) {
        switch (stufe) {
            case 0: return "kühl";
            case 1: return "warm";
            case 2: return "zu warm";
            default: return "heiß";
        }
    }

    static String drossel(int thermik) {
        if (thermik >= PowerManager.THERMAL_STATUS_SEVERE) return "Handy bremst stark";
        if (thermik == PowerManager.THERMAL_STATUS_MODERATE) return "Handy bremst";
        if (thermik == PowerManager.THERMAL_STATUS_LIGHT) return "Handy bremst leicht";
        return "keine Bremse";
    }

    static int farbe(int stufe) {
        switch (stufe) {
            case 0: return 0xFF2E7D32;
            case 1: return 0xFFF9A825;
            case 2: return 0xFFEF6C00;
            default: return 0xFFC62828;
        }
    }

    static int textFarbe(int stufe) {
        return stufe == 1 ? 0xFF212121 : 0xFFFFFFFF;
    }
}
