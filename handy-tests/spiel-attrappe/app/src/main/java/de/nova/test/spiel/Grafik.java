package de.nova.test.spiel;

import java.util.Locale;

/**
 * Grafik-Einstellungen der Test-Attrappe – aufgebaut wie die Voreinstellungen in Fortnite:
 * Niedrig / Mittel / Hoch / Episch, dazu 3D-Auflösung und FPS-Limit.
 */
final class Grafik {
    static final String[] STUFEN = {"niedrig", "mittel", "hoch", "episch"};

    final String name;
    /** Gitterpunkte des Geländes pro Seite (Detail). */
    final int gelaende;
    /** Häuser, Bäume, Felsen … – je ein Draw-Call. */
    final int objekte;
    /** Punktlichter, die jeder Bildpunkt berechnet. */
    final int lichter;
    /** Größe der Schattenkarte (0 = keine Schatten). */
    final int schatten;
    /** Nachbearbeitung: 0 = keine, 1 = Bloom + Vignette, 2 = zweistufiger Weichzeichner (Bloom) + Vignette. */
    final int nachbearbeitung;
    /** 3D-Auflösung in Prozent der Bildschirmauflösung. */
    final int aufloesung;
    /** FPS-Limit (30, 45, 60, 90, 120). */
    final int fpsLimit;

    private Grafik(String name, int gelaende, int objekte, int lichter, int schatten, int nachbearbeitung,
                   int aufloesung, int fpsLimit) {
        this.name = name;
        this.gelaende = gelaende;
        this.objekte = objekte;
        this.lichter = lichter;
        this.schatten = schatten;
        this.nachbearbeitung = nachbearbeitung;
        this.aufloesung = aufloesung;
        this.fpsLimit = fpsLimit;
    }

    /** @param aufloesung 0 = Standard der Stufe, @param fps 0 = 60 */
    static Grafik von(String stufe, int aufloesung, int fps) {
        String s = stufe == null ? "hoch" : stufe.toLowerCase(Locale.ROOT);
        int[] w;
        switch (s) {
            case "niedrig": w = new int[]{64, 150, 1, 0, 0, 75}; break;
            case "mittel":  w = new int[]{128, 400, 2, 0, 1, 85}; break;
            case "episch":  w = new int[]{250, 1600, 8, 1024, 2, 100}; break;
            default:        s = "hoch"; w = new int[]{200, 900, 4, 512, 1, 100}; break;
        }
        int a = aufloesung > 0 ? Math.max(25, Math.min(100, aufloesung)) : w[5];
        int f = fps > 0 ? fps : 60;
        return new Grafik(s, w[0], w[1], w[2], w[3], w[4], a, f);
    }

    String anzeige() {
        return Character.toUpperCase(name.charAt(0)) + name.substring(1);
    }
}
