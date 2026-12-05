package de.nova.leistung;

import android.os.Handler;
import android.os.HandlerThread;
import android.os.Process;

/**
 * Ein Hintergrund-Faden für alles, was Android fragen muss (Temperatur, Akku, Speicher, gespeicherte Runde).
 * Solche Abfragen können dauern, wenn das Handy unter Volllast steht (Fortnite läuft). Liefen sie im
 * Haupt-Faden, würde die App in der Zeit nicht auf Berührungen reagieren – im schlimmsten Fall meldet
 * Android dann „App reagiert nicht“. Darum misst die App hier und zeigt das Ergebnis danach im Haupt-Faden an.
 */
final class Werker {
    private static Handler handler;

    private Werker() { }

    static synchronized Handler handler() {
        if (handler == null) {
            HandlerThread t = new HandlerThread("nova-messen", Process.THREAD_PRIORITY_BACKGROUND);
            t.start();
            handler = new Handler(t.getLooper());
        }
        return handler;
    }
}
