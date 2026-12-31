// Jahreszeiten: Schnee, Herbstlaub und Frühlingsblüte als Shader-Zusatz auf allen Weltmaterialien.
// Alles hängt an drei gemeinsamen Uniforms – die Jahreszeit wechselt sofort, ohne die Welt neu zu bauen.
import * as THREE from '../lib/three.module.min.js';

export const SEASONS = ['spring', 'summer', 'autumn', 'winter'];
export const SEASON_NAMES = { spring: 'Frühling', summer: 'Sommer', autumn: 'Herbst', winter: 'Winter' };
// meteorologische Jahreszeit nach Datum
export const seasonOfDate = (d = new Date()) => SEASONS[Math.floor(((d.getMonth() + 10) % 12) / 3)];

// uSnow/uAut/uSpr 0…1, uFall = Schneefall gerade (0…1), tSN = Rauschkarte
export const seasonUniforms = noise => ({ uSnow: { value: 0 }, uAut: { value: 0 }, uSpr: { value: 0 }, uFall: { value: 0 }, tSN: { value: noise || null } });

const DECL = 'uniform float uSnow, uAut, uSpr, uFall; uniform sampler2D tSN;\n';

// Zusatz an ein Lambert-/Standard-Material hängen (nach evtl. vorhandenen eigenen Shader-Änderungen).
// code: GLSL, das `snowK` (Schneedecke 0…1) aus der Weltnormale `sN` bestimmt; bekommt Zugriff auf alles davor.
function patch(mat, U, key, code, extra = {}) {
  if (mat.userData.season) return;
  mat.userData.season = key;
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey();
  mat.onBeforeCompile = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    Object.assign(sh.uniforms, U);
    if (extra.vert) sh.vertexShader = extra.vert(sh.vertexShader);
    sh.fragmentShader = DECL + (extra.decl || '') + sh.fragmentShader.replace('#include <emissivemap_fragment>', `
      if (uSnow > 0.001${extra.always ? ' || true' : ''}) {
        vec3 sN = inverseTransformDirection(normal, viewMatrix);
        float snowK = 0.0, snowV = 1.0;
        ${code}
        snowK = clamp(snowK * uSnow, 0.0, 1.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.85, 0.93) * snowV, snowK);
        #ifdef STANDARD
          roughnessFactor = mix(roughnessFactor, 0.72, snowK);
        #endif
      }
      #include <emissivemap_fragment>`);
  };
  mat.customProgramCacheKey = () => prevKey + '|s-' + key;
  mat.needsUpdate = true;
}

// Dächer, Felsen, Zäune, Zelte, Bäume …: Schnee liegt auf allem, was nach oben zeigt
export const snowGeneric = (mat, U) => patch(mat, U, 'std', 'snowK = smoothstep(0.35, 0.72, sN.y) * 0.96;');

// Gelände: geschlossene Decke mit verwehtem Rand an Hängen, kein Schnee am Strand; dunkle Flecken aus dem
// vorberechneten Schatten (Vertexfarben) bleiben als blaue Schatten sichtbar
export const snowTerrain = (mat, U) => patch(mat, U, 'gel', `
  vec2 sw = vSW.xz;
  float n1 = texture2D(tSN, sw * 0.0113).r, n2 = texture2D(tSN, sw * 0.071).r;
  float lum = dot(vColor.rgb, vec3(0.3333));
  snowK = smoothstep(0.62, 0.80, sN.y + (n2 - 0.5) * 0.22) * smoothstep(1.3, 3.0, vSW.y + (n1 - 0.5) * 2.0);
  snowK *= 1.0 - 0.30 * smoothstep(0.62, 0.80, n1 * 0.6 + n2 * 0.4) * (1.0 - uFall);
  snowV = mix(0.62, 1.04, smoothstep(0.08, 0.42, lum)) * (0.95 + 0.1 * n2);`, {
  decl: 'varying vec3 vSW;\n',
  vert: v => 'varying vec3 vSW;\n' + v.replace('#include <begin_vertex>', '#include <begin_vertex>\n vSW = (modelMatrix * vec4(transformed, 1.0)).xyz;'),
});

// Straßen: geräumt, Schnee am Rand und zwischen den Fahrspuren; bei Schneefall zieht die Decke zu, die Spuren bleiben
export const snowRoad = (mat, U, dirt) => patch(mat, U, dirt ? 'str-d' : 'str-a', `
  float u = abs(vMapUv.x - 0.5) * 2.0;
  float n1 = texture2D(tSN, vSW.xz * 0.035).r, n2 = texture2D(tSN, vSW.xz * 0.21).r;
  float n = n1 * 0.55 + n2 * 0.45;
  float rand = smoothstep(0.80, 1.0, u + (n - 0.5) * 0.45);
  float spur = smoothstep(0.10, 0.02, abs(u - 0.28)) + smoothstep(0.10, 0.02, abs(u - 0.66));
  float deck = smoothstep(0.52, 0.80, n + uFall * 0.34${dirt ? ' + 0.20' : ''}) * (${dirt ? '0.62' : '0.40'} + 0.38 * uFall) * (1.0 - 0.72 * clamp(spur, 0.0, 1.0));
  snowK = max(rand * 0.95, deck);`, {
  decl: 'varying vec3 vSW;\n',
  vert: v => 'varying vec3 vSW;\n' + v.replace('#include <begin_vertex>', '#include <begin_vertex>\n vSW = (modelMatrix * vec4(transformed, 1.0)).xyz;'),
});

// Fotobäume (Imposter): Schnee auf den Zweigen; Laubbäume (uDec = 1) färben sich im Herbst gelb/orange/rot (je Baum),
// blühen im Frühling zum Teil und verlieren im Winter den Großteil der Blätter
export const LEAF_GLSL = `
  if (uDec > 0.5 && uAut + uSpr + uSnow > 0.01) {
    vec3 c0 = diffuseColor.rgb;
    float lum = dot(c0, vec3(0.30, 0.55, 0.15));
    float leaf = smoothstep(-0.01, 0.05, c0.g - max(c0.r * 0.93, c0.b * 1.02));
    vec3 aut = vTreeR < 0.38 ? vec3(1.75, 1.10, 0.18) : vTreeR < 0.74 ? vec3(1.75, 0.68, 0.12) : vec3(1.35, 0.32, 0.14);
    diffuseColor.rgb = mix(diffuseColor.rgb, aut * lum * 1.25, uAut * leaf * 0.92);
    if (vTreeR > 0.62) diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(1.0, 0.72, 0.82), vec3(1.0, 0.95, 0.96), step(0.82, vTreeR)) * (0.22 + lum * 2.2), uSpr * leaf * 0.8);
    if (uSnow > 0.5) {
      float hole = fract(sin(dot(floor(vMapUv * 420.0), vec2(12.9898, 78.233))) * 43758.5453);
      if (leaf > 0.3 && hole < 0.62) diffuseColor.a = 0.0;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.33, 0.25) * (0.35 + lum * 2.4), leaf * 0.85);
    }
  }`;
export const snowTree = (mat, U) => patch(mat, U, 'baum', 'snowK = smoothstep(0.22, 0.86, sN.y + (fract(sin(dot(floor(vMapUv * 300.0), vec2(41.3, 289.1))) * 9371.3) - 0.5) * 0.55) * (uDec > 0.5 ? 0.62 : 0.74) * (0.75 + 0.35 * vTreeR); snowV = 0.95;');
// Gras: Halme werden nur bereift (die Büschel selbst stehen im Winter viel lichter)
export const snowGrass = (mat, U) => patch(mat, U, 'gras', 'snowK = 0.34;');

// Alles in der fertig gebauten Welt anhängen, was noch keinen eigenen Zusatz hat
export function patchWorld(root, U) {
  root.traverse(o => {
    if (!o.isMesh || o.userData.noSeason) return;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m || m.userData.season || m.transparent || m.isShaderMaterial || !(m.isMeshStandardMaterial || m.isMeshLambertMaterial)) continue;
      snowGeneric(m, U);
    }
  });
}

// Schneeflocken bzw. fallende Blätter rund um die Kamera
export class Flocken {
  constructor(scene, n, leaves = false) {
    this.n = n; this.leaves = leaves; this.t = 0; this.init = false;
    this.pos = new Float32Array(n * 3); this.ph = Float32Array.from({ length: n }, () => Math.random() * 6.28);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    if (leaves) {
      const cols = [[0.85, 0.5, 0.08], [0.8, 0.28, 0.05], [0.55, 0.12, 0.05], [0.75, 0.62, 0.12]], c = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) c.set(cols[i % 4], i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    }
    const cv = document.createElement('canvas'); cv.width = cv.height = 32;
    const x = cv.getContext('2d');
    if (leaves) { x.fillStyle = '#fff'; x.beginPath(); x.ellipse(16, 16, 13, 6.5, 0.7, 0, 7); x.fill(); }
    else { const r = x.createRadialGradient(16, 16, 0, 16, 16, 15); r.addColorStop(0, '#fff'); r.addColorStop(0.45, 'rgba(255,255,255,.85)'); r.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = r; x.fillRect(0, 0, 32, 32); }
    this.mat = new THREE.PointsMaterial({ size: leaves ? 0.2 : 0.13, map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, vertexColors: leaves, fog: false, opacity: 0 });
    this.pts = new THREE.Points(g, this.mat);
    this.pts.frustumCulled = false; this.pts.renderOrder = 40; this.pts.visible = false;
    scene.add(this.pts);
  }
  // amount 0…1 = Stärke, light = Helligkeit der Umgebung (nachts dunkler)
  update(dt, cam, amount, light = 1) {
    const on = this.pts.visible = amount > 0.02;
    if (!on) return;
    this.t += dt;
    const P = this.pos, R = this.leaves ? 30 : 26, H = this.leaves ? 12 : 15, n = this.n;
    if (!this.init) { this.init = true; for (let i = 0; i < n; i++) { P[i * 3] = cam.x + (Math.random() * 2 - 1) * R; P[i * 3 + 1] = cam.y + (Math.random() * 2 - 1) * H; P[i * 3 + 2] = cam.z + (Math.random() * 2 - 1) * R; } }
    const fall = this.leaves ? 1.1 : 2.6;
    for (let i = 0; i < n; i++) {
      const o = i * 3, ph = this.ph[i];
      let x = P[o] + (Math.sin(this.t * 1.3 + ph) * 0.9 + 1.1) * dt, y = P[o + 1] - fall * (0.7 + 0.1 * ph) * dt, z = P[o + 2] + Math.cos(this.t * 1.1 + ph * 2) * 0.8 * dt;
      // Würfel um die Kamera: wer hinausfällt, kommt auf der anderen Seite wieder herein (auch bei Sprüngen der Kamera)
      x = cam.x + ((((x - cam.x + R) % (2 * R)) + 2 * R) % (2 * R)) - R;
      y = cam.y + ((((y - cam.y + H) % (2 * H)) + 2 * H) % (2 * H)) - H;
      z = cam.z + ((((z - cam.z + R) % (2 * R)) + 2 * R) % (2 * R)) - R;
      P[o] = x; P[o + 1] = y; P[o + 2] = z;
    }
    this.pts.geometry.setDrawRange(0, Math.max(1, Math.round(n * Math.min(1, amount))));
    this.pts.geometry.attributes.position.needsUpdate = true;
    this.mat.opacity = Math.min(1, amount * 1.6) * (this.leaves ? 0.95 : 0.9);
    this.mat.color.setScalar(0.25 + 0.75 * light);
  }
}

// Karte einfärben: Winter weiß, Herbst ockerfarben, Frühling frischer (nur Landflächen, Wasser und Straßen bleiben)
export function seasonMap(base, season) {
  if (season === 'summer') return base;
  const c = document.createElement('canvas'); c.width = base.width; c.height = base.height;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(base, 0, 0);
  const im = g.getImageData(0, 0, c.width, c.height), d = im.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], gr = d[i + 1], b = d[i + 2];
    if (gr <= b || gr < r * 0.98 || gr - Math.min(r, b) < 14) continue; // nur Grünes
    const l = (r * 0.3 + gr * 0.6 + b * 0.1) / 125;
    if (season === 'winter') { d[i] = Math.min(255, 205 * l); d[i + 1] = Math.min(255, 215 * l); d[i + 2] = Math.min(255, 228 * l); }
    else if (season === 'autumn') { d[i] = Math.min(255, r * 1.55); d[i + 1] = gr * 0.92; d[i + 2] = b * 0.7; }
    else { d[i] = r * 0.95; d[i + 1] = Math.min(255, gr * 1.12); }
  }
  g.putImageData(im, 0, 0);
  return c;
}
