package de.nova.test.spiel;

import android.opengl.GLES20;
import android.opengl.GLSurfaceView;
import android.opengl.Matrix;
import android.util.Log;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.ShortBuffer;
import java.util.Random;

import javax.microedition.khronos.egl.EGLConfig;
import javax.microedition.khronos.opengles.GL10;

/**
 * 3D-Szene, die ungefähr so arbeitet wie ein Battle-Royale-Spiel: großes Gelände, viele Gebäude (je ein
 * Draw-Call), 100 Spieler, die sich bewegen, mehrere Lichter pro Bildpunkt, Schattenkarte und Nachbearbeitung
 * (Bloom, Vignette) in einstellbarer 3D-Auflösung. Wie schwer das wird, bestimmt {@link Grafik}.
 *
 * Alle Farben sind bläulich (Blau ist immer der stärkste Anteil): Der Test sucht auf dem Bildschirm nach grünen,
 * gelben, orangen und roten Flächen (Knopf von Nova Lauf, Hitze-Pille von Nova Leistung). Oben bleibt ein
 * dunkler HUD-Streifen (#222222) frei, wo diese Anzeigen sitzen.
 */
final class Szene implements GLSurfaceView.Renderer {
    private static final String TAG = "SpielAttrappe";
    static final int SPIELER = 100;
    static final float HUD_ANTEIL = 0.22f;
    private static final float WELT = 120f;

    interface Zaehler { void bild(long ns); }

    private final Grafik g;
    private final Zaehler zaehler;

    volatile String fehler = "";
    volatile int drawCalls, dreiecke;

    private int progSzene, progTiefe, progPost;
    private int sMvp, sModel, sLichtMvp, sFarbe, sKamera, sLichter, sLichtPos, sLichtFarbe, sSonne, sSchatten,
            sSchattenAn, sSchattenTaps;
    private int tMvp;
    private int pBild, pSchritt, pTaps, pVignette;
    private int gelaendeVbo, gelaendeIbo, gelaendeIndizes, wuerfelVbo, quadVbo;
    private int breite = 1, hoehe = 1, fboB = 1, fboH = 1;
    private int szeneFbo, szeneTex, szeneTiefe, postFbo, postTex, schattenFbo, schattenTex, schattenTiefe;

    private float[] modelle, farben;
    private final float[] spielerModell = new float[SPIELER * 16];
    private final float[] spX = new float[SPIELER], spZ = new float[SPIELER], spVx = new float[SPIELER], spVz = new float[SPIELER];
    private final float[] proj = new float[16], view = new float[16], vp = new float[16], mvp = new float[16],
            lichtProj = new float[16], lichtView = new float[16], lichtVp = new float[16], einheit = new float[16];
    private final float[] lichtPos = new float[24], lichtFarbe = new float[24];
    private final float[] sonne = {0.4f, 0.8f, 0.3f};
    private final float[] kamera = new float[3];
    private long startNs, letztesNs;
    private int bildNr;

    Szene(Grafik g, Zaehler zaehler) {
        this.g = g;
        this.zaehler = zaehler;
    }

    static float hoeheBei(float x, float z) {
        return 6f * (float) Math.sin(x * 0.05f) * (float) Math.cos(z * 0.04f) + 3f * (float) Math.sin(x * 0.13f + z * 0.07f);
    }

    // ------------------------------------------------------------------ Shader

    private static final String SZENE_VS =
            "uniform mat4 uMvp; uniform mat4 uModel; uniform mat4 uLichtMvp;\n"
            + "attribute vec3 aPos; attribute vec3 aNormal;\n"
            + "varying vec3 vWelt; varying vec3 vNormal; varying vec4 vLicht;\n"
            + "void main() {\n"
            + "  vec4 w = uModel * vec4(aPos, 1.0);\n"
            + "  vWelt = w.xyz;\n"
            + "  vNormal = (uModel * vec4(aNormal, 0.0)).xyz;\n"
            + "  vLicht = uLichtMvp * w;\n"
            + "  gl_Position = uMvp * vec4(aPos, 1.0);\n"
            + "}\n";

    private static final String KOPF =
            "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n";

    private static final String SZENE_FS = KOPF
            + "uniform vec3 uFarbe; uniform vec3 uKamera; uniform int uLichter;\n"
            + "uniform vec3 uLichtPos[8]; uniform vec3 uLichtFarbe[8]; uniform vec3 uSonne;\n"
            + "uniform sampler2D uSchatten; uniform float uSchattenAn; uniform float uSchattenTaps;\n"
            + "varying vec3 vWelt; varying vec3 vNormal; varying vec4 vLicht;\n"
            + "float tiefe(vec2 uv) {\n"
            + "  return dot(texture2D(uSchatten, uv), vec4(1.0, 1.0/255.0, 1.0/65025.0, 1.0/16581375.0));\n"
            + "}\n"
            + "float schatten() {\n"
            + "  if (uSchattenAn < 0.5) return 1.0;\n"
            + "  vec3 p = vLicht.xyz / vLicht.w * 0.5 + 0.5;\n"
            + "  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) return 1.0;\n"
            + "  float s = 0.0; float n = 0.0;\n"
            + "  for (int i = 0; i < 4; i++) {\n"
            + "    if (float(i) >= uSchattenTaps) break;\n"
            + "    vec2 o = (vec2(mod(float(i), 2.0), floor(float(i) / 2.0)) - 0.5) * 0.002;\n"
            + "    s += (p.z - 0.004 > tiefe(p.xy + o)) ? 0.4 : 1.0;\n"
            + "    n += 1.0;\n"
            + "  }\n"
            + "  return s / max(n, 1.0);\n"
            + "}\n"
            + "void main() {\n"
            + "  vec3 n = normalize(vNormal);\n"
            + "  vec3 v = normalize(uKamera - vWelt);\n"
            + "  float d = max(dot(n, normalize(uSonne)), 0.0) * schatten();\n"
            + "  vec3 licht = vec3(0.25) + vec3(0.75) * d;\n"
            + "  for (int i = 0; i < 8; i++) {\n"
            + "    if (i >= uLichter) break;\n"
            + "    vec3 l = uLichtPos[i] - vWelt; float e = length(l); l /= max(e, 0.001);\n"
            + "    float diff = max(dot(n, l), 0.0);\n"
            + "    float spec = pow(max(dot(n, normalize(l + v)), 0.0), 32.0);\n"
            + "    licht += uLichtFarbe[i] * (diff + spec) / (1.0 + 0.02 * e * e);\n"
            + "  }\n"
            + "  vec3 c = uFarbe * licht;\n"
            + "  c = mix(c, vec3(0.10, 0.12, 0.22), clamp(length(uKamera - vWelt) / 180.0, 0.0, 1.0));\n"
            + "  c.rg = min(c.rg, vec2(0.85));\n"
            + "  c.b = max(c.b, max(c.r, c.g) + 0.06);\n"
            + "  gl_FragColor = vec4(c, 1.0);\n"
            + "}\n";

    private static final String TIEFE_VS =
            "uniform mat4 uMvp; attribute vec3 aPos; varying float vTiefe;\n"
            + "void main() { gl_Position = uMvp * vec4(aPos, 1.0); vTiefe = gl_Position.z / gl_Position.w * 0.5 + 0.5; }\n";

    private static final String TIEFE_FS = KOPF
            + "varying float vTiefe;\n"
            + "void main() {\n"
            + "  vec4 e = fract(vTiefe * vec4(1.0, 255.0, 65025.0, 16581375.0));\n"
            + "  e -= e.yzww * vec4(1.0/255.0, 1.0/255.0, 1.0/255.0, 0.0);\n"
            + "  gl_FragColor = e;\n"
            + "}\n";

    private static final String POST_VS =
            "attribute vec2 aPos; varying vec2 vUv;\n"
            + "void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }\n";

    private static final String POST_FS = KOPF
            + "uniform sampler2D uBild; uniform vec2 uSchritt; uniform float uTaps; uniform float uVignette;\n"
            + "varying vec2 vUv;\n"
            + "void main() {\n"
            + "  vec3 c = texture2D(uBild, vUv).rgb;\n"
            + "  if (uTaps > 0.5) {\n"
            + "    vec3 s = c; float n = 1.0;\n"
            + "    for (int i = 1; i <= 4; i++) {\n"
            + "      if (float(i) > uTaps) break;\n"
            + "      vec2 o = uSchritt * float(i);\n"
            + "      s += texture2D(uBild, vUv + o).rgb + texture2D(uBild, vUv - o).rgb;\n"
            + "      n += 2.0;\n"
            + "    }\n"
            + "    c += max(s / n - 0.5, 0.0) * 0.6;\n"
            + "  }\n"
            + "  float r = length(vUv - 0.5);\n"
            + "  c *= 1.0 - uVignette * r * r;\n"
            + "  c.rg = min(c.rg, vec2(0.85));\n"
            + "  c.b = max(c.b, max(c.r, c.g) + 0.06);\n"
            + "  gl_FragColor = vec4(c, 1.0);\n"
            + "}\n";

    // ------------------------------------------------------------------ Aufbau

    @Override
    public void onSurfaceCreated(GL10 unused, EGLConfig config) {
        GLES20.glDisable(GLES20.GL_DITHER);
        progSzene = programm(SZENE_VS, SZENE_FS, "aPos", "aNormal");
        sMvp = GLES20.glGetUniformLocation(progSzene, "uMvp");
        sModel = GLES20.glGetUniformLocation(progSzene, "uModel");
        sLichtMvp = GLES20.glGetUniformLocation(progSzene, "uLichtMvp");
        sFarbe = GLES20.glGetUniformLocation(progSzene, "uFarbe");
        sKamera = GLES20.glGetUniformLocation(progSzene, "uKamera");
        sLichter = GLES20.glGetUniformLocation(progSzene, "uLichter");
        sLichtPos = GLES20.glGetUniformLocation(progSzene, "uLichtPos");
        sLichtFarbe = GLES20.glGetUniformLocation(progSzene, "uLichtFarbe");
        sSonne = GLES20.glGetUniformLocation(progSzene, "uSonne");
        sSchatten = GLES20.glGetUniformLocation(progSzene, "uSchatten");
        sSchattenAn = GLES20.glGetUniformLocation(progSzene, "uSchattenAn");
        sSchattenTaps = GLES20.glGetUniformLocation(progSzene, "uSchattenTaps");
        progTiefe = programm(TIEFE_VS, TIEFE_FS, "aPos");
        tMvp = GLES20.glGetUniformLocation(progTiefe, "uMvp");
        progPost = programm(POST_VS, POST_FS, "aPos");
        pBild = GLES20.glGetUniformLocation(progPost, "uBild");
        pSchritt = GLES20.glGetUniformLocation(progPost, "uSchritt");
        pTaps = GLES20.glGetUniformLocation(progPost, "uTaps");
        pVignette = GLES20.glGetUniformLocation(progPost, "uVignette");

        baueGelaende();
        wuerfelVbo = vbo(wuerfel());
        quadVbo = vbo(new float[]{-1, -1, 1, -1, -1, 1, 1, 1});
        baueObjekte();
        Matrix.setIdentityM(einheit, 0);

        float[][] f = {{0.25f, 0.30f, 0.90f}, {0.45f, 0.30f, 0.95f}, {0.20f, 0.45f, 0.90f}, {0.35f, 0.35f, 1.00f},
                {0.30f, 0.25f, 0.85f}, {0.25f, 0.40f, 0.95f}, {0.40f, 0.40f, 0.90f}, {0.30f, 0.35f, 0.80f}};
        for (int i = 0; i < 8; i++) System.arraycopy(f[i], 0, lichtFarbe, i * 3, 3);
        float l = (float) Math.sqrt(sonne[0] * sonne[0] + sonne[1] * sonne[1] + sonne[2] * sonne[2]);
        Matrix.orthoM(lichtProj, 0, -WELT - 10, WELT + 10, -WELT - 10, WELT + 10, 1f, 500f);
        Matrix.setLookAtM(lichtView, 0, sonne[0] / l * 250, sonne[1] / l * 250, sonne[2] / l * 250, 0, 0, 0, 0, 1, 0);
        Matrix.multiplyMM(lichtVp, 0, lichtProj, 0, lichtView, 0);
        if (g.schatten > 0) {
            int[] fb = fbo(g.schatten, g.schatten, true);
            schattenFbo = fb[0]; schattenTex = fb[1]; schattenTiefe = fb[2];
        }
        startNs = System.nanoTime();
        pruefeGl("Aufbau");
    }

    @Override
    public void onSurfaceChanged(GL10 unused, int w, int h) {
        breite = Math.max(1, w);
        hoehe = Math.max(1, h);
        fboB = Math.max(1, breite * g.aufloesung / 100);
        fboH = Math.max(1, hoehe * g.aufloesung / 100);
        loesche(szeneFbo, szeneTex, szeneTiefe);
        loesche(postFbo, postTex, 0);
        int[] a = fbo(fboB, fboH, true);
        szeneFbo = a[0]; szeneTex = a[1]; szeneTiefe = a[2];
        if (g.nachbearbeitung >= 2) {
            int[] b = fbo(fboB, fboH, false);
            postFbo = b[0]; postTex = b[1];
        }
        pruefeGl("Größe");
    }

    // ------------------------------------------------------------------ Ein Bild

    @Override
    public void onDrawFrame(GL10 unused) {
        long ns = System.nanoTime();
        if (g.fpsLimit < 60 && letztesNs > 0) {          // 60 und mehr begrenzt der Bildschirm selbst
            long rest = 1_000_000_000L / g.fpsLimit - (ns - letztesNs) - 500_000L;
            if (rest > 0) {
                try { Thread.sleep(rest / 1_000_000L, (int) (rest % 1_000_000L)); } catch (InterruptedException ignored) { }
                ns = System.nanoTime();
            }
        }
        float dt = letztesNs == 0 ? 0f : Math.min(0.1f, (ns - letztesNs) / 1e9f);
        letztesNs = ns;
        zaehler.bild(ns);
        float t = (ns - startNs) / 1e9f;

        bewegeSpieler(dt);
        stelleKamera(t);
        int calls = 0, tris = 0;

        // 1) Schattenkarte aus Sicht der Sonne
        if (g.schatten > 0) {
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, schattenFbo);
            GLES20.glViewport(0, 0, g.schatten, g.schatten);
            GLES20.glClearColor(1f, 1f, 1f, 1f);
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT | GLES20.GL_DEPTH_BUFFER_BIT);
            GLES20.glEnable(GLES20.GL_DEPTH_TEST);
            GLES20.glUseProgram(progTiefe);
            GLES20.glDisableVertexAttribArray(1);
            bindeGelaende();
            Matrix.multiplyMM(mvp, 0, lichtVp, 0, einheit, 0);
            GLES20.glUniformMatrix4fv(tMvp, 1, false, mvp, 0);
            GLES20.glDrawElements(GLES20.GL_TRIANGLES, gelaendeIndizes, GLES20.GL_UNSIGNED_SHORT, 0);
            bindeWuerfel();
            for (int i = 0; i < g.objekte; i++) {
                Matrix.multiplyMM(mvp, 0, lichtVp, 0, modelle, i * 16);
                GLES20.glUniformMatrix4fv(tMvp, 1, false, mvp, 0);
                GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, 36);
            }
            for (int i = 0; i < SPIELER; i++) {
                Matrix.multiplyMM(mvp, 0, lichtVp, 0, spielerModell, i * 16);
                GLES20.glUniformMatrix4fv(tMvp, 1, false, mvp, 0);
                GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, 36);
            }
            calls += 1 + g.objekte + SPIELER;
            tris += gelaendeIndizes / 3 + (g.objekte + SPIELER) * 12;
        }

        // 2) Szene in der eingestellten 3D-Auflösung
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, szeneFbo);
        GLES20.glViewport(0, 0, fboB, fboH);
        GLES20.glClearColor(0.10f, 0.12f, 0.22f, 1f);
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT | GLES20.GL_DEPTH_BUFFER_BIT);
        GLES20.glEnable(GLES20.GL_DEPTH_TEST);
        GLES20.glUseProgram(progSzene);
        GLES20.glUniformMatrix4fv(sLichtMvp, 1, false, lichtVp, 0);
        GLES20.glUniform3f(sKamera, kamera[0], kamera[1], kamera[2]);
        GLES20.glUniform3f(sSonne, sonne[0], sonne[1], sonne[2]);
        GLES20.glUniform1i(sLichter, g.lichter);
        GLES20.glUniform3fv(sLichtPos, 8, lichtPos, 0);
        GLES20.glUniform3fv(sLichtFarbe, 8, lichtFarbe, 0);
        GLES20.glUniform1f(sSchattenAn, g.schatten > 0 ? 1f : 0f);
        GLES20.glUniform1f(sSchattenTaps, g.schatten >= 1024 ? 4f : 1f);
        GLES20.glActiveTexture(GLES20.GL_TEXTURE1);
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, schattenTex);
        GLES20.glUniform1i(sSchatten, 1);

        bindeGelaende();
        GLES20.glEnableVertexAttribArray(1);
        GLES20.glVertexAttribPointer(1, 3, GLES20.GL_FLOAT, false, 24, 12);
        zeichne(einheit, 0, 0.34f, 0.40f, 0.62f);
        GLES20.glDrawElements(GLES20.GL_TRIANGLES, gelaendeIndizes, GLES20.GL_UNSIGNED_SHORT, 0);
        bindeWuerfel();
        GLES20.glEnableVertexAttribArray(1);
        GLES20.glVertexAttribPointer(1, 3, GLES20.GL_FLOAT, false, 24, 12);
        for (int i = 0; i < g.objekte; i++) {
            zeichne(modelle, i * 16, farben[i * 3], farben[i * 3 + 1], farben[i * 3 + 2]);
            GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, 36);
        }
        for (int i = 0; i < SPIELER; i++) {
            zeichne(spielerModell, i * 16, 0.55f, 0.50f, 0.95f);
            GLES20.glDrawArrays(GLES20.GL_TRIANGLES, 0, 36);
        }
        calls += 1 + g.objekte + SPIELER;
        tris += gelaendeIndizes / 3 + (g.objekte + SPIELER) * 12;

        // 3) Nachbearbeitung und auf den Bildschirm
        GLES20.glDisable(GLES20.GL_DEPTH_TEST);
        GLES20.glUseProgram(progPost);
        GLES20.glDisableVertexAttribArray(1);
        GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, quadVbo);
        GLES20.glEnableVertexAttribArray(0);
        GLES20.glVertexAttribPointer(0, 2, GLES20.GL_FLOAT, false, 8, 0);
        GLES20.glActiveTexture(GLES20.GL_TEXTURE0);
        GLES20.glUniform1i(pBild, 0);
        if (g.nachbearbeitung >= 2) {
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, postFbo);
            GLES20.glViewport(0, 0, fboB, fboH);
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, szeneTex);
            GLES20.glUniform2f(pSchritt, 1.5f / fboB, 0f);
            GLES20.glUniform1f(pTaps, 4f);
            GLES20.glUniform1f(pVignette, 0f);
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0);
            GLES20.glViewport(0, 0, breite, hoehe);
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, postTex);
            GLES20.glUniform2f(pSchritt, 0f, 1.5f / fboH);
            GLES20.glUniform1f(pTaps, 4f);
            GLES20.glUniform1f(pVignette, 0.7f);
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
            calls += 2;
        } else {
            GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0);
            GLES20.glViewport(0, 0, breite, hoehe);
            GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, szeneTex);
            GLES20.glUniform2f(pSchritt, 1.5f / fboB, 0f);
            GLES20.glUniform1f(pTaps, g.nachbearbeitung == 1 ? 2f : 0f);
            GLES20.glUniform1f(pVignette, g.nachbearbeitung == 1 ? 0.6f : 0f);
            GLES20.glDrawArrays(GLES20.GL_TRIANGLE_STRIP, 0, 4);
            calls += 1;
        }

        // 4) HUD-Streifen oben (dort sitzen Spiel-Anzeigen – und die Anzeigen von Nova Lauf/Leistung)
        int hud = Math.round(hoehe * HUD_ANTEIL);
        GLES20.glEnable(GLES20.GL_SCISSOR_TEST);
        GLES20.glScissor(0, hoehe - hud, breite, hud);
        GLES20.glClearColor(0x22 / 255f, 0x22 / 255f, 0x22 / 255f, 1f);
        GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT);
        GLES20.glDisable(GLES20.GL_SCISSOR_TEST);

        drawCalls = calls;
        dreiecke = tris;
        if (++bildNr % 120 == 1) pruefeGl("Bild " + bildNr);
    }

    private void zeichne(float[] modell, int off, float r, float gr, float b) {
        Matrix.multiplyMM(mvp, 0, vp, 0, modell, off);
        GLES20.glUniformMatrix4fv(sMvp, 1, false, mvp, 0);
        GLES20.glUniformMatrix4fv(sModel, 1, false, modell, off);
        GLES20.glUniform3f(sFarbe, r, gr, b);
    }

    private void bindeGelaende() {
        GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, gelaendeVbo);
        GLES20.glBindBuffer(GLES20.GL_ELEMENT_ARRAY_BUFFER, gelaendeIbo);
        GLES20.glEnableVertexAttribArray(0);
        GLES20.glVertexAttribPointer(0, 3, GLES20.GL_FLOAT, false, 24, 0);
    }

    private void bindeWuerfel() {
        GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, wuerfelVbo);
        GLES20.glEnableVertexAttribArray(0);
        GLES20.glVertexAttribPointer(0, 3, GLES20.GL_FLOAT, false, 24, 0);
    }

    // ------------------------------------------------------------------ Spiel-Logik

    /** 100 Spieler laufen herum und weichen einander aus (wie die Spiel-Logik einer Runde). */
    private void bewegeSpieler(float dt) {
        for (int i = 0; i < SPIELER; i++) {
            float ax = 0, az = 0;
            for (int j = 0; j < SPIELER; j++) {
                if (i == j) continue;
                float dx = spX[i] - spX[j], dz = spZ[i] - spZ[j], d2 = dx * dx + dz * dz;
                if (d2 < 9f && d2 > 0.0001f) { ax += dx / d2; az += dz / d2; }
            }
            spVx[i] += ax * dt * 5f;
            spVz[i] += az * dt * 5f;
            float v = (float) Math.sqrt(spVx[i] * spVx[i] + spVz[i] * spVz[i]);
            if (v > 8f) { spVx[i] *= 8f / v; spVz[i] *= 8f / v; }
            spX[i] += spVx[i] * dt;
            spZ[i] += spVz[i] * dt;
            if (spX[i] < -WELT + 5 || spX[i] > WELT - 5) spVx[i] = -spVx[i];
            if (spZ[i] < -WELT + 5 || spZ[i] > WELT - 5) spVz[i] = -spVz[i];
            int o = i * 16;
            Matrix.setIdentityM(spielerModell, o);
            Matrix.translateM(spielerModell, o, spX[i], hoeheBei(spX[i], spZ[i]), spZ[i]);
            Matrix.scaleM(spielerModell, o, 0.8f, 1.8f, 0.8f);
        }
    }

    private void stelleKamera(float t) {
        float a = t * 0.08f;
        float cx = 70f * (float) Math.cos(a), cz = 70f * (float) Math.sin(a);
        float lx = 70f * (float) Math.cos(a + 0.25f), lz = 70f * (float) Math.sin(a + 0.25f);
        kamera[0] = cx;
        kamera[1] = hoeheBei(cx, cz) + 9f;
        kamera[2] = cz;
        Matrix.setLookAtM(view, 0, cx, kamera[1], cz, lx, hoeheBei(lx, lz) + 6f, lz, 0, 1, 0);
        Matrix.perspectiveM(proj, 0, 65f, breite / (float) hoehe, 0.5f, 300f);
        Matrix.multiplyMM(vp, 0, proj, 0, view, 0);
        for (int i = 0; i < 8; i++) {
            lichtPos[i * 3] = cx + 20f * (float) Math.cos(t * 0.7f + i);
            lichtPos[i * 3 + 1] = kamera[1] - 3f + 3f * (float) Math.sin(t + i);
            lichtPos[i * 3 + 2] = cz + 20f * (float) Math.sin(t * 0.7f + i);
        }
    }

    // ------------------------------------------------------------------ Geometrie

    private void baueGelaende() {
        int n = g.gelaende;
        float schritt = 2 * WELT / (n - 1);
        float[] v = new float[n * n * 6];
        for (int j = 0; j < n; j++) {
            for (int i = 0; i < n; i++) {
                float x = -WELT + i * schritt, z = -WELT + j * schritt;
                float nx = -(hoeheBei(x + 0.5f, z) - hoeheBei(x - 0.5f, z));
                float nz = -(hoeheBei(x, z + 0.5f) - hoeheBei(x, z - 0.5f));
                float l = (float) Math.sqrt(nx * nx + 1 + nz * nz);
                int k = (j * n + i) * 6;
                v[k] = x; v[k + 1] = hoeheBei(x, z); v[k + 2] = z;
                v[k + 3] = nx / l; v[k + 4] = 1 / l; v[k + 5] = nz / l;
            }
        }
        short[] idx = new short[(n - 1) * (n - 1) * 6];
        int k = 0;
        for (int j = 0; j < n - 1; j++) {
            for (int i = 0; i < n - 1; i++) {
                int a = j * n + i, b = a + 1, c = a + n, d = c + 1;
                idx[k++] = (short) a; idx[k++] = (short) c; idx[k++] = (short) b;
                idx[k++] = (short) b; idx[k++] = (short) c; idx[k++] = (short) d;
            }
        }
        gelaendeVbo = vbo(v);
        ShortBuffer sb = ByteBuffer.allocateDirect(idx.length * 2).order(ByteOrder.nativeOrder()).asShortBuffer();
        sb.put(idx).position(0);
        int[] id = new int[1];
        GLES20.glGenBuffers(1, id, 0);
        GLES20.glBindBuffer(GLES20.GL_ELEMENT_ARRAY_BUFFER, id[0]);
        GLES20.glBufferData(GLES20.GL_ELEMENT_ARRAY_BUFFER, idx.length * 2, sb, GLES20.GL_STATIC_DRAW);
        gelaendeIbo = id[0];
        gelaendeIndizes = idx.length;
    }

    private void baueObjekte() {
        Random r = new Random(42);
        modelle = new float[g.objekte * 16];
        farben = new float[g.objekte * 3];
        for (int i = 0; i < g.objekte; i++) {
            float x = (r.nextFloat() * 2 - 1) * (WELT - 5), z = (r.nextFloat() * 2 - 1) * (WELT - 5);
            int o = i * 16;
            Matrix.setIdentityM(modelle, o);
            Matrix.translateM(modelle, o, x, hoeheBei(x, z) - 0.5f, z);
            Matrix.rotateM(modelle, o, r.nextFloat() * 90f, 0, 1, 0);
            Matrix.scaleM(modelle, o, 2 + r.nextFloat() * 5, 3 + r.nextFloat() * 14, 2 + r.nextFloat() * 5);
            float hell = 0.6f + r.nextFloat() * 0.4f;
            farben[i * 3] = (0.30f + r.nextFloat() * 0.2f) * hell;
            farben[i * 3 + 1] = (0.30f + r.nextFloat() * 0.2f) * hell;
            farben[i * 3 + 2] = (0.70f + r.nextFloat() * 0.3f) * hell;
        }
        for (int i = 0; i < SPIELER; i++) {
            spX[i] = (r.nextFloat() * 2 - 1) * (WELT - 10);
            spZ[i] = (r.nextFloat() * 2 - 1) * (WELT - 10);
            spVx[i] = (r.nextFloat() * 2 - 1) * 6f;
            spVz[i] = (r.nextFloat() * 2 - 1) * 6f;
        }
    }

    /** Würfel 1×1×1, steht auf y = 0; je Ecke Position + Normale. */
    private static float[] wuerfel() {
        float[][][] seiten = {   // Normale, u, w (u × w = Normale)
                {{1, 0, 0}, {0, 1, 0}, {0, 0, 1}}, {{-1, 0, 0}, {0, 0, 1}, {0, 1, 0}},
                {{0, 1, 0}, {0, 0, 1}, {1, 0, 0}}, {{0, -1, 0}, {1, 0, 0}, {0, 0, 1}},
                {{0, 0, 1}, {1, 0, 0}, {0, 1, 0}}, {{0, 0, -1}, {0, 1, 0}, {1, 0, 0}}};
        float[][] ecken = {{-1, -1}, {1, -1}, {1, 1}, {-1, -1}, {1, 1}, {-1, 1}};
        float[] v = new float[36 * 6];
        int k = 0;
        for (float[][] s : seiten) {
            for (float[] e : ecken) {
                for (int a = 0; a < 3; a++) {
                    v[k + a] = 0.5f * (s[0][a] + e[0] * s[1][a] + e[1] * s[2][a]) + (a == 1 ? 0.5f : 0f);
                    v[k + 3 + a] = s[0][a];
                }
                k += 6;
            }
        }
        return v;
    }

    // ------------------------------------------------------------------ GL-Helfer

    private static int vbo(float[] daten) {
        FloatBuffer fb = ByteBuffer.allocateDirect(daten.length * 4).order(ByteOrder.nativeOrder()).asFloatBuffer();
        fb.put(daten).position(0);
        int[] id = new int[1];
        GLES20.glGenBuffers(1, id, 0);
        GLES20.glBindBuffer(GLES20.GL_ARRAY_BUFFER, id[0]);
        GLES20.glBufferData(GLES20.GL_ARRAY_BUFFER, daten.length * 4, fb, GLES20.GL_STATIC_DRAW);
        return id[0];
    }

    /** Framebuffer mit Farb-Textur (und Tiefenpuffer) → {fbo, textur, tiefe}. */
    private int[] fbo(int w, int h, boolean mitTiefe) {
        int[] id = new int[1];
        GLES20.glGenTextures(1, id, 0);
        int tex = id[0];
        GLES20.glBindTexture(GLES20.GL_TEXTURE_2D, tex);
        GLES20.glTexImage2D(GLES20.GL_TEXTURE_2D, 0, GLES20.GL_RGBA, w, h, 0, GLES20.GL_RGBA, GLES20.GL_UNSIGNED_BYTE, null);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MIN_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_MAG_FILTER, GLES20.GL_LINEAR);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_S, GLES20.GL_CLAMP_TO_EDGE);
        GLES20.glTexParameteri(GLES20.GL_TEXTURE_2D, GLES20.GL_TEXTURE_WRAP_T, GLES20.GL_CLAMP_TO_EDGE);
        int tiefe = 0;
        if (mitTiefe) {
            GLES20.glGenRenderbuffers(1, id, 0);
            tiefe = id[0];
            GLES20.glBindRenderbuffer(GLES20.GL_RENDERBUFFER, tiefe);
            GLES20.glRenderbufferStorage(GLES20.GL_RENDERBUFFER, GLES20.GL_DEPTH_COMPONENT16, w, h);
        }
        GLES20.glGenFramebuffers(1, id, 0);
        int fb = id[0];
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, fb);
        GLES20.glFramebufferTexture2D(GLES20.GL_FRAMEBUFFER, GLES20.GL_COLOR_ATTACHMENT0, GLES20.GL_TEXTURE_2D, tex, 0);
        if (mitTiefe) {
            GLES20.glFramebufferRenderbuffer(GLES20.GL_FRAMEBUFFER, GLES20.GL_DEPTH_ATTACHMENT, GLES20.GL_RENDERBUFFER, tiefe);
        }
        int st = GLES20.glCheckFramebufferStatus(GLES20.GL_FRAMEBUFFER);
        if (st != GLES20.GL_FRAMEBUFFER_COMPLETE) merke("Framebuffer " + w + "x" + h + " unvollständig: 0x" + Integer.toHexString(st));
        GLES20.glBindFramebuffer(GLES20.GL_FRAMEBUFFER, 0);
        return new int[]{fb, tex, tiefe};
    }

    private static void loesche(int fb, int tex, int tiefe) {
        if (fb != 0) GLES20.glDeleteFramebuffers(1, new int[]{fb}, 0);
        if (tex != 0) GLES20.glDeleteTextures(1, new int[]{tex}, 0);
        if (tiefe != 0) GLES20.glDeleteRenderbuffers(1, new int[]{tiefe}, 0);
    }

    private int shader(int typ, String code) {
        int s = GLES20.glCreateShader(typ);
        GLES20.glShaderSource(s, code);
        GLES20.glCompileShader(s);
        int[] ok = new int[1];
        GLES20.glGetShaderiv(s, GLES20.GL_COMPILE_STATUS, ok, 0);
        if (ok[0] == 0) merke("Shader: " + GLES20.glGetShaderInfoLog(s));
        return s;
    }

    private int programm(String vs, String fs, String... attribute) {
        int p = GLES20.glCreateProgram();
        GLES20.glAttachShader(p, shader(GLES20.GL_VERTEX_SHADER, vs));
        GLES20.glAttachShader(p, shader(GLES20.GL_FRAGMENT_SHADER, fs));
        for (int i = 0; i < attribute.length; i++) GLES20.glBindAttribLocation(p, i, attribute[i]);
        GLES20.glLinkProgram(p);
        int[] ok = new int[1];
        GLES20.glGetProgramiv(p, GLES20.GL_LINK_STATUS, ok, 0);
        if (ok[0] == 0) merke("Programm: " + GLES20.glGetProgramInfoLog(p));
        return p;
    }

    private void pruefeGl(String wo) {
        int e = GLES20.glGetError();
        if (e != GLES20.GL_NO_ERROR) merke("GL-Fehler 0x" + Integer.toHexString(e) + " (" + wo + ")");
    }

    private void merke(String f) {
        Log.e(TAG, f);
        if (fehler.length() < 400) fehler = fehler + (fehler.isEmpty() ? "" : " | ") + f.trim();
    }
}
