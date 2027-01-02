// 3D-Welt: Gelände, Straßen, Wasser, Himmel, Bäume, Stadt, Festival, Deko, Tag/Nacht.
import * as THREE from '../lib/three.module.min.js';
import { HALF, N, CELL, FESTIVAL } from './terrain.js';
import { part, merge, Builder } from './geo.js';
import { clamp, lerp, smoothstep, fbm, perlin, mulberry32, breathe } from './util.js';
import { drawLed } from './textures.js';
import { has, merged, clone, nodeGeometry, meshOf, scene as modelScene } from './models.js';
import { seasonUniforms, patchWorld, snowTerrain, snowRoad, snowTree, snowGrass, LEAF_GLSL } from './jahreszeit.js';

const lin = v => Math.pow(v, 2.2);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
const _c = new THREE.Color();
const _at = {};
// Wildblumen: Weiß, Gelb, Violett, Mohnrot, Himmelblau, Rosa
const FLOWER_COLS = [0xf4f1e8, 0xf6d23c, 0x9c6ad6, 0xd8342c, 0x6fa8f0, 0xf08cc0, 0xf6d23c, 0xf4f1e8];
// GLSL-Baustein gegen sichtbare Textur-Kacheln (Gelände & Straßen)
const AT_GLSL = `
// Gegen sichtbare Kacheln: zwei versetzte Lesungen, gemischt über eine weiche Rauschkarte (wechselt alle paar Meter)
uniform sampler2D tNoiseAT; uniform float uAT;
vec3 atTex(sampler2D t, vec2 uv) {
  if (uAT < 0.5) return texture2D(t, uv).rgb;
  float l = texture2D(tNoiseAT, uv * 0.0071).x * 8.0, i = floor(l), f = fract(l);
  vec2 oa = sin(vec2(3.0, 7.0) * i), ob = sin(vec2(3.0, 7.0) * (i + 1.0));
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  vec3 a = textureGrad(t, uv + oa, dx, dy).rgb, b = textureGrad(t, uv + ob, dx, dy).rgb;
  return mix(a, b, smoothstep(0.2, 0.8, f - 0.1 * dot(a - b, vec3(1.0))));
}
vec3 atNrm(sampler2D t, vec2 uv) {
  if (uAT < 0.5) return texture2D(t, uv).xyz;
  float l = texture2D(tNoiseAT, uv * 0.0071).x * 8.0, i = floor(l), f = fract(l);
  vec2 oa = sin(vec2(3.0, 7.0) * i), ob = sin(vec2(3.0, 7.0) * (i + 1.0));
  vec2 dx = dFdx(uv), dy = dFdy(uv);
  return mix(textureGrad(t, uv + oa, dx, dy).xyz, textureGrad(t, uv + ob, dx, dy).xyz, smoothstep(0.2, 0.8, f));
}
`;

const AO_DIST = [5, 12, 26, 55];
export const EVENT_COLORS = { race: '#7a6bff', trap: '#ff9a1f', drift: '#ff3d9a', jump: '#ffd400', speed: '#2ee6a6', chase: '#ff2e4d' };

export class Scenery {
  constructor(scene, world, T, quality) {
    this.scene = scene; this.world = world; this.T = T; this.q = quality;
    this.time = 17.2; // Startzeit: später Nachmittag
    this.night = 0;
    this.instances = {};
    this.beacons = [];
    this.glowPts = [];
    this.season = 'summer';
    this.seasonU = seasonUniforms(T.noise);
  }

  // Aufbau in Häppchen mit Fortschritt (für den Ladebildschirm)
  async buildAsync(prog = () => {}) {
    const steps = [
      ['Himmel und Licht', () => this.buildSkyAndLights(), 1],
      ['Licht und Schatten berechnen', () => this.bakeShade(), 2],
      ['Gelände modellieren', () => this.buildTerrain(prog, 0.06, 0.5), 10],
      ['Straßen asphaltieren', () => this.buildRoads(), 2],
      ['Meer und See füllen', () => this.buildWater(), 1],
      ['Wälder pflanzen', () => this.buildTreesM(), 3],
      ['Felsen setzen', () => this.buildRocksM(), 1],
      ['Häuser bauen', () => this.buildBuildingsM(), 2],
      ['Laternen aufstellen', () => this.buildLampsM(), 1],
      ['Festival aufbauen', () => this.buildFestivalM(), 2],
      ['Schanzen und Zäune', () => { this.buildRampsM(); this.buildSmashablesM(); }, 2],
      ['Zuschauer, Boote, Windräder', () => { this.buildCrowd(); this.buildBoats(); this.buildTurbines(); }, 1],
      ['Gras säen', () => this.buildGrass(), 1],
      ['Unterholz pflanzen', () => this.buildProps(), 1],
      ['Letzte Details', () => { this.buildClouds(); this.buildGlows(); this.buildGates(); this.chunkStatic(); patchWorld(this.scene, this.seasonU); }, 1],
    ];
    const total = steps.reduce((a, s) => a + s[2], 0);
    let done = 0;
    for (const [name, fn, w] of steps) {
      prog(done / total, name);
      await breathe(0);
      await fn();
      done += w;
    }
    prog(1, 'Fertig');
  }

  // Große, feste Instanz-Bündel (Felsen, Häuser, Laternen) in 250-m-Kacheln teilen: dann zeichnet die Grafikkarte –
  // auch für die Schattenkarte – nur Kacheln im Blickfeld und in Reichweite statt immer die ganze Insel.
  chunkStatic(cell = 250) {
    const list = [];
    this.scene.traverse(o => { if (o.isInstancedMesh && o.userData.chunk !== undefined) list.push(o); });
    const m = new THREE.Matrix4(), c = new THREE.Color(), p = new THREE.Vector3();
    this.cullChunks = [];
    for (const im of list) {
      const far = im.userData.chunk, buckets = new Map(), cs = im.userData.chunkCell || cell;
      for (let i = 0; i < im.count; i++) {
        im.getMatrixAt(i, m); p.setFromMatrixPosition(m);
        const k = Math.floor(p.x / cs) * 1000 + Math.floor(p.z / cs);
        let a = buckets.get(k); if (!a) buckets.set(k, a = []);
        a.push(i);
      }
      if (buckets.size < 2) { if (!im.boundingSphere) im.computeBoundingSphere(); this.cullChunks.push(im); continue; }
      const parent = im.parent;
      for (const idx of buckets.values()) {
        const ch = new THREE.InstancedMesh(im.geometry, im.material, idx.length);
        idx.forEach((i, j) => { im.getMatrixAt(i, m); ch.setMatrixAt(j, m); if (im.instanceColor) { im.getColorAt(i, c); ch.setColorAt(j, c); } });
        ch.castShadow = im.castShadow; ch.receiveShadow = im.receiveShadow; ch.renderOrder = im.renderOrder;
        ch.customDepthMaterial = im.customDepthMaterial; ch.customDistanceMaterial = im.customDistanceMaterial;
        ch.userData = { ...im.userData }; ch.layers.mask = im.layers.mask; ch.name = im.name;
        ch.position.copy(im.position); ch.quaternion.copy(im.quaternion); ch.scale.copy(im.scale);
        ch.computeBoundingSphere();
        parent.add(ch);
        this.cullChunks.push(ch);
      }
      parent.remove(im);
    }
  }

  // vorberechnete Verschattung durch Bäume, Felsen und Häuser (Raster wie die Höhenkarte)
  bakeShade() {
    if (this.q < 2) return;
    const W = this.world, G = new Float32Array(N * N);
    const add = (x, z, r, amt) => {
      const i0 = Math.max(0, Math.floor((x - r + HALF) / CELL)), i1 = Math.min(N - 1, Math.ceil((x + r + HALF) / CELL));
      const j0 = Math.max(0, Math.floor((z - r + HALF) / CELL)), j1 = Math.min(N - 1, Math.ceil((z + r + HALF) / CELL));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(-HALF + i * CELL - x, -HALF + j * CELL - z);
        if (d >= r) continue;
        const v = amt * Math.pow(1 - d / r, 1.3), k = j * N + i;
        G[k] = 1 - (1 - G[k]) * (1 - v);
      }
    };
    for (const t of W.trees) add(t.x, t.z, 3.6 * t.s + 1.2, 0.36);
    for (const r of W.rocks) add(r.x, r.z, r.s * 1.8 + 1.2, 0.32);
    for (const b of W.buildings) add(b.x, b.z, Math.max(b.w, b.d) * 0.62 + 3.5, 0.42);
    this.shade = G;
  }
  shadeAt(x, z) {
    if (!this.shade) return 0;
    const fx = clamp((x + HALF) / CELL, 0, N - 1.001), fz = clamp((z + HALF) / CELL, 0, N - 1.001);
    const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * N + i, G = this.shade;
    return (G[k] * (1 - u) + G[k + 1] * u) * (1 - v) + (G[k + N] * (1 - u) + G[k + N + 1] * u) * v;
  }
  // Horizont-Verdeckung: wie viel Himmel sieht dieser Punkt? (Senken, Hangfüße, Einschnitte → dunkler)
  horizonAO(x, z, h) {
    const W = this.world;
    let occ = 0;
    for (let a = 0; a < 8; a++) {
      const dx = Math.cos(a * 0.785398), dz = Math.sin(a * 0.785398);
      let m = 0;
      for (const d of AO_DIST) { const t = (W.baseAt(x + dx * d, z + dz * d) - h) / d; if (t > m) m = t; }
      occ += Math.atan(m);
    }
    return 1 - 0.78 * occ / (8 * 1.5708);
  }

  build() {
    this.buildSkyAndLights();
    this.buildTerrain();
    this.buildRoads();
    this.buildWater();
    this.buildTreesM();
    this.buildRocksM();
    this.buildBuildingsM();
    this.buildLampsM();
    this.buildFestivalM();
    this.buildRampsM();
    this.buildSmashablesM();
    this.buildCrowd();
    this.buildBoats();
    this.buildTurbines();
    this.buildGrass();
    this.buildClouds();
    this.buildGlows();
    this.buildGates();
    this.chunkStatic();
    patchWorld(this.scene, this.seasonU);
  }

  // Jahreszeit umschalten (sofort, ohne Neuaufbau)
  setSeason(name) {
    this.season = name;
    const U = this.seasonU;
    U.uSnow.value = name === 'winter' ? 1 : 0; U.uAut.value = name === 'autumn' ? 1 : 0; U.uSpr.value = name === 'spring' ? 1 : 0;
    this.world.snow = U.uSnow.value; // Physik: abseits der Straße rutschiger
    if (this.grass) { this.grass.cx = this.grass.cz = 1e9; this.grass.job = null; this.grass.first = false; }
    // einfache Blender-Laubbäume (niedrigste Grafik) über die Instanzfarbe
    const K = { autumn: [1.9, 0.95, 0.35], winter: [1.25, 0.95, 0.85], spring: [1.05, 1.15, 0.9] }[name] || [1, 1, 1];
    for (const t of this.treeLod || []) if (t.leaf) for (const im of [t.hi, t.lo]) {
      const a = im.instanceColor.array, b = im.userData.baseCol || (im.userData.baseCol = a.slice());
      for (let i = 0; i < a.length; i++) a[i] = b[i] * K[i % 3];
      im.instanceColor.needsUpdate = true;
    }
    this.setTime(this.time);
  }

  // ---------------------------------------------------------------- Himmel & Licht
  buildSkyAndLights() {
    const s = this.scene;
    this.sunDir = new THREE.Vector3(0.4, 0.5, 0.3).normalize();
    this.skyU = {
      zenith: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, sunCol: { value: new THREE.Color() },
      sunDir: { value: this.sunDir }, night: { value: 0 },
      time: { value: 0 }, cover: { value: 0.35 }, noiseTex: { value: this.T.noise },
    };
    const sky = new THREE.Mesh(new THREE.SphereGeometry(2600, 32, 16), new THREE.ShaderMaterial({
      uniforms: this.skyU, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix*vec4(position,1.); gl_Position = projectionMatrix*p; gl_Position.z = gl_Position.w*0.99999; }`,
      fragmentShader: `uniform vec3 zenith, horizon, sunCol, sunDir; uniform float night, time, cover; uniform sampler2D noiseTex; varying vec3 vDir;
        float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7)))*43758.5453); }
        float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * texture2D(noiseTex, p).r; p = p * 2.07 + vec2(0.13, 0.37); a *= 0.5; } return s / 0.97; }
        void main(){
          vec3 d = normalize(vDir);
          float y = max(d.y, 0.0);
          float sd = max(dot(d, sunDir), 0.0);
          vec3 col = mix(horizon, zenith, pow(y, 0.5));
          col = mix(col, horizon * 1.08, pow(1.0 - y, 8.0) * 0.6);
          col += sunCol * (pow(sd, 5.0) * 0.32 + pow(sd, 48.0) * 0.55) * (1.0 - night * 0.7);
          col += sunCol * smoothstep(0.99935, 0.99975, sd) * 6.0;
          if (d.y < 0.0) col = horizon * (1.0 + d.y * 0.5);
          // Sterne
          float cloud = 0.0;
          if (d.y > 0.005) {
            vec2 uv = d.xz / (d.y + 0.07) * 0.09 + vec2(time * 0.0016, time * 0.0007);
            float n = fbm(uv);
            float n2 = fbm(uv * 2.3 + 0.5);
            float base = clamp((n * 0.72 + n2 * 0.28 - 0.5) * 2.6 + 0.5, 0.0, 1.0);
            cloud = smoothstep(1.0 - cover, 1.0 - cover + 0.26, base) * smoothstep(0.0, 0.16, d.y);
            float thick = smoothstep(0.45, 0.95, base);
            vec3 lit = mix(horizon, vec3(1.0), 0.55) * (1.0 - night * 0.86);
            vec3 shade = mix(horizon, zenith, 0.4) * 0.55 * (1.0 - night * 0.8);
            vec3 cc = mix(lit, shade, thick * 0.85);
            cc += sunCol * pow(sd, 7.0) * (1.0 - thick) * 1.6;
            cc += sunCol * 0.25 * (1.0 - thick) * (1.0 - night);
            col = mix(col, cc, cloud * 0.96);
          }
          if (night > 0.01 && d.y > 0.0) {
            vec2 g = floor(d.xz / (d.y + 0.35) * 220.0);
            float st = step(0.996, h21(g)) * night * smoothstep(0.0, 0.3, d.y) * (1.0 - cloud);
            col += vec3(st);
          }
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    this.sky = sky; s.add(sky);

    this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x4a5a30, 1.2);
    s.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.2);
    if (this.q >= 1) {
      this.sun.castShadow = true;
      const ms = this.q >= 3 ? (this.mobile ? 2048 : 4096) : this.q >= 2 ? 2048 : 1024; // Handy: halbe Schattenkarte
      this.sun.shadow.mapSize.set(ms, ms);
      const c = this.sun.shadow.camera;
      const ext = this.q >= 3 ? 85 : 55;
      c.left = -ext; c.right = ext; c.top = ext; c.bottom = -ext; c.near = 5; c.far = 600;
      this.sun.shadow.bias = -0.0006;
      this.sun.shadow.normalBias = 0.04;
    }
    s.add(this.sun); s.add(this.sun.target);
    s.fog = new THREE.Fog(0xb8dcf5, 250, this.q >= 4 ? 2900 : this.q >= 3 ? 2300 : this.q >= 2 ? 1700 : this.q >= 1 ? 1300 : 850);
  }

  setTime(h) {
    this.time = ((h % 24) + 24) % 24;
    const K = TOD;
    let a = K[0], b = K[1];
    for (let i = 0; i < K.length - 1; i++) if (this.time >= K[i].h && this.time <= K[i + 1].h) { a = K[i]; b = K[i + 1]; break; }
    const t = (this.time - a.h) / Math.max(1e-3, b.h - a.h);
    const mix = (k) => _c.set(a[k]).lerp(new THREE.Color(b[k]), t).clone();
    const u = this.skyU;
    u.zenith.value.copy(mix('zen')); u.horizon.value.copy(mix('hor')); u.sunCol.value.copy(mix('sun'));
    const el = Math.sin((this.time - 6.3) / 13.6 * Math.PI); // -1…1
    const az = (this.time / 24) * Math.PI * 2 + 0.6;
    const elA = el * 1.05;
    this.sunDir.set(Math.cos(az) * Math.cos(elA), Math.sin(elA), Math.sin(az) * Math.cos(elA)).normalize();
    this.night = 1 - smoothstep(-0.08, 0.14, el);
    u.night.value = this.night;
    const sunI = lerp(a.sunI, b.sunI, t), hemiI = lerp(a.amb, b.amb, t);
    this.sun.intensity = sunI > 0.02 ? sunI : 0.35;
    this.sun.color.copy(sunI > 0.02 ? u.sunCol.value : new THREE.Color(0x8fa8ff));
    this.lightDir = el > 0 ? this.sunDir.clone() : new THREE.Vector3(-this.sunDir.x, Math.max(0.3, -this.sunDir.y), -this.sunDir.z).normalize();
    this.hemi.intensity = hemiI;
    this.hemi.color.copy(u.zenith.value).lerp(new THREE.Color(0xffffff), 0.45);
    this.hemi.groundColor.set(this.season === 'winter' ? 0x8d9bb0 : this.season === 'autumn' ? 0x5d4c2c : 0x4a5530).multiplyScalar(0.3 + 0.7 * (1 - this.night));
    if (this.season === 'winter') { this.sun.intensity *= 0.88; u.zenith.value.lerp(_c.set(0xb9cbe0).multiplyScalar(1 - this.night * 0.9), 0.16); }
    this.scene.fog.color.copy(u.horizon.value);
    if (this.waterU) {
      this.waterU.fogColor.value.copy(u.horizon.value);
      this.waterU.sunCol.value.copy(u.sunCol.value).multiplyScalar(sunI > 0.05 ? 1 : 0.3);
      this.waterU.skyCol.value.copy(u.zenith.value).lerp(u.horizon.value, 0.5);
      this.waterU.night.value = this.night;
    }
    if (this.facadeMat) this.facadeMat.emissiveIntensity = this.night * 1.4;
    if (this.winLitMat) this.winLitMat.emissiveIntensity = this.night * 1.3;
    if (this.lampHeadMat) { this.lampHeadMat.color.set(this.night > 0.3 ? 0xfff0c0 : 0x9a9a9a); if (this.q >= 3 && this.night > 0.3) this.lampHeadMat.color.multiplyScalar(2.4); }
    if (this.poolMat) { const on = smoothstep(0.25, 0.6, this.night); this.poolMat.uniforms.uOn.value = on; this.lampPools.visible = on > 0.01; }
    if (this.ledMat && this.q >= 3) this.ledMat.color.setScalar(1.25 + this.night * 0.9);
    // ShaderMaterial liest nur seine Uniforms (material.opacity wirkte hier nie → Lichthöfe leuchteten auch tagsüber)
    if (this.glowMat) this.glowMat.uniforms.opacity.value = this.night * (this.q >= 3 ? 0.5 : 0.9);
    if (this.cloudMat) {
      this.cloudMat.color.copy(u.horizon.value).lerp(new THREE.Color(0xffffff), 0.6 * (1 - this.night));
      this.cloudMat.opacity = 0.85 - this.night * 0.6;
    }
    this.applyWeather();
  }

  // Regen (0…1) und Blitz (0…1) auf Himmel, Licht, Nebel, Wasser und Straßen anwenden
  applyWeather() {
    const r = this.rain || 0, f = this.flash || 0, u = this.skyU, winter = this.season === 'winter';
    this.seasonU.uFall.value = winter ? smoothstep(0.35, 0.9, r) : 0;
    if (this.fogFarBase === undefined) this.fogFarBase = this.scene.fog.far;
    if (r > 0.001 || f > 0.001) {
      const grey = new THREE.Color(winter ? 0xa3adba : 0x76808d).multiplyScalar(0.18 + 0.82 * (1 - this.night));
      u.zenith.value.lerp(grey, r * 0.8);
      u.horizon.value.lerp(grey, r * 0.72);
      u.sunCol.value.multiplyScalar(1 - r * 0.92);
      this.sun.intensity *= 1 - r * 0.72;
      this.hemi.intensity *= 1 - r * 0.15;
      if (f > 0) {
        const w = new THREE.Color(0xdfe6ff);
        this.hemi.intensity += f * 2.6;
        u.zenith.value.lerp(w, f * 0.55); u.horizon.value.lerp(w, f * 0.4);
      }
      this.scene.fog.color.copy(u.horizon.value);
      if (this.waterU) {
        this.waterU.fogColor.value.copy(u.horizon.value);
        this.waterU.skyCol.value.copy(u.zenith.value).lerp(u.horizon.value, 0.5);
        this.waterU.sunCol.value.multiplyScalar(1 - r * 0.9);
      }
      if (this.cloudMat) { this.cloudMat.color.lerp(grey, r * 0.85); this.cloudMat.opacity = Math.min(1, this.cloudMat.opacity + r * 0.35); }
    }
    u.night.value = this.night * (1 - r); // keine Sterne bei Regen
    u.cover.value = 0.36 + r * 0.6;
    this.scene.fog.far = this.fogFarBase * (1 - 0.5 * r);
    this.scene.fog.near = 250 * (1 - 0.75 * r);
    const wet = smoothstep(0.3, 0.85, r) * (winter ? 0.3 : 1); // im Winter schneit es: kaum Nässe
    if (this.splatU) this.splatU.uWet.value = wet;
    for (const m of this.roadMats || []) {
      m.roughness = lerp(m.userData.dirt ? 1 : 0.93, m.userData.dirt ? 0.75 : 0.26, wet);
      m.color.setScalar(lerp(1, m.userData.dirt ? 0.7 : 0.55, wet));
      m.envMapIntensity = lerp(m.userData.dirt ? 0.4 : 0.6, 0.85, wet) * (1 - 0.75 * this.night);
    }
  }

  // ---------------------------------------------------------------- Gelände
  async buildTerrain(prog = () => {}, p0 = 0, p1 = 1) {
    const w = this.world;
    const bake = this.q >= 2;
    const step = this.q >= 4 ? 4 : this.q >= 3 ? 5 : this.q >= 2 ? 6.5 : this.q >= 1 ? 8 : 11;
    const M = Math.round((2 * HALF) / step);
    const st = (2 * HALF) / M;
    // 6×6 Kacheln mit drei Detailstufen (voll · jede 2. · jede 4. Zeile) – ferne Kacheln gröber (siehe update)
    const C = 6, per = Math.ceil(M / C / 4) * 4;
    this.terrainTiles = [];
    const mat = this.q >= 2 ? this.terrainSplat() : new THREE.MeshLambertMaterial({ vertexColors: true, map: this.T.ground });
    this.terrainMat = mat;
    snowTerrain(mat, this.seasonU);
    const col = [0, 0, 0];
    let chunk = 0;
    for (let cj = 0; cj < C; cj++) for (let ci = 0; ci < C; ci++) {
      await breathe();
      prog(p0 + (p1 - p0) * (chunk++ / (C * C)), 'Gelände modellieren · Licht berechnen');
      const i0 = ci * per, i1 = Math.min(M, (ci + 1) * per), j0 = cj * per, j1 = Math.min(M, (cj + 1) * per);
      const nx = i1 - i0 + 1, nz = j1 - j0 + 1;
      const pos = new Float32Array(nx * nz * 3), nor = new Float32Array(nx * nz * 3), cl = new Float32Array(nx * nz * 3), uv = new Float32Array(nx * nz * 2);
      let k = 0;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++, k++) {
        const x = -HALF + i * st, z = -HALF + j * st;
        let h = w.baseAt(x, z);
        const e = w.edgeAt(x, z);
        const gx = (w.baseAt(x + 2, z) - w.baseAt(x - 2, z)) / 4, gz = (w.baseAt(x, z + 2) - w.baseAt(x, z - 2)) / 4;
        const slope = Math.hypot(gx, gz);
        if (e < 1.8) h -= 0.45;
        groundColor(w, x, z, h, e, slope, col);
        if (bake) {
          const ao = this.horizonAO(x, z, h) * (1 - 0.55 * this.shadeAt(x, z));
          col[0] *= ao; col[1] *= ao; col[2] *= ao;
        }
        pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z;
        const l = Math.hypot(gx, 1, gz);
        nor[k * 3] = -gx / l; nor[k * 3 + 1] = 1 / l; nor[k * 3 + 2] = -gz / l;
        cl[k * 3] = col[0]; cl[k * 3 + 1] = col[1]; cl[k * 3 + 2] = col[2];
        uv[k * 2] = x / 9; uv[k * 2 + 1] = z / 9;
      }
      // Schürzen: Randpunkte 7 m tiefer kopiert – verdecken Ritzen, wo Nachbarkacheln gröber sind
      const border = [];
      for (let i = 0; i < nx; i++) border.push(i);
      for (let j = 1; j < nz; j++) border.push(j * nx + nx - 1);
      for (let i = nx - 2; i >= 0; i--) border.push((nz - 1) * nx + i);
      for (let j = nz - 2; j >= 1; j--) border.push(j * nx);
      const nb = border.length, tot = nx * nz + nb;
      const P2 = new Float32Array(tot * 3), N2 = new Float32Array(tot * 3), C2 = new Float32Array(tot * 3), U2 = new Float32Array(tot * 2);
      P2.set(pos); N2.set(nor); C2.set(cl); U2.set(uv);
      const low = new Map();
      border.forEach((v, q) => {
        const o = nx * nz + q;
        P2[o * 3] = pos[v * 3]; P2[o * 3 + 1] = pos[v * 3 + 1] - 7; P2[o * 3 + 2] = pos[v * 3 + 2];
        for (let c = 0; c < 3; c++) { N2[o * 3 + c] = nor[v * 3 + c]; C2[o * 3 + c] = cl[v * 3 + c] * 0.8; }
        U2[o * 2] = uv[v * 2]; U2[o * 2 + 1] = uv[v * 2 + 1];
        low.set(v, o);
      });
      const idx = [], ranges = [];
      for (const sstep of [1, 2, 4]) {
        const start = idx.length;
        const cols = [], rows = [];
        for (let i = 0; i < nx - 1; i += sstep) cols.push(i); cols.push(nx - 1);
        for (let j = 0; j < nz - 1; j += sstep) rows.push(j); rows.push(nz - 1);
        for (let r = 0; r < rows.length - 1; r++) for (let q = 0; q < cols.length - 1; q++) {
          const a = rows[r] * nx + cols[q], b = rows[r] * nx + cols[q + 1], c = rows[r + 1] * nx + cols[q], d = rows[r + 1] * nx + cols[q + 1];
          idx.push(a, c, b, b, c, d);
        }
        // Schürze entlang der vier Ränder (beidseitig, damit die Wickelrichtung egal ist)
        const edge = (list) => { for (let q = 0; q < list.length - 1; q++) { const a = list[q], b = list[q + 1], la = low.get(a), lb = low.get(b); idx.push(a, la, b, b, la, lb, a, b, la, b, lb, la); } };
        edge(cols.map(i => i)); edge(cols.map(i => (nz - 1) * nx + i));
        edge(rows.map(j => j * nx)); edge(rows.map(j => j * nx + nx - 1));
        ranges.push([start, idx.length - start]);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(P2, 3));
      g.setAttribute('normal', new THREE.BufferAttribute(N2, 3));
      g.setAttribute('color', new THREE.BufferAttribute(C2, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(U2, 2));
      g.setIndex(tot > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
      g.computeBoundingSphere();
      g.setDrawRange(ranges[0][0], ranges[0][1]);
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      const x0 = -HALF + i0 * st, x1 = -HALF + i1 * st, z0 = -HALF + j0 * st, z1 = -HALF + j1 * st;
      this.terrainTiles.push({ m, ranges, lod: 0, x0, x1, z0, z1 });
      this.scene.add(m);
    }
  }
  // Gelände-Detailstufe je Kachel nach Entfernung zur Kamera (Abstand zum Kachelrand)
  updateTerrainLod(cam) {
    const near = this.q >= 4 ? 380 : this.q >= 3 ? 300 : 220, mid = near * 2.6;
    for (const T of this.terrainTiles || []) {
      const dx = Math.max(T.x0 - cam.x, 0, cam.x - T.x1), dz = Math.max(T.z0 - cam.z, 0, cam.z - T.z1), d = Math.hypot(dx, dz);
      const lod = d < near ? 0 : d < mid ? 1 : 2;
      if (lod !== T.lod) { T.lod = lod; T.m.geometry.setDrawRange(T.ranges[lod][0], T.ranges[lod][1]); }
    }
  }

  // Boden mit echten Oberflächen: Gras, Fels (Hänge, dreiseitig projiziert), Sand – gemischt nach Neigung & Höhe
  // Walddichte (0…1) als Textur über die ganze Insel: aus den Baumstandorten, weich geglättet
  forestDensity() {
    const N = 256, cnt = new Float32Array(N * N), cell = (2 * HALF) / N;
    for (const t of this.world.trees) {
      if (t.type === 2) continue; // Strandbäume: kein Waldboden
      const i = Math.floor((t.x + HALF) / cell), j = Math.floor((t.z + HALF) / cell);
      if (i >= 0 && j >= 0 && i < N && j < N) cnt[j * N + i] += 1;
    }
    let a = cnt, b = new Float32Array(N * N);
    for (let pass = 0; pass < 3; pass++) {
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        let s = 0, n = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const x = i + di, z = j + dj;
          if (x >= 0 && z >= 0 && x < N && z < N) { s += a[z * N + x]; n++; }
        }
        b[j * N + i] = s / n;
      }
      [a, b] = [b, a];
    }
    const d = new Uint8Array(N * N * 4);
    for (let k = 0; k < N * N; k++) { const v = Math.round(255 * (1 - Math.exp(-a[k] * 1.3))); d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = v; d[k * 4 + 3] = 255; }
    const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
    t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    return t;
  }

  terrainSplat() {
    const T = this.T;
    // Foto-Oberflächen von Poly Haven, falls geladen – sonst die gemalten Detailtexturen ohne Relief
    const P = T.photo || {}, ph = !!(P.grass_d && P.rock_d && P.sand_d);
    const flat = T.flatN;
    this.splatU = {
      tGrass: { value: ph ? P.grass_d : T.dGrass }, tRock: { value: ph ? P.rock_d : T.dRock }, tSand: { value: ph ? P.sand_d : T.dSand },
      nGrass: { value: (ph && P.grass_n) || flat }, nRock: { value: (ph && P.rock_n) || flat }, nSand: { value: (ph && P.sand_n) || flat },
      rGrass: { value: P.grass_r || T.flatR || flat }, rRock: { value: P.rock_r || T.flatR || flat }, rSand: { value: P.sand_r || T.flatR || flat },
      tForest: { value: P.forest_d || (ph ? P.grass_d : T.dGrass) }, nForest: { value: P.forest_n || flat }, rForest: { value: P.forest_r || T.flatR || flat },
      tDens: { value: this.forestDensity() }, uIsl: { value: HALF },
      tNoiseAT: { value: T.noise }, uAT: { value: this.q >= 3 && T.noise ? 1 : 0 },
      uWet: { value: 0 }, uNStr: { value: ph && flat ? (this.q >= 3 ? 1.0 : 0.8) : 0 },
    };
    // Kachelgrößen (Wiederholungen pro Meter): Foto-Gras ≈ 3 m, Fels ≈ 7 m, Sand ≈ 4 m
    const S = ph ? { g1: '0.33', g2: '0.047', r: '0.14', s1: '0.25', s2: '0.04' } : { g1: '0.21', g2: '0.037', r: '0.09', s1: '0.16', s2: '0.03' };
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, metalness: 0, envMapIntensity: 0.35 });
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, this.splatU);
      sh.vertexShader = 'varying vec3 vTW; varying vec3 vTN;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vTW = (modelMatrix * vec4(transformed, 1.0)).xyz; vTN = normalize(mat3(modelMatrix) * objectNormal);`);
      sh.fragmentShader = 'uniform sampler2D tGrass, tRock, tSand, nGrass, nRock, nSand, rGrass, rRock, rSand, tForest, nForest, rForest, tDens; uniform float uWet, uNStr, uIsl; varying vec3 vTW; varying vec3 vTN;\n' + AT_GLSL + sh.fragmentShader
        .replace('#include <map_fragment>', `
          float dist = length(vTW - cameraPosition);
          float far = smoothstep(60.0, 380.0, dist);
          vec2 uG1 = vTW.xz * ${S.g1}, uG2 = vTW.xz * ${S.g2}, uF1 = vTW.xz * 0.3;
          vec3 g1 = atTex(tGrass, uG1), g2 = atTex(tGrass, uG2);
          vec3 grass = mix(mix(g1, g2, 0.35), g2, far);
          // große Flecken: saftig-dunkel ↔ trocken-gelblich (gleiches Muster wie die Grasbüschel darauf)
          float patchM = sin(vTW.x * 0.021 + sin(vTW.z * 0.013) * 2.0) * cos(vTW.z * 0.017 - vTW.x * 0.006);
          float nzM = uAT > 0.5 ? texture2D(tNoiseAT, vTW.xz * 0.0045).x - 0.5 : 0.0;
          float dryK = clamp(patchM * 0.5 + nzM * 0.7, -0.6, 0.7);
          grass *= dryK > 0.0 ? mix(vec3(1.0), vec3(1.16, 1.05, 0.72), dryK) : mix(vec3(1.0), vec3(0.8, 0.95, 0.82), -dryK);
          grass *= mix(vec3(1.0), vec3(1.42, 1.0, 0.62), uAut * (0.55 + 0.45 * smoothstep(-0.4, 0.4, dryK))) * mix(vec3(1.0), vec3(0.94, 1.1, 0.86), uSpr);
          // Waldboden (Laub, Nadeln, Moos) unter den Bäumen – Dichte aus den Baumstandorten
          float dens = texture2D(tDens, (vTW.xz + uIsl) / (2.0 * uIsl)).r;
          vec3 forest = mix(atTex(tForest, uF1), texture2D(tForest, vTW.xz * 0.045).rgb, far * 0.8) * mix(vec3(1.22, 0.98, 0.8), vec3(1.95, 1.02, 0.5), uAut);
          vec3 an = abs(normalize(vTN)); an /= (an.x + an.y + an.z);
          vec3 rk = texture2D(tRock, vTW.zy * ${S.r}).rgb * an.x + texture2D(tRock, vTW.xz * ${S.r}).rgb * an.y + texture2D(tRock, vTW.xy * ${S.r}).rgb * an.z;
          vec3 sand = mix(atTex(tSand, vTW.xz * ${S.s1}), texture2D(tSand, vTW.xz * ${S.s2}).rgb, far);
          float slope = 1.0 - clamp(normalize(vTN).y, 0.0, 1.0);
          float wRock = smoothstep(0.3, 0.52, slope);
          float wSand = smoothstep(3.4, 1.7, vTW.y) * (1.0 - wRock);
          float wForest = smoothstep(0.16, 0.55, dens) * (1.0 - wRock) * (1.0 - wSand);
          vec3 det = mix(grass, sand, wSand);
          det = mix(det, forest, wForest);
          det = mix(det, rk, wRock);
          diffuseColor.rgb *= det * 1.85 * (1.0 - uWet * 0.22);
          // Relief: Normal-Maps in Weltkoordinaten (oben: xz, Hänge: dreiseitig)
          vec3 wN = normalize(vTN);
          float nK = uNStr * (1.0 - far);
          if (nK > 0.001) {
            vec3 nG = atNrm(nGrass, uG1) * 2.0 - 1.0;
            vec3 nS = atNrm(nSand, vTW.xz * ${S.s1}) * 2.0 - 1.0;
            vec3 nF = atNrm(nForest, uF1) * 2.0 - 1.0;
            vec3 nRx = texture2D(nRock, vTW.zy * ${S.r}).xyz * 2.0 - 1.0;
            vec3 nRy = texture2D(nRock, vTW.xz * ${S.r}).xyz * 2.0 - 1.0;
            vec3 nRz = texture2D(nRock, vTW.xy * ${S.r}).xyz * 2.0 - 1.0;
            vec3 pert = mix(vec3(nG.x, 0.0, nG.y) * 0.8, vec3(nS.x, 0.0, nS.y), wSand);
            pert = mix(pert, vec3(nF.x, 0.0, nF.y) * 1.1, wForest);
            vec3 pr = vec3(0.0, nRx.y, nRx.x) * an.x + vec3(nRy.x, 0.0, nRy.y) * an.y + vec3(nRz.x, nRz.y, 0.0) * an.z;
            pert = mix(pert, pr * 1.3, wRock);
            wN = normalize(wN + pert * nK);
          }`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          // HD-Paket: echte Rauheit (Mittel 0,5 → Faktor 1), sonst neutral
          float rr = mix(texture2D(rGrass, uG1).r, texture2D(rSand, vTW.xz * ${S.s1}).r, wSand);
          rr = mix(rr, texture2D(rForest, uF1).r, wForest);
          rr = mix(rr, texture2D(rRock, vTW.xz * ${S.r}).r, wRock);
          roughnessFactor *= clamp(mix(1.0, rr * 2.0, 1.0 - far), 0.55, 1.35);
          roughnessFactor = mix(roughnessFactor, 0.82, wRock * 0.6) * (1.0 - uWet * 0.3);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          normal = normalize((viewMatrix * vec4(wN, 0.0)).xyz);`);
    };
    return mat;
  }

  // ---------------------------------------------------------------- Straßen
  buildRoads() {
    const T = this.T;
    // Standard-Material, damit nasse Straßen den Himmel spiegeln können (Rauheit sinkt bei Regen)
    const mats = {
      asphalt: new THREE.MeshStandardMaterial({ map: T.asphalt, roughness: 0.93, metalness: 0, envMapIntensity: 0.6, vertexColors: true }),
      dirt: new THREE.MeshStandardMaterial({ map: T.dirt, roughness: 1, metalness: 0, envMapIntensity: 0.4, vertexColors: true }),
    };
    this.roadMats = [];
    let order = 0;
    for (const r of this.world.roads) {
      const p = r.path, hw = r.def.hw, b = new Builder();
      const cnt = p.closed ? p.n + 1 : p.n;
      const vScale = r.def.type === 'dirt' ? 14 : 24;
      for (let k = 0; k < cnt; k++) {
        const i = k % p.n;
        const x = p.x[i], z = p.z[i], y = p.y[i] + 0.06, rx = -p.tz[i], rz = p.tx[i];
        const v = (k * p.ds) / vScale;
        b.v(x - rx * (hw + 0.6), y - 1.6, z - rz * (hw + 0.6), -rx, 0.3, -rz, 0.6, 0.6, 0.6, 0, v);
        const aoL = this.shade ? (1 - 0.5 * this.shadeAt(x - rx * hw, z - rz * hw)) * this.horizonAO(x - rx * hw, z - rz * hw, y) : 1;
        const aoR = this.shade ? (1 - 0.5 * this.shadeAt(x + rx * hw, z + rz * hw)) * this.horizonAO(x + rx * hw, z + rz * hw, y) : 1;
        b.v(x - rx * hw, y, z - rz * hw, 0, 1, 0, aoL, aoL, aoL, 0, v);
        b.v(x + rx * hw, y, z + rz * hw, 0, 1, 0, aoR, aoR, aoR, 1, v);
        b.v(x + rx * (hw + 0.6), y - 1.6, z + rz * (hw + 0.6), rx, 0.3, rz, 0.6, 0.6, 0.6, 1, v);
        if (k > 0) {
          const a = (k - 1) * 4, c = k * 4;
          b.quad(a, a + 1, c + 1, c); b.quad(a + 1, a + 2, c + 2, c + 1); b.quad(a + 2, a + 3, c + 3, c + 2);
        }
      }
      const mat = mats[r.def.type].clone();
      mat.userData.dirt = r.def.type === 'dirt';
      this.roadDetail(mat, mat.userData.dirt);
      snowRoad(mat, this.seasonU, mat.userData.dirt);
      this.roadMats.push(mat);
      mat.polygonOffset = true; mat.polygonOffsetFactor = -1; mat.polygonOffsetUnits = -2 - order * 2;
      const m = new THREE.Mesh(b.build(), mat);
      m.receiveShadow = true;
      m.renderOrder = 1 + order;
      order++;
      this.scene.add(m);
    }
    // Festival-Platz
    const F = FESTIVAL;
    const plaza = new THREE.Mesh(new THREE.CircleGeometry(F.r, 64), new THREE.MeshLambertMaterial({
      map: T.plaza, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -30,
    }));
    plaza.rotation.x = -Math.PI / 2;
    plaza.position.set(F.x, this.world.heightAt(F.x, F.z) + 0.08, F.z);
    plaza.receiveShadow = true;
    plaza.renderOrder = 20;
    this.scene.add(plaza);
  }

  // Foto-Körnung + Relief für Straßen (Asphalt bzw. Schotter von Poly Haven), in Weltkoordinaten gekachelt
  roadDetail(mat, dirt) {
    const P = this.T.photo || {}, d = P[dirt ? 'gravel_d' : 'asphalt_d'], n = P[dirt ? 'gravel_n' : 'asphalt_n'];
    if (!d || this.q < 1) return;
    const r = P[dirt ? 'gravel_r' : 'asphalt_r'];
    const U = { tDet: { value: d }, tNor: { value: n || this.T.flatN }, tRough: { value: r || this.T.flatR || this.T.flatN }, uNStr: { value: n && this.q >= 2 ? (dirt ? 1.1 : 0.7) : 0 },
      tNoiseAT: { value: this.T.noise }, uAT: { value: this.q >= 3 && this.T.noise ? 1 : 0 } };
    const k = dirt ? '0.3' : '0.32', mixK = dirt ? '0.85' : '0.7';
    mat.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = 'varying vec3 vRW;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vRW = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
      sh.fragmentShader = 'uniform sampler2D tDet, tNor, tRough; uniform float uNStr; varying vec3 vRW;\n' + AT_GLSL + sh.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
          float rFar = smoothstep(25.0, 220.0, length(vRW - cameraPosition));
          vec2 rUv = vRW.xz * ${k};
          vec3 rd = mix(atTex(tDet, rUv), texture2D(tDet, rUv * 0.21).rgb, 0.3 + rFar * 0.4) * 2.0;
          diffuseColor.rgb *= mix(vec3(1.0), rd, ${mixK});`)
        .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
          roughnessFactor *= clamp(mix(1.0, texture2D(tRough, rUv).r * 2.0, 1.0 - rFar), 0.6, 1.3);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          if (uNStr > 0.001) {
            vec3 rn = atNrm(tNor, rUv) * 2.0 - 1.0;
            vec3 rg = normalize((vec4(normal, 0.0) * viewMatrix).xyz); // Sicht → Welt (Rotation transponiert)
            vec3 rw = normalize(rg + vec3(rn.x, 0.0, rn.y) * uNStr * (1.0 - rFar));
            normal = normalize((viewMatrix * vec4(rw, 0.0)).xyz);
          }`);
    };
    mat.customProgramCacheKey = () => 'road-' + (dirt ? 'd' : 'a');
  }

  // ---------------------------------------------------------------- Wasser
  buildWater() {
    const w = this.world, S = 512;
    const data = new Uint8Array(S * S * 4);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const x = -HALF + (i + 0.5) / S * 2 * HALF, z = -HALF + (j + 0.5) / S * 2 * HALF;
      const h = w.baseAt(x, z);
      const k = (j * S + i) * 4;
      data[k] = clamp(-h / 14, 0, 1) * 255;
      data[k + 1] = clamp((h + 3) / 6, 0, 1) * 255; // Uferzone
      data[k + 3] = 255;
    }
    const dt = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
    dt.magFilter = THREE.LinearFilter; dt.minFilter = THREE.LinearFilter; dt.needsUpdate = true;
    this.waterU = {
      depth: { value: dt }, time: { value: 0 }, sunDir: { value: this.sunDir }, sunCol: { value: new THREE.Color(1, 1, 1) },
      skyCol: { value: new THREE.Color(0.6, 0.8, 1) }, fogColor: { value: new THREE.Color() },
      fogNear: { value: 250 }, fogFar: { value: 1500 }, night: { value: 0 }, uHalf: { value: HALF },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.waterU, transparent: true, depthWrite: false,
      vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position,1.); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
      fragmentShader: `uniform sampler2D depth; uniform float time, fogNear, fogFar, night, uHalf; uniform vec3 sunDir, sunCol, skyCol, fogColor; varying vec3 vW;
        void main(){
          vec2 uv = (vW.xz + uHalf) / (2.0*uHalf);
          float inside = step(0.0, uv.x)*step(uv.x, 1.0)*step(0.0, uv.y)*step(uv.y, 1.0);
          vec4 dd = texture2D(depth, clamp(uv, 0.0, 1.0));
          float d = mix(1.0, dd.r, inside);
          float shore = mix(0.0, dd.g, inside);
          vec2 p = vW.xz;
          float t = time;
          vec3 n = normalize(vec3(
            sin(p.x*0.11 + t*1.3)*0.18 + sin(p.x*0.37 - p.y*0.21 + t*2.1)*0.08 + sin(p.y*0.9+t*3.)*0.03,
            1.0,
            cos(p.y*0.13 + t*1.1)*0.18 + cos(p.y*0.41 + p.x*0.27 + t*1.7)*0.08 + cos(p.x*0.8-t*2.6)*0.03));
          vec3 V = normalize(cameraPosition - vW);
          vec3 deep = vec3(0.01, 0.10, 0.22), shallow = vec3(0.05, 0.55, 0.55);
          vec3 col = mix(shallow, deep, smoothstep(0.0, 0.55, d));
          float fres = pow(1.0 - max(dot(n, V), 0.0), 4.0);
          col = mix(col, skyCol, clamp(fres*0.85 + 0.12, 0.0, 1.0));
          vec3 R = reflect(-sunDir, n);
          col += sunCol * pow(max(dot(R, V), 0.0), 180.0) * 2.2 * step(0.0, sunDir.y);
          float foam = smoothstep(0.07, 0.0, d) * (0.55 + 0.45*sin(d*90.0 - t*2.5 + p.x*0.05));
          col = mix(col, vec3(0.92), clamp(foam, 0.0, 1.0)*0.75);
          col *= 1.0 - night*0.75;
          float alpha = mix(0.55, 0.97, smoothstep(0.0, 0.12, d));
          float fd = length(cameraPosition - vW);
          col = mix(col, fogColor, smoothstep(fogNear, fogFar, fd));
          gl_FragColor = vec4(col, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const water = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), mat);
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0;
    water.renderOrder = 5;
    water.frustumCulled = false;
    this.water = water;
    this.scene.add(water);
  }

  // ---------------------------------------------------------------- Bäume
  buildTrees() {
    const pine = merge([
      part(new THREE.CylinderGeometry(0.16, 0.28, 2.4, 6), '#5b4029', 0, 1.2, 0),
      part(new THREE.ConeGeometry(2.1, 3.4, 7), '#2d5a31', 0, 3.3, 0),
      part(new THREE.ConeGeometry(1.65, 3.0, 7), '#336636', 0, 5.0, 0, 0, 0.4),
      part(new THREE.ConeGeometry(1.1, 2.4, 7), '#3a723c', 0, 6.6, 0, 0, 0.8),
    ]);
    const leaf = merge([
      part(new THREE.CylinderGeometry(0.2, 0.32, 2.8, 6), '#5e4630', 0, 1.4, 0),
      part(new THREE.IcosahedronGeometry(2.3, 0), '#4f8a36', 0, 4.3, 0),
      part(new THREE.IcosahedronGeometry(1.7, 0), '#5c9a3e', 1.0, 5.3, 0.4, 0.5, 0.3),
      part(new THREE.IcosahedronGeometry(1.6, 0), '#47803a', -0.9, 4.9, -0.6, 0.2, 0.9),
    ]);
    const palmParts = [];
    let px = 0, py = 0;
    for (let i = 0; i < 5; i++) {
      palmParts.push(part(new THREE.CylinderGeometry(0.2 - i * 0.015, 0.24 - i * 0.015, 1.6, 6), '#8a6a45', px, py + 0.8, 0, 0, 0, -0.06 - i * 0.04));
      px += Math.sin(0.06 + i * 0.04) * 1.6; py += 1.55;
    }
    for (let k = 0; k < 7; k++) {
      const a = k / 7 * Math.PI * 2;
      palmParts.push(part(new THREE.BoxGeometry(3.2, 0.06, 0.7), '#3f8f3f', px + Math.cos(a) * 1.5, py - 0.3, Math.sin(a) * 1.5, 0, -a, -0.45));
    }
    const palm = merge(palmParts);
    const geos = [pine, leaf, palm];
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    const C = 6, size = (2 * HALF) / C;
    const buckets = new Map();
    for (const t of this.world.trees) {
      const k = (Math.floor((t.x + HALF) / size) * C + Math.floor((t.z + HALF) / size)) * 3 + t.type;
      let a = buckets.get(k); if (!a) buckets.set(k, a = []);
      a.push(t);
    }
    const rnd = mulberry32(5);
    this.treeChunks = [];
    for (const [k, list] of buckets) {
      const type = k % 3;
      const im = new THREE.InstancedMesh(geos[type], mat, list.length);
      list.forEach((t, i) => {
        _m.compose(_p.set(t.x, t.y - 0.2, t.z), _q.setFromEuler(_e.set(0, t.rot, 0)), _s.set(t.s, t.s * (0.9 + rnd() * 0.3), t.s));
        im.setMatrixAt(i, _m);
        const v = 0.8 + rnd() * 0.35;
        im.setColorAt(i, _c.setRGB(v * (0.95 + rnd() * 0.1), v, v * (0.9 + rnd() * 0.1)));
      });
      im.computeBoundingSphere();
      im.castShadow = this.q >= 2;
      im.receiveShadow = false;
      this.scene.add(im);
      this.treeChunks.push(im);
    }
  }

  buildRocks() {
    const g = new THREE.IcosahedronGeometry(1, 1);
    const pa = g.attributes.position, rnd = mulberry32(9);
    const seen = new Map();
    for (let i = 0; i < pa.count; i++) {
      const key = `${pa.getX(i).toFixed(3)},${pa.getY(i).toFixed(3)},${pa.getZ(i).toFixed(3)}`;
      let f = seen.get(key); if (f === undefined) { f = 0.75 + rnd() * 0.5; seen.set(key, f); }
      pa.setXYZ(i, pa.getX(i) * f, pa.getY(i) * f * 0.75, pa.getZ(i) * f);
    }
    g.computeVertexNormals();
    const rocks = this.world.rocks;
    const im = new THREE.InstancedMesh(g, new THREE.MeshLambertMaterial({ color: 0x8a8580, flatShading: true }), Math.max(1, rocks.length));
    rocks.forEach((r, i) => {
      _m.compose(_p.set(r.x, r.y + r.s * 0.2, r.z), _q.setFromEuler(_e.set(r.tilt, r.rot, 0)), _s.set(r.s, r.s, r.s));
      im.setMatrixAt(i, _m);
      im.setColorAt(i, _c.setRGB(0.8 + rnd() * 0.2, 0.78 + rnd() * 0.2, 0.75 + rnd() * 0.2));
    });
    im.count = rocks.length;
    im.computeBoundingSphere();
    im.castShadow = this.q >= 1;
    im.userData.chunk = 750;
    this.scene.add(im);
  }

  // ---------------------------------------------------------------- Häuser
  buildBuildings() {
    const b = new Builder();
    const wallCol = new THREE.Color(), roofCol = new THREE.Color();
    const rnd = mulberry32(3);
    // Gruppe 0: Fassaden mit Fenstern
    b.group(0);
    const walls = [], roofs = [];
    for (const B of this.world.buildings) {
      const c = Math.cos(B.yaw), s = Math.sin(B.yaw);
      const P = (lx, lz, y) => [B.x + lx * c + lz * s, y, B.z - lx * s + lz * c];
      const hw = B.w / 2, hd = B.d / 2, y0 = B.y - 3, y1 = B.y + B.h;
      if (B.farm) wallCol.setHSL(0.0 + rnd() * 0.03, 0.55, 0.42);
      else wallCol.setHSL(B.hue, 0.32 + rnd() * 0.2, 0.72 + rnd() * 0.12);
      wallCol.convertSRGBToLinear();
      const sides = [
        [P(-hw, hd, y0), P(hw, hd, y0), P(hw, hd, y1), P(-hw, hd, y1), B.w],
        [P(hw, hd, y0), P(hw, -hd, y0), P(hw, -hd, y1), P(hw, hd, y1), B.d],
        [P(hw, -hd, y0), P(-hw, -hd, y0), P(-hw, -hd, y1), P(hw, -hd, y1), B.w],
        [P(-hw, -hd, y0), P(-hw, hd, y0), P(-hw, hd, y1), P(-hw, -hd, y1), B.d],
      ];
      const list = B.farm ? roofs : walls;
      for (const [a, bb, cc, d, len] of sides) {
        const u1 = Math.max(1, Math.round(len / 3.4)) / 2, v0 = -3 / 7, v1 = B.h / 7;
        list.push([a, bb, cc, d, wallCol.clone(), [[0, v0], [u1, v0], [u1, v1], [0, v1]]]);
      }
      // Dach
      roofCol.setHSL(B.farm ? 0.6 : 0.02 + rnd() * 0.04, B.farm ? 0.05 : 0.5, B.farm ? 0.35 : 0.38).convertSRGBToLinear();
      if (B.roof) {
        const rh = Math.min(B.w, B.d) * 0.38, o = 0.5;
        const alongX = B.w > B.d;
        if (alongX) {
          roofs.push([P(-hw - o, hd + o, y1), P(hw + o, hd + o, y1), P(hw + o, 0, y1 + rh), P(-hw - o, 0, y1 + rh), roofCol.clone()]);
          roofs.push([P(hw + o, -hd - o, y1), P(-hw - o, -hd - o, y1), P(-hw - o, 0, y1 + rh), P(hw + o, 0, y1 + rh), roofCol.clone()]);
          roofs.push([P(hw, hd, y1), P(hw, -hd, y1), P(hw, 0, y1 + rh), P(hw, 0, y1 + rh), wallCol.clone()]);
          roofs.push([P(-hw, -hd, y1), P(-hw, hd, y1), P(-hw, 0, y1 + rh), P(-hw, 0, y1 + rh), wallCol.clone()]);
        } else {
          roofs.push([P(hw + o, hd + o, y1), P(hw + o, -hd - o, y1), P(0, -hd - o, y1 + rh), P(0, hd + o, y1 + rh), roofCol.clone()]);
          roofs.push([P(-hw - o, -hd - o, y1), P(-hw - o, hd + o, y1), P(0, hd + o, y1 + rh), P(0, -hd - o, y1 + rh), roofCol.clone()]);
          roofs.push([P(-hw, hd, y1), P(hw, hd, y1), P(0, hd, y1 + rh), P(0, hd, y1 + rh), wallCol.clone()]);
          roofs.push([P(hw, -hd, y1), P(-hw, -hd, y1), P(0, -hd, y1 + rh), P(0, -hd, y1 + rh), wallCol.clone()]);
        }
      } else {
        const top = new THREE.Color(0.25, 0.25, 0.27);
        roofs.push([P(-hw, hd, y1 + 0.01), P(hw, hd, y1 + 0.01), P(hw, -hd, y1 + 0.01), P(-hw, -hd, y1 + 0.01), top]);
        roofs.push([P(-hw * 0.3, hd * 0.3, y1 + 1.6), P(hw * 0.3, hd * 0.3, y1 + 1.6), P(hw * 0.3, -hd * 0.3, y1 + 1.6), P(-hw * 0.3, -hd * 0.3, y1 + 1.6), new THREE.Color(0.5, 0.5, 0.5)]);
        for (const [x0, z0, x1, z1] of [[-0.3, 0.3, 0.3, 0.3], [0.3, 0.3, 0.3, -0.3], [0.3, -0.3, -0.3, -0.3], [-0.3, -0.3, -0.3, 0.3]])
          roofs.push([P(hw * x0, hd * z0, y1), P(hw * x1, hd * z1, y1), P(hw * x1, hd * z1, y1 + 1.6), P(hw * x0, hd * z0, y1 + 1.6), new THREE.Color(0.45, 0.45, 0.45)]);
      }
    }
    for (const [a, bb, cc, d, col, uv] of walls) b.face(a, bb, cc, d, col, uv);
    b.group(1);
    for (const [a, bb, cc, d, col] of roofs) b.face(a, bb, cc, d, col);
    const facade = new THREE.MeshLambertMaterial({ vertexColors: true, map: this.T.facade, emissiveMap: this.T.facadeGlow, emissive: 0xffffff, emissiveIntensity: 0 });
    this.facadeMat = facade;
    const plain = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(b.build(), [facade, plain]);
    mesh.castShadow = this.q >= 1; mesh.receiveShadow = true;
    this.scene.add(mesh);
  }

  // ---------------------------------------------------------------- Laternen
  buildLamps() {
    const L = this.world.lamps;
    if (!L.length) return;
    const pole = merge([
      part(new THREE.CylinderGeometry(0.09, 0.14, 7.5, 6), '#5a5f66', 0, 3.75, 0),
      part(new THREE.BoxGeometry(0.1, 0.1, 1.8), '#5a5f66', 0, 7.4, 0.85),
    ]);
    const head = new THREE.BoxGeometry(0.35, 0.14, 0.8);
    const im = new THREE.InstancedMesh(pole, new THREE.MeshLambertMaterial({ vertexColors: true }), L.length);
    this.lampHeadMat = new THREE.MeshBasicMaterial({ color: 0x9a9a9a });
    const ih = new THREE.InstancedMesh(head, this.lampHeadMat, L.length);
    L.forEach((l, i) => {
      const yaw = l.yaw + Math.PI; // Arm zur Straße
      _q.setFromEuler(_e.set(0, yaw, 0));
      _m.compose(_p.set(l.x, l.y, l.z), _q, _s.set(1, 1, 1));
      im.setMatrixAt(i, _m);
      const hx = l.x + Math.sin(yaw) * 1.7, hz = l.z + Math.cos(yaw) * 1.7;
      _m.compose(_p.set(hx, l.y + 7.3, hz), _q, _s.set(1, 1, 1));
      ih.setMatrixAt(i, _m);
      this.glowPts.push([hx, l.y + 7.1, hz, 1.0, 0.85, 0.55, 6]);
    });
    im.computeBoundingSphere(); ih.computeBoundingSphere();
    im.castShadow = this.q >= 2;
    im.userData.chunk = ih.userData.chunk = 500;
    this.scene.add(im, ih);
    this.buildLampPools(L);
  }

  // ---------------------------------------------------------------- Festival
  buildFestival() {
    const F = this.world.festival, T = this.T, w = this.world;
    const g = new THREE.Group();
    const dark = new THREE.MeshLambertMaterial({ color: 0x24242c });
    const metal = new THREE.MeshLambertMaterial({ color: 0x9aa0aa });
    // Bühne
    const st = F.stage, y0 = w.baseAt(st.x, st.z);
    const stage = new THREE.Group();
    stage.position.set(st.x, y0, st.z);
    const box = (wd, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(wd, h, d), mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; stage.add(m); return m; };
    box(st.w, 1.6, st.d, dark, 0, 0.8, 0);
    box(st.w, st.h, 1, dark, 0, st.h / 2, st.d / 2 - 0.5);
    box(st.w + 3, 0.8, st.d + 2, dark, 0, st.h + 0.4, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(0.8, st.h, 0.8, metal, sx * (st.w / 2 + 1), st.h / 2, sz * (st.d / 2 + 0.5));
    for (const sx of [-1, 1]) { box(4, 6, 3, dark, sx * (st.w / 2 + 4), 3, -st.d / 2 + 2); box(3.4, 4, 2.6, dark, sx * (st.w / 2 + 4), 8, -st.d / 2 + 2); }
    const led = new THREE.Mesh(new THREE.PlaneGeometry(26, 13), new THREE.MeshBasicMaterial({ map: T.led }));
    led.position.set(0, 8.6, st.d / 2 - 1.05); led.rotation.y = Math.PI;
    stage.add(led);
    this.stageLights = [];
    for (let i = 0; i < 8; i++) {
      const beam = new THREE.Mesh(new THREE.ConeGeometry(2.2, 40, 12, 1, true), new THREE.MeshBasicMaterial({
        color: new THREE.Color().setHSL(i / 8, 1, 0.6), transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }));
      beam.geometry.translate(0, -20, 0);
      const holder = new THREE.Group();
      holder.position.set(-st.w / 2 + 3 + i * (st.w - 6) / 7, st.h, -2);
      holder.add(beam);
      stage.add(holder);
      this.stageLights.push(holder);
    }
    g.add(stage);
    // Torbogen
    const ay = w.baseAt(F.arch.x, F.arch.z);
    const arch = new THREE.Group();
    arch.position.set(F.arch.x, ay, F.arch.z);
    for (const sx of [-13, 13]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(2.6, 13, 2.6), new THREE.MeshLambertMaterial({ color: 0xffffff }));
      p.position.set(sx, 6.5, 0); p.castShadow = true; arch.add(p);
    }
    const beamM = new THREE.Mesh(new THREE.BoxGeometry(29, 3.6, 2.6), new THREE.MeshLambertMaterial({ color: 0x1a1a22 }));
    beamM.position.set(0, 13.6, 0); beamM.castShadow = true; arch.add(beamM);
    for (const side of [1, -1]) {
      const ban = new THREE.Mesh(new THREE.PlaneGeometry(27, 3.4), new THREE.MeshBasicMaterial({ map: T.banner }));
      ban.position.set(0, 13.6, side * 1.32); if (side < 0) ban.rotation.y = Math.PI;
      arch.add(ban);
    }
    g.add(arch);
    // Zelte
    const tentMat = new THREE.MeshLambertMaterial({ map: T.tent });
    const tentBase = new THREE.MeshLambertMaterial({ color: 0xf4f0e8 });
    for (const t of F.tents) {
      const ty = w.baseAt(t.x, t.z);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(t.r - 0.6, t.r - 0.6, 3, 16), tentBase);
      base.position.set(t.x, ty + 1.5, t.z);
      const roof = new THREE.Mesh(new THREE.ConeGeometry(t.r, 5, 16), tentMat);
      roof.position.set(t.x, ty + 5.5, t.z);
      base.castShadow = roof.castShadow = true;
      g.add(base, roof);
      this.glowPts.push([t.x, ty + 8.4, t.z, 1, 0.4, 0.7, 6]);
    }
    // Lichttürme
    this.towerBeams = [];
    for (const [i, t] of F.towers.entries()) {
      const ty = w.baseAt(t.x, t.z);
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.7, 18, 0.7), metal);
      m.position.set(t.x, ty + 9, t.z); m.castShadow = true;
      const head = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.6, 1.0), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      head.position.set(t.x, ty + 18.5, t.z);
      g.add(m, head);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 7, 160, 12, 1, true), new THREE.MeshBasicMaterial({
        color: new THREE.Color().setHSL(i / 6, 0.9, 0.6), transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }));
      beam.geometry.translate(0, 80, 0);
      const holder = new THREE.Group(); holder.position.set(t.x, ty + 19, t.z); holder.add(beam);
      g.add(holder);
      this.towerBeams.push(holder);
      this.glowPts.push([t.x, ty + 18.6, t.z, 1, 1, 1, 10]);
    }
    // Riesenrad
    const wh = F.wheel, wy = w.baseAt(wh.x, wh.z);
    const wheel = new THREE.Group();
    wheel.position.set(wh.x, wy, wh.z);
    wheel.rotation.y = Math.PI / 2;
    const R = 20, axisH = R + 4;
    for (const sz of [-3.4, 3.4]) for (const sx of [-1, 1]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.8, axisH + 2, 0.8), metal);
      leg.position.set(sx * 6, axisH / 2, sz); leg.rotation.z = -sx * 0.25; leg.castShadow = true;
      wheel.add(leg);
    }
    const rot = new THREE.Group(); rot.position.y = axisH; wheel.add(rot);
    const ringMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xff3d9a, emissiveIntensity: 0 });
    this.wheelMat = ringMat;
    for (const z of [-1.4, 1.4]) { const ring = new THREE.Mesh(new THREE.TorusGeometry(R, 0.3, 6, 48), ringMat); ring.position.z = z; rot.add(ring); }
    this.gondolas = [];
    const gm = [0xff3d7f, 0xffd23f, 0x1fd1ff, 0x7a3dff];
    for (let i = 0; i < 14; i++) {
      const a = i / 14 * Math.PI * 2;
      const sp = new THREE.Mesh(new THREE.BoxGeometry(0.2, R, 0.2), metal);
      sp.position.set(Math.cos(a) * R / 2, Math.sin(a) * R / 2, 0); sp.rotation.z = a - Math.PI / 2;
      rot.add(sp);
      const gnd = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.2, 2.6), new THREE.MeshLambertMaterial({ color: gm[i % 4] }));
      gnd.position.set(Math.cos(a) * R, Math.sin(a) * R - 1.4, 0);
      gnd.castShadow = true;
      rot.add(gnd); this.gondolas.push(gnd);
    }
    this.wheelRot = rot;
    g.add(wheel);
    // Wimpelketten rund um den Platz
    const flagCols = ['#ff3d7f', '#ffd23f', '#1fd1ff', '#7a3dff', '#36e27a'];
    const flags = [];
    for (let i = 0; i < F.towers.length; i++) {
      const a = F.towers[i], b = F.towers[(i + 1) % F.towers.length];
      const ya = w.baseAt(a.x, a.z) + 12, yb = w.baseAt(b.x, b.z) + 12;
      const L = Math.hypot(b.x - a.x, b.z - a.z), cnt = Math.floor(L / 2.2);
      for (let k = 1; k < cnt; k++) {
        const t = k / cnt, x = lerp(a.x, b.x, t), z = lerp(a.z, b.z, t), y = lerp(ya, yb, t) - Math.sin(t * Math.PI) * 3.5;
        flags.push(part(new THREE.ConeGeometry(0.45, 1.1, 3), flagCols[k % 5], x, y - 0.55, z, Math.PI, Math.atan2(b.x - a.x, b.z - a.z), 0));
      }
    }
    if (flags.length) g.add(new THREE.Mesh(merge(flags), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
    this.scene.add(g);
  }

  // ---------------------------------------------------------------- Schanzen
  buildRamps() {
    for (const r of this.world.ramps) {
      const b = new Builder();
      const S = 12, hw = r.w / 2, white = new THREE.Color(1, 1, 1), side = new THREE.Color(0.35, 0.33, 0.3);
      const hAt = t => r.h * t * t * 0.35 + r.h * t * 0.65;
      for (let i = 0; i < S; i++) {
        const t0 = i / S, t1 = (i + 1) / S, z0 = -r.len / 2 + t0 * r.len, z1 = -r.len / 2 + t1 * r.len;
        const h0 = hAt(t0), h1 = hAt(t1);
        b.face([-hw, h0, z0], [hw, h0, z0], [hw, h1, z1], [-hw, h1, z1], white, [[0, t0 * 3], [2, t0 * 3], [2, t1 * 3], [0, t1 * 3]]);
        b.face([hw, -1, z0], [hw, -1, z1], [hw, h1, z1], [hw, h0, z0], side, [[0, 0], [0, 0], [0, 0], [0, 0]]);
        b.face([-hw, -1, z1], [-hw, -1, z0], [-hw, h0, z0], [-hw, h1, z1], side, [[0, 0], [0, 0], [0, 0], [0, 0]]);
      }
      b.face([hw, -1, r.len / 2], [-hw, -1, r.len / 2], [-hw, r.h, r.len / 2], [hw, r.h, r.len / 2], side, [[0, 0], [0, 0], [0, 0], [0, 0]]);
      const m = new THREE.Mesh(b.build(), new THREE.MeshLambertMaterial({ map: this.T.stripes, vertexColors: true }));
      m.position.set(r.x, r.y, r.z);
      m.rotation.y = r.yaw;
      m.castShadow = true; m.receiveShadow = true;
      this.scene.add(m);
    }
  }

  // ---------------------------------------------------------------- Zerstörbares
  buildSmashables() {
    const wood = '#8a6a48';
    this.smashGeo = {
      fence: merge([
        part(new THREE.BoxGeometry(0.14, 1.2, 0.14), wood, -1.9, 0.6, 0), part(new THREE.BoxGeometry(0.14, 1.2, 0.14), wood, 1.9, 0.6, 0),
        part(new THREE.BoxGeometry(4, 0.13, 0.06), '#a07a52', 0, 0.55, 0), part(new THREE.BoxGeometry(4, 0.13, 0.06), '#a07a52', 0, 0.98, 0),
      ]),
      cone: merge([
        part(new THREE.ConeGeometry(0.28, 0.75, 10), '#ff6a00', 0, 0.42, 0),
        part(new THREE.CylinderGeometry(0.17, 0.2, 0.12, 10), '#ffffff', 0, 0.42, 0),
        part(new THREE.BoxGeometry(0.6, 0.05, 0.6), '#222222', 0, 0.03, 0),
      ]),
      hay: merge([part(new THREE.CylinderGeometry(0.85, 0.85, 1.5, 12), '#d9b55a', 0, 0.85, 0, 0, 0, Math.PI / 2)]),
      poster: merge([
        part(new THREE.BoxGeometry(0.2, 3.2, 0.2), wood, -2.1, 1.6, -0.12), part(new THREE.BoxGeometry(0.2, 3.2, 0.2), wood, 2.1, 1.6, -0.12),
      ]),
    };
    const board = new THREE.PlaneGeometry(5, 2.6);
    board.translate(0, 3.0, 0);
    this.posterBoardGeo = board;
    this.buildSmashInstances();
  }

  buildSmashInstances() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.smashMat = mat;
    this.posterMat = new THREE.MeshBasicMaterial({ map: this.posterMap || this.T.poster, side: THREE.DoubleSide });
    // in Blöcke (8×8) aufteilen, damit Entferntes ausgeblendet wird
    const C = 8, size = (2 * HALF) / C, byKey = new Map();
    for (const o of this.world.smash) {
      const k = o.kind + ':' + (Math.floor((o.x + HALF) / size) * C + Math.floor((o.z + HALF) / size));
      let a = byKey.get(k); if (!a) byKey.set(k, a = []);
      a.push(o);
    }
    this.smashChunks = [];
    for (const [key, list] of byKey) {
      const kind = key.split(':')[0];
      const im = new THREE.InstancedMesh(this.smashGeo[kind], mat, list.length);
      let ib = null;
      if (kind === 'poster') ib = new THREE.InstancedMesh(this.posterBoardGeo, this.posterMat, list.length);
      list.forEach((o, i) => {
        o.inst = i; o.im = im; o.ib = ib;
        _m.compose(_p.set(o.x, o.y, o.z), _q.setFromEuler(_e.set(0, o.yaw, 0)), _s.set(1, 1, 1));
        im.setMatrixAt(i, _m);
        if (ib) ib.setMatrixAt(i, _m);
      });
      im.computeBoundingSphere();
      im.castShadow = this.q >= 2 && kind !== 'fence';
      this.scene.add(im);
      if (ib) { ib.computeBoundingSphere(); this.scene.add(ib); }
      this.smashChunks.push(im);
      if (ib) this.smashChunks.push(ib);
    }
    // Trümmer-Pool
    this.debris = [];
    for (let i = 0; i < 36; i++) {
      const m = new THREE.Mesh(this.smashGeo.cone, mat);
      m.visible = false;
      this.scene.add(m);
      this.debris.push({ m, v: new THREE.Vector3(), w: new THREE.Vector3(), life: 0, board: null });
    }
  }

  smashObject(o, vx, vz, speed) {
    o.alive = false;
    _m.makeScale(0, 0, 0);
    o.im.setMatrixAt(o.inst, _m); o.im.instanceMatrix.needsUpdate = true;
    if (o.ib) { o.ib.setMatrixAt(o.inst, _m); o.ib.instanceMatrix.needsUpdate = true; }
    const d = this.debris.find(x => x.life <= 0) || this.debris[0];
    d.m.geometry = this.smashGeo[o.kind];
    d.m.position.set(o.x, o.y, o.z);
    d.m.rotation.set(0, o.yaw, 0);
    d.m.scale.set(1, 1, 1);
    d.m.visible = true;
    const k = Math.min(1.2, 0.5 + speed / 40);
    d.v.set(vx * k + (Math.random() - 0.5) * 4, 3 + speed * 0.18 + Math.random() * 3, vz * k + (Math.random() - 0.5) * 4);
    d.w.set((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 9);
    d.life = 5;
    if (o.kind === 'poster') {
      if (!d.board) { d.board = new THREE.Mesh(this.posterBoardGeo, this.posterMat); d.m.add(d.board); }
      d.board.visible = true;
    } else if (d.board) d.board.visible = false;
  }

  updateDebris(dt) {
    for (const d of this.debris) {
      if (d.life <= 0) continue;
      d.life -= dt;
      d.v.y -= 18 * dt;
      d.m.position.addScaledVector(d.v, dt);
      d.m.rotation.x += d.w.x * dt; d.m.rotation.y += d.w.y * dt; d.m.rotation.z += d.w.z * dt;
      const gy = this.world.heightAt(d.m.position.x, d.m.position.z);
      if (d.m.position.y < gy) {
        d.m.position.y = gy; d.v.y = Math.abs(d.v.y) * 0.3; d.v.x *= 0.6; d.v.z *= 0.6; d.w.multiplyScalar(0.6);
      }
      if (d.life < 1) d.m.scale.setScalar(Math.max(0.01, d.life));
      if (d.life <= 0) d.m.visible = false;
    }
  }

  // ================================================================ Blender-Modelle
  procTreeGeos() {
    const pine = merge([
      part(new THREE.CylinderGeometry(0.16, 0.28, 2.4, 6), '#5b4029', 0, 1.2, 0),
      part(new THREE.ConeGeometry(2.1, 3.4, 7), '#2d5a31', 0, 3.3, 0),
      part(new THREE.ConeGeometry(1.65, 3.0, 7), '#336636', 0, 5.0, 0, 0, 0.4),
      part(new THREE.ConeGeometry(1.1, 2.4, 7), '#3a723c', 0, 6.6, 0, 0, 0.8),
    ]);
    const leaf = merge([
      part(new THREE.CylinderGeometry(0.2, 0.32, 2.8, 6), '#5e4630', 0, 1.4, 0),
      part(new THREE.IcosahedronGeometry(2.3, 0), '#4f8a36', 0, 4.3, 0),
      part(new THREE.IcosahedronGeometry(1.7, 0), '#5c9a3e', 1.0, 5.3, 0.4, 0.5, 0.3),
    ]);
    const palm = merge([
      part(new THREE.CylinderGeometry(0.18, 0.24, 8, 5), '#8a6a45', 0.6, 4, 0, 0, 0, -0.12),
      part(new THREE.ConeGeometry(2.6, 1.4, 6), '#3f8f3f', 1.1, 7.8, 0, Math.PI),
    ]);
    return [pine, leaf, palm];
  }

  // ---------------------------------------------------------------- Fotobäume (Imposter)
  // Eine Fläche je Baum, dreht sich zur Kamera und zeigt die passende von 8 gerenderten Ansichten.
  // Licht aus dem Normalen-Atlas (Tageszeit stimmt), Schatten aus Sicht der Sonne (gleicher Trick im Schattenpass).
  impostorMaterial(tree, depth = false, dec = false) {
    const I = tree.info;
    const U = {
      uSize: { value: new THREE.Vector3(I.width, I.scale, I.base) },
      uGrid: { value: new THREE.Vector3(I.cols, I.rows, I.views) },
      tNrm: { value: tree.n }, uDec: { value: dec ? 1 : 0 },
    };
    if (this.windU) Object.assign(U, this.windU);
    const m = depth
      ? new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: tree.c, alphaTest: 0.45 })
      : new THREE.MeshStandardMaterial({ map: tree.c, alphaTest: 0.45, roughness: 0.92, metalness: 0, envMapIntensity: 0.35, side: THREE.DoubleSide });
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = `uniform vec3 uSize, uGrid; uniform float uTime; varying float vYaw, vTreeR;\n` + sh.vertexShader
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vec3 iPos = instanceMatrix[3].xyz;
          float iScale = length(instanceMatrix[0].xyz);
          float iYaw = atan(-instanceMatrix[0].z, instanceMatrix[0].x);
          vec3 toCam = cameraPosition - iPos; toCam.y = 0.0;
          toCam = length(toCam) > 0.001 ? normalize(toCam) : vec3(0.0, 0.0, 1.0);
          vec3 right = vec3(toCam.z, 0.0, -toCam.x);
          float h = position.y;
          vec3 wp = iPos + right * position.x * uSize.x * iScale + vec3(0.0, (h * uSize.y + uSize.z) * iScale, 0.0);
          float ph = iPos.x * 0.043 + iPos.z * 0.061;
          wp.x += sin(uTime * 1.1 + ph) * 0.05 * h * h * iScale;
          wp.z += cos(uTime * 0.9 + ph) * 0.035 * h * h * iScale;
          float ang = atan(toCam.x, toCam.z) - iYaw;
          float vw = mod(floor(ang / 6.2831853 * uGrid.z + 0.5), uGrid.z);
          float col = mod(vw, uGrid.x), row = floor(vw / uGrid.x);
          vec2 aUv = vec2((col + uv.x) / uGrid.x, 1.0 - (row + 1.0 - uv.y) / uGrid.y);
          vYaw = iYaw; vTreeR = fract(sin(dot(iPos.xz, vec2(12.9898, 78.233))) * 43758.5453);`)
        .replace('#include <uv_vertex>', '#include <uv_vertex>')
        .replace('#include <project_vertex>', `vec4 mvPosition = viewMatrix * vec4(wp, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #ifdef USE_MAP
            vMapUv = aUv;
          #endif`)
        .replace('#include <worldpos_vertex>', 'vec4 worldPosition = vec4(wp, 1.0);');
      if (!depth) {
        sh.fragmentShader = 'uniform sampler2D tNrm; uniform float uDec; varying float vYaw, vTreeR;\n' + sh.fragmentShader
          .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
            {
              vec3 on = texture2D(tNrm, vMapUv).xyz * 2.0 - 1.0;
              float cy = cos(vYaw), sy = sin(vYaw);
              vec3 wn = normalize(vec3(on.x * cy + on.z * sy, on.y, -on.x * sy + on.z * cy));
              normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
            }`)
          .replace('#include <map_fragment>', '#include <map_fragment>\n diffuseColor.rgb *= 1.12;' + LEAF_GLSL);
      }
    };
    m.customProgramCacheKey = () => 'impostor-' + (depth ? 'd' : 'c');
    if (!depth) snowTree(m, this.seasonU);
    return m;
  }
  buildTreesPhoto() {
    const T = this.T.trees || {};
    if (!T.tanne && !T.laub) return null;
    this.windU = this.windU || { uTime: { value: 0 }, uAmp: { value: 1 } };
    // Zielhöhen im Spiel (Meter) – die Vorlagen werden passend skaliert
    const TARGET = { tanne: 15, jung: 5, laub: 10.5, insel: 7, jaca: 11, strand_a: 8, strand_b: 7 };
    const lists = new Map(), rnd = mulberry32(5);
    const rest = [];
    const strand = ['strand_a', 'strand_b'].filter(n => T[n]);
    for (const t of this.world.trees) {
      let name = null;
      if (t.type === 0) name = T.jung && rnd() < 0.22 ? 'jung' : 'tanne';
      else if (t.type === 1) {
        const fest = Math.hypot(t.x - FESTIVAL.x, t.z - FESTIVAL.z) < 420;
        name = fest && T.jaca && rnd() < 0.65 ? 'jaca' : T.insel && t.y < 14 && rnd() < 0.45 ? 'insel' : 'laub';
      } else if (strand.length) name = strand[Math.floor(rnd() * strand.length)];
      if (name && !T[name]) name = t.type === 0 ? (T.tanne ? 'tanne' : 'laub') : t.type === 1 ? (T.laub ? 'laub' : 'tanne') : null;
      if (!name) { rest.push(t); continue; }
      let a = lists.get(name); if (!a) lists.set(name, a = []);
      a.push(t);
    }
    const geo = new THREE.PlaneGeometry(1, 1); geo.translate(0, 0.5, 0);
    for (const [name, list] of lists) {
      const tree = T[name], im = new THREE.InstancedMesh(geo, this.impostorMaterial(tree, false, name === 'laub' || name === 'insel' || name === 'jaca'), list.length);
      im.customDepthMaterial = this.impostorMaterial(tree, true);
      const k = TARGET[name] / tree.info.H;
      list.forEach((t, i) => {
        const sc = k * t.s * (0.9 + rnd() * 0.25);
        _m.compose(_p.set(t.x, t.y - 0.1, t.z), _q.setFromEuler(_e.set(0, t.rot, 0)), _s.set(sc, sc, sc));
        im.setMatrixAt(i, _m);
        const c = 0.88 + rnd() * 0.22;
        im.setColorAt(i, _c.setRGB(c * (0.96 + rnd() * 0.08), c, c * (0.94 + rnd() * 0.1)));
      });
      im.frustumCulled = false;
      im.castShadow = this.q >= 1; im.receiveShadow = true;
      im.userData.noAO = true;
      this.scene.add(im);
    }
    return rest; // Bäume ohne Fotovorlage (Palmen) – bleiben Blender-Modelle
  }

  buildTreesM() {
    if (!has('pine_a')) { this.treeLod = []; return this.buildTrees(); }
    const photoRest = this.q >= 1 ? this.buildTreesPhoto() : null;
    const hi = ['pine_a', 'pine_b', 'leaf_a', 'leaf_b', 'palm'].map(n => volumeAO(merged(n), 0.55, 1.12));
    const lo = this.procTreeGeos().map(g => volumeAO(g, 0.6, 1.08));
    const loOf = [0, 0, 1, 1, 2], loScale = [1.25, 1.62, 1.35, 1.3, 1.08];
    const matHi = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    const matLo = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    this.windU = this.windU || { uTime: { value: 0 }, uAmp: { value: 1 } };
    for (const m of [matHi, matLo]) {
      m.onBeforeCompile = sh => {
        Object.assign(sh.uniforms, this.windU);
        sh.vertexShader = 'uniform float uTime, uAmp;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
          #ifdef USE_INSTANCING
          float ph = instanceMatrix[3].x * 0.043 + instanceMatrix[3].z * 0.061;
          float sw = max(position.y - 1.5, 0.0) * 0.016 * uAmp;
          transformed.x += (sin(uTime * 1.25 + ph) + 0.35 * sin(uTime * 3.1 + ph * 2.0)) * sw;
          transformed.z += cos(uTime * 1.05 + ph) * sw * 0.7;
          #endif`);
      };
    }
    const C = 8, size = (2 * HALF) / C;
    const buckets = new Map(), rnd = mulberry32(5);
    for (const t of photoRest || this.world.trees) {
      const v = t.type === 0 ? (rnd() < 0.55 ? 0 : 1) : t.type === 1 ? (rnd() < 0.7 ? 2 : 3) : 4;
      const k = (Math.floor((t.x + HALF) / size) * C + Math.floor((t.z + HALF) / size)) * 5 + v;
      let a = buckets.get(k); if (!a) buckets.set(k, a = []);
      a.push(t);
    }
    this.treeLod = [];
    this.treeChunks = [];
    for (const [k, list] of buckets) {
      const v = k % 5;
      const imH = new THREE.InstancedMesh(hi[v], matHi, list.length);
      const imL = new THREE.InstancedMesh(lo[loOf[v]], matLo, list.length);
      list.forEach((t, i) => {
        const sy = t.s * (0.9 + rnd() * 0.3);
        _q.setFromEuler(_e.set(0, t.rot, 0));
        _m.compose(_p.set(t.x, t.y - 0.15, t.z), _q, _s.set(t.s, sy, t.s));
        imH.setMatrixAt(i, _m);
        _m.compose(_p.set(t.x, t.y - 0.2, t.z), _q, _s.set(t.s * loScale[v], sy * loScale[v], t.s * loScale[v]));
        imL.setMatrixAt(i, _m);
        const c = 0.82 + rnd() * 0.3;
        _c.setRGB(c * (0.95 + rnd() * 0.1), c, c * (0.9 + rnd() * 0.12));
        imH.setColorAt(i, _c); imL.setColorAt(i, _c);
      });
      imH.computeBoundingSphere(); imL.computeBoundingSphere();
      imH.castShadow = this.q >= 1;
      imL.castShadow = false;
      imL.visible = false;
      this.scene.add(imH, imL);
      this.treeLod.push({ leaf: v === 2 || v === 3, hi: imH, lo: imL, c: imH.boundingSphere.center.clone(), r: imH.boundingSphere.radius });
    }
  }

  buildRocksM() {
    if (this.q >= 1 && has('prock_a') && this.buildRocksPhoto()) return;
    if (!has('rock_a')) return this.buildRocks();
    const geos = ['rock_a', 'rock_b', 'rock_c'].map(n => merged(n));
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    const rnd = mulberry32(9);
    for (let v = 0; v < 3; v++) {
      const list = this.world.rocks.filter((_, i) => i % 3 === v);
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(geos[v], mat, list.length);
      list.forEach((r, i) => {
        _m.compose(_p.set(r.x, r.y - r.s * 0.15, r.z), _q.setFromEuler(_e.set(r.tilt * 0.5, r.rot, 0)), _s.set(r.s * 0.95, r.s * 0.95, r.s * 0.95));
        im.setMatrixAt(i, _m);
        const c = 0.85 + rnd() * 0.3;
        im.setColorAt(i, _c.setRGB(c, c * (0.97 + rnd() * 0.05), c * (0.94 + rnd() * 0.06)));
      });
      im.computeBoundingSphere();
      im.castShadow = this.q >= 1; im.receiveShadow = true;
      im.userData.chunk = this.q >= 4 ? 1000 : 750;
      this.scene.add(im);
    }
  }

  // Fotografierte Felsen (Poly Haven, CC0): eigene Textur + Normal-Map, je Sorte ein InstancedMesh
  buildRocksPhoto() {
    const kinds = ['prock_a', 'prock_b', 'prock_c', 'prock_d', 'prock_e'].map(n => meshOf(n)).filter(Boolean);
    if (!kinds.length) return false;
    const aniso = Math.min(8, this.T.ground ? this.T.ground.anisotropy : 4);
    for (const k of kinds) {
      const m = k.mat;
      m.roughness = 0.92; m.metalness = 0; m.envMapIntensity = 0.45;
      for (const t of [m.map, m.normalMap]) if (t) { t.anisotropy = aniso; t.needsUpdate = true; }
    }
    const rnd = mulberry32(9);
    kinds.forEach((k, v) => {
      const list = this.world.rocks.filter((_, i) => i % kinds.length === v);
      if (!list.length) return;
      const im = new THREE.InstancedMesh(k.geo, k.mat, list.length);
      list.forEach((r, i) => {
        _m.compose(_p.set(r.x, r.y - r.s * 0.15, r.z), _q.setFromEuler(_e.set(r.tilt * 0.5, r.rot, 0)), _s.set(r.s * 0.95, r.s * (0.8 + rnd() * 0.4), r.s * 0.95));
        im.setMatrixAt(i, _m);
        const c = 0.9 + rnd() * 0.22;
        im.setColorAt(i, _c.setRGB(c, c * (0.97 + rnd() * 0.05), c * (0.95 + rnd() * 0.05)));
      });
      im.computeBoundingSphere();
      im.castShadow = true; im.receiveShadow = true;
      im.userData.chunk = this.q >= 4 ? 1000 : 750;
      this.scene.add(im);
    });
    return true;
  }

  // Unterholz aus Fotomodellen (Poly Haven, CC0): Farne & Büsche am Waldrand, Baumstümpfe, liegende Stämme.
  // Gezeichnet wird nur, was im Umkreis der Kamera liegt – die Instanzen werden beim Fahren neu gefüllt.
  buildProps() {
    if (this.q < 2) return;
    const defs = [
      { n: 'pv_fern', s: [0.9, 1.5] }, { n: 'pv_fern_b', s: [0.9, 1.5] },
      { n: 'pv_shrub_a', s: [2.6, 3.6] }, { n: 'pv_shrub_b', s: [2.2, 3.0] },
      { n: 'pv_stump', s: [0.7, 1.1], far: true, col: 0.55 }, { n: 'pv_log', s: [0.9, 1.4], far: true },
    ].map(d => ({ ...d, m: meshOf(d.n) })).filter(d => d.m);
    if (!defs.length) return;
    const W = this.world, rnd = mulberry32(31), items = defs.map(() => []);
    const idx = n => defs.findIndex(d => d.n === n);
    const put = (k, x, z) => {
      if (k < 0 || W.edgeAt(x, z) < 3) return;
      const h = W.heightAt(x, z);
      if (h < 1.8) return;
      const d = defs[k], sc = d.s[0] + rnd() * (d.s[1] - d.s[0]);
      items[k].push(x, h, z, rnd() * 6.283, sc);
      if (d.col) W.addCollider({ t: 0, x, z, r: d.col * sc });
    };
    for (const t of W.trees) {
      const r = rnd(), a = rnd() * 6.283, dist = 1.6 + rnd() * 3.5;
      const x = t.x + Math.cos(a) * dist, z = t.z + Math.sin(a) * dist;
      if (r < 0.32) put(idx(rnd() < 0.5 ? 'pv_fern' : 'pv_fern_b'), x, z);
      else if (r < 0.5) put(idx(rnd() < 0.5 ? 'pv_shrub_a' : 'pv_shrub_b'), x, z);
      else if (r < 0.535) put(idx('pv_stump'), x, z);
      else if (r < 0.56) put(idx('pv_log'), x, z);
    }
    const R = this.q >= 4 ? 125 : this.q >= 3 ? 90 : 60;
    this.props = defs.map((d, k) => {
      const m = d.m.mat;
      m.side = THREE.DoubleSide; m.roughness = 0.9; m.metalness = 0; m.envMapIntensity = 0.4;
      for (const t of [m.map, m.normalMap]) if (t) t.anisotropy = 4;
      const max = d.far ? 300 : this.q >= 4 ? 900 : 600;
      const im = new THREE.InstancedMesh(d.m.geo, m, max);
      im.count = 0; im.frustumCulled = false;
      im.castShadow = d.far || this.q >= 4; im.receiveShadow = true;
      this.scene.add(im);
      return { data: new Float32Array(items[k]), im, max, R: R * (d.far ? 1.8 : 1) };
    });
    this.propsAt = { x: 1e9, z: 1e9 };
  }
  updateProps(cam) {
    if (!this.props || Math.hypot(cam.x - this.propsAt.x, cam.z - this.propsAt.z) < 10) return;
    this.propsAt.x = cam.x; this.propsAt.z = cam.z;
    for (const P of this.props) {
      const { data, im, max } = P, R2 = P.R * P.R;
      let n = 0;
      for (let i = 0; i < data.length && n < max; i += 5) {
        const dx = data[i] - cam.x, dz = data[i + 2] - cam.z;
        if (dx * dx + dz * dz > R2) continue;
        _m.compose(_p.set(data[i], data[i + 1] - 0.03, data[i + 2]), _q.setFromEuler(_e.set(0, data[i + 3], 0)), _s.setScalar(data[i + 4]));
        im.setMatrixAt(n++, _m);
      }
      im.count = n; im.instanceMatrix.needsUpdate = true;
    }
  }

  plasterMaterial(P) {
    const U = { tPl: { value: P.wall_d }, nPl: { value: P.wall_n || this.T.flatN }, uNStr: { value: P.wall_n ? 0.9 : 0 } };
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, envMapIntensity: 0.4 });
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = 'varying vec3 vPW; varying vec3 vPN;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vPW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz; vPN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
        #else
          vPW = (modelMatrix * vec4(transformed, 1.0)).xyz; vPN = normalize(mat3(modelMatrix) * objectNormal);
        #endif`);
      sh.fragmentShader = 'uniform sampler2D tPl, nPl; uniform float uNStr; varying vec3 vPW; varying vec3 vPN;\n' + sh.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
          vec3 pa = abs(normalize(vPN)); pa /= (pa.x + pa.y + pa.z);
          vec2 ux = vPW.zy * 0.45, uy = vPW.xz * 0.45, uz = vPW.xy * 0.45;
          vec3 pd = texture2D(tPl, ux).rgb * pa.x + texture2D(tPl, uy).rgb * pa.y + texture2D(tPl, uz).rgb * pa.z;
          float pFar = smoothstep(40.0, 260.0, length(vPW - cameraPosition));
          diffuseColor.rgb *= mix(mix(vec3(1.0), pd * 2.0, 0.6), vec3(1.0), pFar * 0.6);`)
        .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
          if (uNStr > 0.001) {
            vec3 nx = texture2D(nPl, ux).xyz * 2.0 - 1.0, nz = texture2D(nPl, uz).xyz * 2.0 - 1.0;
            vec3 wn = normalize(normalize(vPN) + (vec3(0.0, nx.y, nx.x) * pa.x + vec3(nz.x, nz.y, 0.0) * pa.z) * uNStr * (1.0 - pFar));
            normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
          }`);
    };
    m.customProgramCacheKey = () => 'plaster';
    return m;
  }

  buildBuildingsM() {
    if (!has('house_a')) return this.buildBuildings();
    const byV = {};
    for (const b of this.world.buildings) (byV[b.variant] ||= []).push(b);
    // Wände: Putz-Foto (Poly Haven, CC0) dreiseitig in Weltkoordinaten + Relief; Fenster: spiegelndes Glas
    const P = this.T.photo || {};
    const wallMat = P.wall_d && this.q >= 2 ? this.plasterMaterial(P) : new THREE.MeshLambertMaterial({ vertexColors: true });
    const restMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const glass = this.q >= 2;
    this.winLitMat = glass ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12, metalness: 0.1, envMapIntensity: 1.3, emissive: 0xffc46a, emissiveIntensity: 0 })
      : new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0xffc46a, emissiveIntensity: 0 });
    const winDark = glass ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.15, envMapIntensity: 1.5 }) : new THREE.MeshLambertMaterial({ vertexColors: true });
    const rnd = mulberry32(3);
    for (const v in byV) {
      const list = byV[v];
      const parts = [
        [groundAO(merged(v, { mat: ['wall'] })), wallMat, list, true],
        [groundAO(merged(v, { notMat: ['wall', 'window'] })), restMat, list, false],
        [merged(v, { mat: ['window'] }), this.winLitMat, list.filter(b => b.lit), false],
        [merged(v, { mat: ['window'] }), winDark, list.filter(b => !b.lit), false],
      ];
      for (const [geo, mat, items, tint] of parts) {
        if (!geo || !items.length) continue;
        const im = new THREE.InstancedMesh(geo, mat, items.length);
        items.forEach((b, i) => {
          _m.compose(_p.set(b.x, b.y, b.z), _q.setFromEuler(_e.set(0, b.yaw, 0)), _s.set(1, 1, 1));
          im.setMatrixAt(i, _m);
          if (tint) { _c.setHSL(b.hue, 0.35 + rnd() * 0.25, 0.78 + rnd() * 0.1); im.setColorAt(i, _c); }
        });
        im.computeBoundingSphere();
        im.castShadow = this.q >= 1 && tint; im.receiveShadow = true;
        im.userData.chunk = tint ? 'fog' : 1200; im.userData.chunkCell = 700; // Orte als Ganzes (sonst zu viele Aufrufe)
        this.scene.add(im);
      }
    }
  }

  buildLampsM() {
    if (!has('lamp')) return this.buildLamps();
    const L = this.world.lamps;
    if (!L.length) return;
    const pole = merged('lamp', { notMat: ['bulb'] }), bulb = merged('lamp', { mat: ['bulb'] });
    const im = new THREE.InstancedMesh(pole, new THREE.MeshLambertMaterial({ vertexColors: true }), L.length);
    this.lampHeadMat = new THREE.MeshBasicMaterial({ color: 0x9a9a9a });
    const ih = new THREE.InstancedMesh(bulb, this.lampHeadMat, L.length);
    L.forEach((l, i) => {
      _m.compose(_p.set(l.x, l.y, l.z), _q.setFromEuler(_e.set(0, l.yaw + Math.PI, 0)), _s.set(1, 1, 1));
      im.setMatrixAt(i, _m); ih.setMatrixAt(i, _m);
      // Arm zeigt zur Straße (Modell um 180° gedreht, yaw zeigt von der Straße weg)
      this.glowPts.push([l.x - Math.sin(l.yaw) * 1.9, l.y + 8.35, l.z - Math.cos(l.yaw) * 1.9, 1.0, 0.85, 0.55, 6.5]);
    });
    im.computeBoundingSphere(); ih.computeBoundingSphere();
    im.castShadow = this.q >= 1;
    im.userData.chunk = ih.userData.chunk = 500; im.userData.chunkCell = ih.userData.chunkCell = 400;
    this.scene.add(im, ih);
    this.buildLampPools(L);
  }

  // Lichtkegel der Laternen auf Straße und Boden (nachts): je Laterne ein kleines, dem Gelände folgendes Netz unter
  // dem Leuchtkopf mit weichem, warmem Licht – addiert, ohne Tiefe zu schreiben
  buildLampPools(L) {
    const W = this.world, R = 9.5, n = 12, pos = [], uv = [], idx = [];
    // Höhe der Fläche: Gelände oder – wo eine Straße darüberliegt (Kreuzungen!) – die Straße, sonst schneidet sie das Licht ab
    const top = (x, z, near) => {
      let y = W.heightAt(x, z);
      for (const o of near) { const c = o.r.path.closest(x, z, o.s, 24); if (c.dist < o.r.def.hw + 0.5) y = Math.max(y, o.r.path.at(c.s, _at).y + 0.06); }
      return y + 0.07;
    };
    for (const l of L) {
      const near = W.roads.map(r => { const c = r.path.closest(l.x, l.z); return { r, s: c.s, d: c.dist }; }).filter(o => o.d < o.r.def.hw + R * 1.5 + 4);
      const cx = l.x - Math.sin(l.yaw) * 3.2, cz = l.z - Math.cos(l.yaw) * 3.2, base = pos.length / 3; // unter dem Leuchtkopf, zur Straße
      for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
        const u = i / n, v = j / n, x = cx + (u - 0.5) * 2 * R, z = cz + (v - 0.5) * 2 * R;
        pos.push(x, top(x, z, near), z); uv.push(u, v);
      }
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const a = base + j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    if (!pos.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeBoundingSphere();
    this.poolMat = new THREE.ShaderMaterial({
      uniforms: { uOn: { value: 0 }, uCol: { value: new THREE.Color(1.0, 0.78, 0.46) } },
      vertexShader: 'varying vec2 vUv; varying float vD; void main(){ vUv = uv; vec4 mv = modelViewMatrix * vec4(position, 1.0); vD = -mv.z; gl_Position = projectionMatrix * mv; }',
      fragmentShader: `uniform float uOn; uniform vec3 uCol; varying vec2 vUv; varying float vD;
        void main(){ float d = length(vUv - 0.5) * 2.0; float a = pow(max(0.0, 1.0 - d), 1.8);
          a *= uOn * (1.0 - smoothstep(180.0, 420.0, vD));
          gl_FragColor = vec4(uCol * a * 0.42, 1.0); }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -80, // vor allen Straßen (-2 … -30)
    });
    const m = this.lampPools = new THREE.Mesh(g, this.poolMat);
    const on = smoothstep(0.25, 0.6, this.night || 0);
    this.poolMat.uniforms.uOn.value = on; m.visible = on > 0.01; m.renderOrder = 2; m.userData.noAO = true;
    this.scene.add(m);
  }

  buildFestivalM() {
    if (!has('stage') || !has('ferris')) return this.buildFestival();
    const F = this.world.festival, T = this.T, w = this.world;
    const g = new THREE.Group();
    // Bühne
    const st = F.stage, y0 = w.baseAt(st.x, st.z);
    const stage = clone('stage');
    stage.position.set(st.x, y0, st.z);
    stage.updateMatrixWorld(true);
    stage.traverse(o => { if (o.isMesh && o.material.name === 'led') { this.ledMap = fixMirror(o, T.led); o.material = this.ledMat = new THREE.MeshBasicMaterial({ map: this.ledMap }); o.castShadow = false; } });
    this.stageLights = [];
    for (let i = 0; i < 8; i++) {
      const beam = new THREE.Mesh(new THREE.ConeGeometry(2.2, 40, 12, 1, true), new THREE.MeshBasicMaterial({
        color: new THREE.Color().setHSL(i / 8, 1, 0.6), transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }));
      beam.geometry.translate(0, -20, 0);
      const holder = new THREE.Group();
      holder.position.set(-st.w / 2 + 3 + i * (st.w - 6) / 7, st.h + 0.6, -st.d / 2 + 0.5);
      holder.add(beam);
      stage.add(holder);
      this.stageLights.push(holder);
    }
    g.add(stage);
    // Torbogen
    const arch = clone('arch');
    arch.position.set(F.arch.x, w.baseAt(F.arch.x, F.arch.z), F.arch.z);
    arch.updateMatrixWorld(true);
    arch.traverse(o => { if (o.isMesh && o.material.name === 'banner') { o.material = new THREE.MeshBasicMaterial({ map: fixMirror(o, T.banner) }); o.castShadow = false; } });
    g.add(arch);
    // Zelte (Instanzen)
    const tg = merged('tent');
    const tim = new THREE.InstancedMesh(tg, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), F.tents.length);
    F.tents.forEach((t, i) => {
      const ty = w.baseAt(t.x, t.z);
      _m.compose(_p.set(t.x, ty, t.z), _q.setFromEuler(_e.set(0, Math.atan2(FESTIVAL.x - t.x, FESTIVAL.z - t.z), 0)), _s.set(1, 1, 1));
      tim.setMatrixAt(i, _m);
      this.glowPts.push([t.x, ty + 9.6, t.z, 1, 0.4, 0.7, 6]);
    });
    tim.computeBoundingSphere(); tim.castShadow = true;
    g.add(tim);
    // Lichttürme
    const twg = merged('tower');
    const twm = new THREE.InstancedMesh(twg, new THREE.MeshLambertMaterial({ vertexColors: true }), F.towers.length);
    this.towerBeams = [];
    F.towers.forEach((t, i) => {
      const ty = w.baseAt(t.x, t.z);
      _m.compose(_p.set(t.x, ty, t.z), _q.setFromEuler(_e.set(0, Math.atan2(FESTIVAL.x - t.x, FESTIVAL.z - t.z), 0)), _s.set(1, 1, 1));
      twm.setMatrixAt(i, _m);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 7, 160, 12, 1, true), new THREE.MeshBasicMaterial({
        color: new THREE.Color().setHSL(i / 6, 0.9, 0.6), transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }));
      beam.geometry.translate(0, 80, 0);
      const holder = new THREE.Group(); holder.position.set(t.x, ty + 19, t.z); holder.add(beam);
      g.add(holder);
      this.towerBeams.push(holder);
      this.glowPts.push([t.x, ty + 18.8, t.z, 1, 1, 1, 10]);
    });
    twm.computeBoundingSphere(); twm.castShadow = true;
    g.add(twm);
    // Riesenrad: Rotor dreht, Gondeln bleiben waagerecht (Drehpunkte fest: Achse y = 24, Gondel-Aufhängung)
    const wh = F.wheel;
    const fw = clone('ferris');
    for (const n of ['rotor', 'gondola']) { const o = fw.getObjectByName(n); if (o) o.parent.remove(o); }
    fw.position.set(wh.x, w.baseAt(wh.x, wh.z), wh.z);
    fw.rotation.y = Math.PI / 2;
    const AX = 24, R = 20;
    const rg = merged('ferris', { node: ['rotor'] }).translate(0, -AX, 0);
    const gg = merged('ferris', { node: ['gondola'] });
    gg.computeBoundingBox();
    const gb = gg.boundingBox;
    gg.translate(-(gb.min.x + gb.max.x) / 2, -gb.max.y, -(gb.min.z + gb.max.z) / 2);
    this.wheelMat = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0xff3d9a, emissiveIntensity: 0 });
    const rotor = new THREE.Mesh(rg, this.wheelMat);
    rotor.position.y = AX; rotor.castShadow = true;
    fw.add(rotor);
    this.gondolas = [];
    const cols = [0xff9ab8, 0xffe79a, 0x9ae8ff, 0xc2a8ff];
    const gmats = cols.map(c => new THREE.MeshLambertMaterial({ vertexColors: true, color: c }));
    for (let i = 0; i < 14; i++) {
      const a = i / 14 * Math.PI * 2;
      const gc = new THREE.Mesh(gg, gmats[i % 4]);
      gc.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
      gc.castShadow = true;
      rotor.add(gc);
      this.gondolas.push(gc);
    }
    this.wheelRot = rotor;
    g.add(fw);
    // Wimpelketten zwischen den Türmen
    const flagCols = ['#ff3d7f', '#ffd23f', '#1fd1ff', '#7a3dff', '#36e27a'];
    const flags = [];
    for (let i = 0; i < F.towers.length; i++) {
      const a = F.towers[i], b = F.towers[(i + 1) % F.towers.length];
      const ya = w.baseAt(a.x, a.z) + 13, yb = w.baseAt(b.x, b.z) + 13;
      const L = Math.hypot(b.x - a.x, b.z - a.z), cnt = Math.floor(L / 2.2);
      for (let k = 1; k < cnt; k++) {
        const t = k / cnt, x = lerp(a.x, b.x, t), z = lerp(a.z, b.z, t), y = lerp(ya, yb, t) - Math.sin(t * Math.PI) * 3.5;
        flags.push(part(new THREE.ConeGeometry(0.45, 1.1, 3), flagCols[k % 5], x, y - 0.55, z, Math.PI, Math.atan2(b.x - a.x, b.z - a.z), 0));
      }
    }
    if (flags.length) g.add(new THREE.Mesh(merge(flags), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide })));
    // Absperrung vor den Zuschauern
    const cr = F.crowd;
    if (cr && has('fence')) {
      const fg = merged('fence'), n = Math.ceil(cr.hx * 2 / 4);
      const fm = new THREE.InstancedMesh(fg, new THREE.MeshLambertMaterial({ vertexColors: true }), n);
      for (let i = 0; i < n; i++) {
        const x = cr.x - cr.hx + 2 + i * 4, z = cr.z - cr.hz - 0.2;
        _m.compose(_p.set(x, w.baseAt(x, z), z), _q.identity(), _s.set(1, 1, 1));
        fm.setMatrixAt(i, _m);
      }
      fm.computeBoundingSphere();
      g.add(fm);
    }
    this.scene.add(g);
  }

  buildRampsM() {
    if (!has('ramp')) return this.buildRamps();
    const geo = merged('ramp');
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    for (const r of this.world.ramps) {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(r.x, r.y + 0.3, r.z);
      m.rotation.y = r.yaw;
      m.castShadow = true; m.receiveShadow = true;
      this.scene.add(m);
    }
  }

  buildSmashablesM() {
    if (!has('fence') || !has('poster')) return this.buildSmashables();
    this.smashGeo = { fence: merged('fence'), cone: merged('cone'), hay: merged('hay'), poster: merged('poster', { notNode: ['board'] }) };
    this.posterBoardGeo = nodeGeometry('poster', 'board') || new THREE.PlaneGeometry(5, 2.6).translate(0, 3, 0);
    this.posterMap = fixMirror(new THREE.Mesh(this.posterBoardGeo), this.T.poster);
    this.buildSmashInstances();
  }

  // ---------- Gras rund um die Kamera (Hoch/Ultra)
  // Büschel aus feinen, gebogenen Halmen (je 3 Dreiecke: unten breit, Mitte schmaler, Spitze), unten dunkel (Schatten
  // im Büschel), oben hell; einzelne Halme strohig. Dazu Wildblumen (Stängel + Blüte, Blütenfarbe je Pflanze).
  buildGrass() {
    if (this.q < 2) return;
    const max = this.q >= 4 ? 19000 : this.q >= 3 ? 11000 : 5000;
    const rnd = mulberry32(4242);
    const pos = [], col = [];
    const nBl = this.q >= 4 ? 16 : this.q >= 3 ? 11 : 8; // Halme je Büschel (je 3 Dreiecke) – Handy-tauglich
    const C = (r, g, b) => [r, g, b];
    for (let k = 0; k < nBl; k++) {
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 0.26;
      const bx = Math.cos(a) * r, bz = Math.sin(a) * r;
      const h = 0.22 + rnd() * 0.42, w = 0.018 + rnd() * 0.016;
      const face = rnd() * Math.PI, fx = Math.cos(face) * w, fz = Math.sin(face) * w;
      // nach außen geneigt und gebogen (Mitte wenig, Spitze viel)
      const lean = (0.08 + rnd() * 0.16) * (0.6 + r * 2), lx = Math.cos(a) * lean, lz = Math.sin(a) * lean;
      const dry = rnd() < 0.12;
      const cb = dry ? C(0.2, 0.2, 0.08) : C(0.07, 0.15, 0.03), cm = dry ? C(0.52, 0.48, 0.24) : C(0.22, 0.4, 0.09), ct = dry ? C(0.78, 0.7, 0.4) : C(0.5, 0.68, 0.22);
      const m = 0.5, mx = bx + lx * 0.3, mz = bz + lz * 0.3;
      const B0 = [bx - fx, 0, bz - fz], B1 = [bx + fx, 0, bz + fz], M0 = [mx - fx * 0.7, h * m, mz - fz * 0.7], M1 = [mx + fx * 0.7, h * m, mz + fz * 0.7], T = [bx + lx, h, bz + lz];
      pos.push(...B0, ...B1, ...M1, ...B0, ...M1, ...M0, ...M0, ...M1, ...T);
      col.push(...cb, ...cb, ...cm, ...cb, ...cm, ...cm, ...cm, ...cm, ...ct);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.grassU = { uTime: { value: 0 } };
    const wind = sh => {
      sh.uniforms.uTime = this.grassU.uTime;
      sh.vertexShader = 'uniform float uTime;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
        float ph = instanceMatrix[3].x * 0.21 + instanceMatrix[3].z * 0.17;
        // Böen wandern übers Feld (lange Welle) + kleines Zittern; biegt mit dem Quadrat der Höhe (Spitzen am meisten)
        float gust = 0.6 + 0.4 * sin(uTime * 0.7 + instanceMatrix[3].x * 0.05 + instanceMatrix[3].z * 0.03);
        float bend = position.y * position.y * 2.2;
        transformed.x += (sin(uTime * 2.1 + ph) * 0.05 + 0.06 * gust) * bend;
        transformed.z += cos(uTime * 1.7 + ph) * 0.05 * bend;
        #endif`);
      // beidseitig gleich hell (sonst wird die Rückseite eines Halms mit nach unten gedrehter Normale dunkel)
      sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize(vNormal);');
    };
    mat.onBeforeCompile = wind;
    mat.customProgramCacheKey = () => 'nova-grass';
    snowGrass(mat, this.seasonU);
    const im = new THREE.InstancedMesh(g, mat, max);
    im.count = 0; im.frustumCulled = false; im.receiveShadow = true;
    im.userData.noAO = true;
    this.scene.add(im);
    // Wildblumen: 3–4 Stängel mit kleinen Blüten (über Kreuz, von oben sichtbar); nur die Blüten nehmen die Farbe an
    const fp = [], fc = [], fpet = [];
    for (let k = 0; k < 4; k++) {
      const a = rnd() * 6.28, r = rnd() * 0.16, x = Math.cos(a) * r, z = Math.sin(a) * r, h = 0.3 + rnd() * 0.25, s = 0.055 + rnd() * 0.03;
      const st = [[x - 0.006, 0, z], [x + 0.006, 0, z], [x, h, z]];
      for (const v of st) { fp.push(...v); fc.push(0.15, 0.32, 0.08); fpet.push(0); }
      const quad = (ax, az) => { const P = [[x - ax, h, z - az], [x + ax, h, z + az], [x + az, h + 0.01, z - ax], [x - ax, h, z - az], [x - az, h + 0.01, z + ax], [x + ax, h, z + az]];
        for (const v of P) { fp.push(...v); fc.push(1, 1, 1); fpet.push(1); } };
      quad(s, 0); quad(s * 0.7, s * 0.7);
    }
    const fg = new THREE.BufferGeometry();
    fg.setAttribute('position', new THREE.Float32BufferAttribute(fp, 3));
    fg.setAttribute('color', new THREE.Float32BufferAttribute(fc, 3));
    fg.setAttribute('aPetal', new THREE.Float32BufferAttribute(fpet, 1));
    fg.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(fp.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
    const fm = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    fm.onBeforeCompile = sh => {
      wind(sh);
      sh.vertexShader = 'attribute float aPetal;\n' + sh.vertexShader.replace('#include <color_vertex>', `vColor = vec3(1.0); vColor *= color;
        #ifdef USE_INSTANCING_COLOR
        vColor.xyz *= mix(vec3(1.0), instanceColor.xyz, aPetal);
        #endif`);
    };
    fm.customProgramCacheKey = () => 'nova-flower';
    fm.userData.season = 'keine'; // im Winter wachsen keine Blumen
    const fmax = Math.round(max * 0.09);
    const fim = new THREE.InstancedMesh(fg, fm, fmax);
    fim.count = 0; fim.frustumCulled = false; fim.receiveShadow = true; fim.userData.noAO = true;
    this.scene.add(fim);
    this.grass = { im, max, fim, fmax, cx: 1e9, cz: 1e9, R: this.q >= 4 ? 100 : this.q >= 3 ? 78 : 55, step: this.q >= 4 ? 1.2 : this.q >= 3 ? 1.35 : 1.6 };
  }
  // Gras um die Kamera neu verteilen – in Häppchen von max. ~2 ms pro Bild (vorher ein Stück, das bei Tempo ruckelte)
  updateGrass(cam, t) {
    const G = this.grass;
    if (!G) return;
    this.grassU.uTime.value = t;
    const W = this.world, R = G.R, st = G.step, im = G.im, se = this.season;
    // Jahreszeit: Winter nur vereinzelte strohige Halme, Herbst golden, Frühling mehr Blumen
    const skip = se === 'winter' ? 0.7 : 0, bloom = se === 'spring' ? 2.4 : se === 'autumn' ? 0.15 : se === 'winter' ? 0 : 1;
    const [kr, kg, kb] = { winter: [1.5, 1.12, 0.8], autumn: [1.5, 0.98, 0.55], spring: [0.94, 1.08, 0.88] }[se] || [1, 1, 1];
    if (!G.job && Math.hypot(cam.x - G.cx, cam.z - G.cz) >= 14) {
      G.cx = cam.x; G.cz = cam.z;
      G.job = { x: cam.x, z: cam.z, i0: Math.floor((cam.x - R) / st), i1: Math.ceil((cam.x + R) / st), j: Math.floor((cam.z - R) / st), j1: Math.ceil((cam.z + R) / st), n: 0, nf: 0 };
    }
    const J = G.job;
    if (!J) return;
    const t0 = performance.now(), budget = G.first ? 2.2 : 1e9; // beim allerersten Mal alles auf einmal
    G.first = true;
    for (; J.j <= J.j1 && J.n < G.max; J.j++) {
      const j = J.j;
      for (let i = J.i0; i <= J.i1 && J.n < G.max; i++) {
        let h = (Math.imul(i, 73856093) ^ Math.imul(j, 19349663)) >>> 0;
        const rnd = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return (h >>> 0) / 4294967296; };
        const x = (i + rnd()) * st, z = (j + rnd()) * st;
        const d = Math.hypot(x - J.x, z - J.z);
        if (d > R || rnd() < d / R * 0.75) continue;
        if (W.surfaceAt(x, z) !== 0 || W.edgeAt(x, z) < 1.5) continue;
        const y = W.baseAt(x, z);
        if (y < 2.6 || y > 120 || (skip && rnd() < skip)) continue;
        const sc = (0.7 + rnd() * 0.8) * (1 - d / R * 0.35);
        _m.compose(_p.set(x, y - 0.03, z), _q.setFromEuler(_e.set(0, rnd() * 6.28, 0)), _s.set(sc, sc * (0.8 + rnd() * 0.6), sc));
        im.setMatrixAt(J.n, _m);
        // Farbe in großen Flecken (saftig ↔ trocken) wie die Wiese darunter, dazu etwas Streuung je Büschel
        const patch = Math.sin(x * 0.021 + Math.sin(z * 0.013) * 2) * Math.cos(z * 0.017 - x * 0.006);
        const v = 0.78 + rnd() * 0.4, dry = Math.max(0, patch * 0.5 + (rnd() - 0.5) * 0.25) * 0.55;
        im.setColorAt(J.n, _c.setRGB((v + dry) * kr, (v + dry * 0.55) * kg, v * (1 - dry * 0.8) * kb));
        J.n++;
        // Wildblumen in Gruppen (Blumenwiesen dort, wo es saftig ist)
        if (J.nf < G.fmax && rnd() < (0.05 + Math.max(0, -patch) * 0.12) * bloom) {
          const fs = 0.8 + rnd() * 0.5;
          _m.compose(_p.set(x + 0.3, y - 0.03, z - 0.2), _q.setFromEuler(_e.set(0, rnd() * 6.28, 0)), _s.set(fs, fs, fs));
          G.fim.setMatrixAt(J.nf, _m);
          G.fim.setColorAt(J.nf, _c.set(FLOWER_COLS[Math.floor(rnd() * FLOWER_COLS.length)]));
          J.nf++;
        }
      }
      if (performance.now() - t0 > budget) { J.j++; break; }
    }
    const done = J.j > J.j1 || J.n >= G.max;
    im.count = done ? J.n : Math.max(im.count, J.n);
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    const fim = G.fim;
    fim.count = done ? J.nf : Math.max(fim.count, J.nf);
    fim.instanceMatrix.needsUpdate = true;
    if (fim.instanceColor) fim.instanceColor.needsUpdate = true;
    if (done) G.job = null;
  }

  // ---------- Zuschauer, Boote, Windräder
  buildCrowd() {
    const C = this.world.festival.crowd;
    if (!C || !has('person_a')) return;
    const rnd = mulberry32(21), items = [[], []];
    for (let z = C.z - C.hz + 1; z < C.z + C.hz - 0.5; z += 1.25) {
      for (let x = C.x - C.hx + 1; x < C.x + C.hx - 0.5; x += 1.05) {
        if (rnd() > 0.5) continue;
        const v = rnd() < 0.45 ? 1 : 0;
        items[v].push({ x: x + (rnd() - 0.5) * 0.5, z: z + (rnd() - 0.5) * 0.5, yaw: (rnd() - 0.5) * 0.6, ph: rnd() * 6.28, s: 0.9 + rnd() * 0.2, hue: rnd() });
      }
    }
    this.crowd = [];
    const clothMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const restMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    ['person_a', 'person_b'].forEach((n, v) => {
      const list = items[v];
      if (!list.length) return;
      const cloth = new THREE.InstancedMesh(merged(n, { mat: ['cloth'] }), clothMat, list.length);
      const rest = new THREE.InstancedMesh(merged(n, { notMat: ['cloth'] }), restMat, list.length);
      list.forEach((p, i) => {
        p.y = this.world.baseAt(p.x, p.z);
        cloth.setColorAt(i, _c.setHSL(p.hue, 0.75, 0.55));
        const skin = [0.95, 0.8, 0.62, 0.45][Math.floor(p.hue * 97) % 4];
        rest.setColorAt(i, _c.setRGB(skin + 0.05, skin, skin));
      });
      cloth.castShadow = rest.castShadow = this.q >= 2;
      cloth.userData.noSeason = rest.userData.noSeason = true;
      this.scene.add(cloth, rest);
      this.crowd.push({ list, meshes: [cloth, rest] });
    });
    this.animCrowd(0, 0);
    for (const c of this.crowd) for (const m of c.meshes) { m.computeBoundingSphere(); m.boundingSphere.radius += 2; }
  }
  animCrowd(t, beat) {
    for (const c of this.crowd || []) {
      c.list.forEach((p, i) => {
        const j = Math.max(0, Math.sin(t * 6.5 + p.ph)) * (0.12 + beat * 0.25);
        _m.compose(_p.set(p.x, p.y + j, p.z), _q.setFromEuler(_e.set(0, p.yaw + Math.sin(t * 1.3 + p.ph) * 0.15, 0)), _s.set(p.s, p.s, p.s));
        for (const m of c.meshes) m.setMatrixAt(i, _m);
      });
      for (const m of c.meshes) m.instanceMatrix.needsUpdate = true;
    }
  }

  buildBoats() {
    const B = this.world.boats;
    if (!B || !B.length || !has('boat')) return;
    this.boatIM = new THREE.InstancedMesh(merged('boat'), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), B.length);
    this.boatIM.castShadow = true;
    this.boatIM.frustumCulled = false;
    this.scene.add(this.boatIM);
    this.animBoats(0);
  }
  animBoats(t) {
    if (!this.boatIM) return;
    this.world.boats.forEach((b, i) => {
      const a = t * 0.01 * b.speed + b.phase, rr = b.lake ? 18 : 60;
      const x = b.x + Math.cos(a) * rr, z = b.z + Math.sin(a) * rr;
      _m.compose(_p.set(x, Math.sin(t * 0.9 + b.phase) * 0.25 - 0.15, z),
        _q.setFromEuler(_e.set(Math.sin(t * 0.7 + b.phase) * 0.05, a + Math.PI, Math.sin(t * 1.1 + b.phase) * 0.07 + 0.08)), _s.set(1, 1, 1));
      this.boatIM.setMatrixAt(i, _m);
    });
    this.boatIM.instanceMatrix.needsUpdate = true;
  }

  buildTurbines() {
    const T = this.world.turbines;
    if (!T || !T.length || !has('turbine')) return;
    const base = merged('turbine', { notNode: ['rotor'] });
    const pivot = new THREE.Vector3(0, 63.2, 3.4); // wie in werkstatt/welt.py
    const rot = merged('turbine', { node: ['rotor'] }).translate(-pivot.x, -pivot.y, -pivot.z);
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    const im = new THREE.InstancedMesh(base, mat, T.length);
    this.rotors = [];
    T.forEach((t, i) => {
      _m.compose(_p.set(t.x, t.y - 0.3, t.z), _q.setFromEuler(_e.set(0, t.yaw, 0)), _s.set(1, 1, 1));
      im.setMatrixAt(i, _m);
      const holder = new THREE.Group();
      holder.position.set(t.x, t.y - 0.3, t.z); holder.rotation.y = t.yaw;
      const r = new THREE.Mesh(rot, mat); r.position.copy(pivot); r.rotation.z = t.phase; r.castShadow = true;
      holder.add(r); this.scene.add(holder);
      this.rotors.push(r);
      this.glowPts.push([t.x + Math.sin(t.yaw) * -0.5, t.y + 64.5, t.z + Math.cos(t.yaw) * -0.5, 1, 0.1, 0.1, 6]);
    });
    im.computeBoundingSphere(); im.castShadow = true;
    this.scene.add(im);
  }

  // ---------------------------------------------------------------- Wolken, Leuchtpunkte
  buildClouds() {
    this.cloudMat = new THREE.SpriteMaterial({ map: this.T.cloud, transparent: true, depthWrite: false, fog: false, opacity: 0.85 });
    const rnd = mulberry32(11);
    this.clouds = [];
    const n = this.q >= 1 ? 26 : 12;
    for (let i = 0; i < n; i++) {
      const s = new THREE.Sprite(this.cloudMat);
      const sc = 280 + rnd() * 380;
      s.scale.set(sc, sc * 0.4, 1);
      s.position.set((rnd() * 2 - 1) * 2100, 380 + rnd() * 260, (rnd() * 2 - 1) * 2100);
      s.renderOrder = -5;
      this.scene.add(s); this.clouds.push(s);
    }
  }

  buildGlows() {
    const pts = this.glowPts;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(pts.length * 3), col = new Float32Array(pts.length * 3), size = new Float32Array(pts.length);
    pts.forEach((p, i) => { pos.set(p.slice(0, 3), i * 3); col.set(p.slice(3, 6), i * 3); size[i] = p[6]; });
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('size', new THREE.BufferAttribute(size, 1));
    this.glowMat = makePointMaterial(this.T.glow, true);
    this.glowMat.uniforms.opacity.value = 0;
    this.glowMat.uniforms.nearFade.value = 1;
    const p = new THREE.Points(g, this.glowMat);
    p.frustumCulled = false;
    this.scene.add(p);
  }

  // ---------------------------------------------------------------- Events: Lichtsäulen & Tore
  addBeacon(x, z, color, icon) {
    const y = this.world.heightAt(x, z);
    const mat = new THREE.MeshBasicMaterial({ map: this.T.beam, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, opacity: 0.9 });
    const m = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 220, 16, 1, true), mat);
    m.position.set(x, y + 110, z);
    const ring = new THREE.Mesh(new THREE.RingGeometry(7, 8.2, 40), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(x, y + 0.25, z);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: iconTexture(icon, color), depthWrite: false, fog: false }));
    sp.scale.set(7, 7, 1); sp.position.set(x, y + 9, z);
    this.scene.add(m, ring, sp);
    const b = { m, ring, sp, x, z, y };
    this.beacons.push(b);
    return b;
  }

  // kleiner Bodenmarker (Ring + Symbol, ohne Lichtsäule) – z. B. Aussichtspunkte
  addMarker(x, z, color, icon) {
    const y = this.world.heightAt(x, z);
    const ring = new THREE.Mesh(new THREE.RingGeometry(4.5, 5.4, 36), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.set(x, y + 0.3, z);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: iconTexture(icon, color), depthWrite: false, fog: false }));
    sp.scale.set(5, 5, 1); sp.position.set(x, y + 6, z);
    this.scene.add(ring, sp);
    return { ring, sp, x, z, y };
  }

  buildGates() {
    this.gates = [];
    for (let k = 0; k < 2; k++) {
      const g = new THREE.Group();
      const mat = new THREE.MeshBasicMaterial({ color: k ? 0x8a7bff : 0x1fe0ff, transparent: true, opacity: k ? 0.45 : 0.95 });
      const pyl = new THREE.CylinderGeometry(0.45, 0.6, 7, 10);
      const a = new THREE.Mesh(pyl, mat), b = new THREE.Mesh(pyl, mat);
      a.position.y = b.position.y = 3.5;
      const top = new THREE.Mesh(new THREE.BoxGeometry(1, 0.9, 0.5), mat);
      top.position.y = 7.2;
      const beam = new THREE.Mesh(new THREE.PlaneGeometry(1, 7), new THREE.MeshBasicMaterial({
        map: this.T.beam, color: k ? 0x8a7bff : 0x1fe0ff, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
      }));
      beam.position.y = 3.5;
      g.add(a, b, top, beam);
      g.userData = { a, b, top, beam };
      g.visible = false;
      this.scene.add(g);
      this.gates.push(g);
    }
  }

  setGate(k, x, z, y, tx, tz, width, finish) {
    const g = this.gates[k];
    if (x === null) { g.visible = false; return; }
    g.visible = true;
    g.position.set(x, y, z);
    g.rotation.y = Math.atan2(tx, tz);
    const u = g.userData;
    u.a.position.x = -width / 2; u.b.position.x = width / 2;
    u.top.scale.x = width; u.beam.scale.x = width;
    const col = finish ? 0xffffff : (k ? 0x8a7bff : 0x1fe0ff);
    u.a.material.color.set(col);
    u.beam.material.color.set(finish ? 0xffd23f : col);
  }

  // ---------------------------------------------------------------- pro Bild
  update(dt, t, camPos, beat, playerPos) {
    this.waterU.time.value = t;
    this.water.position.x = Math.round(camPos.x / 50) * 50;
    this.water.position.z = Math.round(camPos.z / 50) * 50;
    this.sky.position.copy(camPos);
    const ld = this.lightDir || this.sunDir;
    this.sun.position.set(playerPos.x + ld.x * 300, playerPos.y + ld.y * 300, playerPos.z + ld.z * 300);
    this.sun.target.position.copy(playerPos);
    this.waterU.fogNear.value = this.scene.fog.near; this.waterU.fogFar.value = this.scene.fog.far;
    for (const c of this.clouds) c.visible = false; // Wolken sind jetzt Teil des Himmels
    // Baum-Blöcke: nah = Blender-Modell, fern = einfache Form, hinter dem Nebel aus
    const fogFar = this.scene.fog.far;
    for (const im of this.treeChunks || []) {
      const bs = im.boundingSphere;
      im.visible = Math.hypot(bs.center.x - camPos.x, bs.center.z - camPos.z) < fogFar + bs.radius;
    }
    // geteilte Bündel: hinter Reichweite/Nebel aus; Gelände-Detailstufen (4× pro Sekunde reicht)
    this._ccT = (this._ccT || 0) - dt;
    if (this._ccT <= 0) this.updateTerrainLod(camPos);
    if (this._ccT <= 0 && this.cullChunks) {
      this._ccT = 0.25;
      for (const im of this.cullChunks) {
        const bs = im.boundingSphere, far = im.userData.chunk === 'fog' ? fogFar : Math.min(fogFar, im.userData.chunk);
        im.visible = Math.hypot(bs.center.x - camPos.x, bs.center.z - camPos.z) < far + bs.radius;
      }
    }
    for (const im of this.smashChunks || []) {
      const bs = im.boundingSphere;
      im.visible = Math.hypot(bs.center.x - camPos.x, bs.center.z - camPos.z) < Math.min(fogFar, 700) + bs.radius;
    }
    const lodD = this.q >= 4 ? 1000 : this.q >= 3 ? 700 : this.q >= 2 ? 420 : this.q >= 1 ? 300 : 180;
    this.updateGrass(camPos, t);
    this.updateProps(camPos);
    this.skyU.time.value = t;
    if (this.windU) { this.windU.uTime.value = t; this.windU.uAmp.value = 1 + (this.rain || 0) * 1.6; }
    for (const L of this.treeLod || []) {
      const d = Math.hypot(L.c.x - camPos.x, L.c.z - camPos.z) - L.r;
      L.hi.visible = d < lodD;
      L.lo.visible = !L.hi.visible && d < fogFar;
    }
    if (this.rotors) for (const r of this.rotors) r.rotation.z -= dt * 0.9;
    this.animBoats(t);
    // Festival
    const dFest = Math.hypot(camPos.x - FESTIVAL.x, camPos.z - FESTIVAL.z), nearFest = dFest < 700;
    // Zuschauer (~180.000 Dreiecke mit Schatten) nur in der Nähe zeichnen
    for (const c of this.crowd || []) for (const m of c.meshes) m.visible = dFest < 520;
    if (this.wheelRot) {
      this.wheelRot.rotation.z += dt * 0.08;
      for (const g of this.gondolas) g.rotation.z = -this.wheelRot.rotation.z;
      this.wheelMat.emissiveIntensity = this.night * 0.9;
    }
    if (nearFest) {
      this._crT = (this._crT || 0) + dt;
      if (this._crT > 1 / 30) { this._crT = 0; this.animCrowd(t, beat); }
      this._ledT = (this._ledT || 0) + dt;
      if (this._ledT > 0.1) { this._ledT = 0; drawLed(this.T, t, beat); if (this.ledMap) this.ledMap.needsUpdate = true; }
      this.stageLights.forEach((h, i) => { h.rotation.z = Math.sin(t * 1.3 + i) * 0.6; h.rotation.x = -0.5 + Math.cos(t * 0.9 + i * 0.7) * 0.35; });
      this.towerBeams.forEach((h, i) => { h.rotation.z = Math.sin(t * 0.4 + i * 1.3) * 0.45; h.rotation.x = Math.cos(t * 0.33 + i) * 0.45; h.children[0].material.opacity = 0.05 + this.night * 0.2; });
    }
    for (const b of this.beacons) {
      const d = Math.hypot(camPos.x - b.x, camPos.z - b.z);
      const vis = b.hidden ? 0 : 1;
      b.m.material.opacity = vis * clamp((d - 30) / 120, 0, 1) * 0.85;
      b.m.visible = b.m.material.opacity > 0.01;
      b.ring.visible = b.sp.visible = vis > 0 && d < 500;
      b.ring.rotation.z += dt;
      b.sp.position.y = b.y + 9 + Math.sin(t * 2 + b.x) * 0.6;
    }
    this.updateDebris(dt);
  }
}

// Vertexfarben nach Höhe abdunkeln (Volumen-Eindruck: Stamm/Unterseite dunkler)
function volumeAO(g, lo, hi) {
  if (!g || !g.attributes.color) return g;
  g.computeBoundingBox();
  const P = g.attributes.position, C = g.attributes.color, y0 = g.boundingBox.min.y, y1 = g.boundingBox.max.y;
  for (let i = 0; i < P.count; i++) {
    const t = Math.pow(clamp((P.getY(i) - y0) / Math.max(0.01, y1 - y0), 0, 1), 0.8), k = lo + (hi - lo) * t;
    C.setXYZ(i, C.getX(i) * k, C.getY(i) * k, C.getZ(i) * k);
  }
  return g;
}
// Hauswände am Boden etwas dunkler (Kontakt zum Boden)
function groundAO(g) {
  if (!g || !g.attributes.color) return g;
  const P = g.attributes.position, C = g.attributes.color;
  for (let i = 0; i < P.count; i++) {
    const k = 0.68 + 0.32 * smoothstep(-0.3, 2.6, P.getY(i));
    C.setXYZ(i, C.getX(i) * k, C.getY(i) * k, C.getZ(i) * k);
  }
  return g;
}

// Punkte-Material mit Größe pro Punkt (Leuchten, Partikel)
// Canvas-Textur auf einer Blender-Fläche lesbar ausrichten (glTF: Bildzeilen von oben → flipY aus;
// dann prüfen, ob Bild-oben nach oben zeigt und ob es gespiegelt ist)
export function fixMirror(mesh, map) {
  const g = mesh.geometry, P = g.attributes.position, U = g.attributes.uv;
  const m = map.clone();
  m.flipY = false;
  m.wrapS = m.wrapT = THREE.RepeatWrapping;
  m.needsUpdate = true;
  if (!U) return m;
  mesh.updateMatrixWorld(true);
  const ix = g.index ? [g.index.getX(0), g.index.getX(1), g.index.getX(2)] : [0, 1, 2];
  const p = ix.map(i => new THREE.Vector3().fromBufferAttribute(P, i).applyMatrix4(mesh.matrixWorld));
  const u = ix.map(i => new THREE.Vector2().fromBufferAttribute(U, i));
  const e1 = p[1].clone().sub(p[0]), e2 = p[2].clone().sub(p[0]);
  const du1 = u[1].x - u[0].x, dv1 = u[1].y - u[0].y, du2 = u[2].x - u[0].x, dv2 = u[2].y - u[0].y;
  const r = 1 / ((du1 * dv2 - du2 * dv1) || 1e-6);
  const T = e1.clone().multiplyScalar(dv2).sub(e2.clone().multiplyScalar(dv1)).multiplyScalar(r); // Richtung +u
  const Bv = e2.clone().multiplyScalar(du1).sub(e1.clone().multiplyScalar(du2)).multiplyScalar(r); // Richtung +v
  const N = e1.clone().cross(e2).normalize();
  let up = Bv.clone().negate(); // flipY aus: Bild-oben = −v
  let flipV = false, flipU = false;
  if (up.y < 0) { flipV = true; up.negate(); }
  if (T.clone().cross(up).dot(N) < 0) flipU = true;
  m.repeat.set(flipU ? -1 : 1, flipV ? -1 : 1);
  m.offset.set(flipU ? 1 : 0, flipV ? 1 : 0);
  return m;
}

export function makePointMaterial(map, additive) {
  return new THREE.ShaderMaterial({
    // nearFade (0/1): Lichthöfe nah an der Kamera ausblenden und in der Größe begrenzen (sonst bildschirmfüllende Flecken)
    uniforms: { map: { value: map }, opacity: { value: 1 }, scale: { value: 600 }, nearFade: { value: 0 } },
    transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, vertexColors: true,
    vertexShader: `attribute float size; varying vec3 vC; varying float vF; uniform float scale, nearFade; void main(){ vC = color; vec4 mv = modelViewMatrix*vec4(position,1.);
      float d = -mv.z; gl_PointSize = size*scale/max(1.0,d); vF = 1.0;
      if (nearFade > 0.5) { vF = smoothstep(6.0, 30.0, d); gl_PointSize = min(gl_PointSize, 260.0); }
      gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `uniform sampler2D map; uniform float opacity; varying vec3 vC; varying float vF; void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vC, t.a*opacity*vF); if (gl_FragColor.a < 0.01) discard; }`,
  });
}

function iconTexture(icon, color) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = color; g.beginPath(); g.arc(64, 64, 56, 0, 7); g.fill();
  g.lineWidth = 8; g.strokeStyle = '#fff'; g.stroke();
  g.fillStyle = '#fff'; g.font = 'bold 64px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(icon, 64, 68);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function groundColor(w, x, z, h, e, slope, out) {
  const n1 = fbm(x / 210, z / 210, 3), n2 = perlin(x / 31, z / 31);
  let r = 0.33 + 0.1 * n1 + 0.03 * n2, g = 0.53 + 0.08 * n1 + 0.035 * n2, b = 0.2 + 0.04 * n1;
  const sx = (x - 620) / 260, sz = (z + 470) / 220;
  const dry = clamp(smoothstep(0.05, 0.5, n1) * 0.45 + Math.exp(-(sx * sx + sz * sz)) * 1.2, 0, 1);
  r = lerp(r, 0.72, dry); g = lerp(g, 0.58, dry); b = lerp(b, 0.34, dry);
  const fx = (x - 610) / 220, fz = (z + 90) / 260, forest = Math.exp(-(fx * fx + fz * fz));
  r = lerp(r, 0.22, forest * 0.6); g = lerp(g, 0.4, forest * 0.6); b = lerp(b, 0.16, forest * 0.6);
  const rock = Math.max(smoothstep(0.5, 0.9, slope), smoothstep(90, 135, h) * 0.7);
  r = lerp(r, 0.5 + 0.05 * n2, rock); g = lerp(g, 0.48 + 0.05 * n2, rock); b = lerp(b, 0.46 + 0.05 * n2, rock);
  const snow = smoothstep(118, 134, h + n2 * 10) * (1 - smoothstep(0.9, 1.4, slope) * 0.7);
  r = lerp(r, 0.95, snow); g = lerp(g, 0.96, snow); b = lerp(b, 1.0, snow);
  const sand = smoothstep(3.6, 1.9, h);
  r = lerp(r, 0.88, sand); g = lerp(g, 0.8, sand); b = lerp(b, 0.6, sand);
  if (h < -0.3) { const d = clamp(-h / 10, 0, 1); r = lerp(0.75, 0.3, d); g = lerp(0.7, 0.4, d); b = lerp(0.52, 0.38, d); }
  if (e < 3.5 && h > -0.3) {
    const k = smoothstep(3.5, 0.6, e);
    const dirt = w.RT[0] !== undefined && w.surfaceAt(x, z) === 2;
    r = lerp(r, dirt ? 0.55 : 0.56, k); g = lerp(g, dirt ? 0.42 : 0.52, k); b = lerp(b, dirt ? 0.28 : 0.45, k);
  }
  out[0] = lin(r); out[1] = lin(g); out[2] = lin(b);
}

// Tageszeit-Schlüsselbilder
const TOD = [
  { h: 0, zen: '#02040e', hor: '#0b1430', sun: '#000000', sunI: 0, amb: 0.35 },
  { h: 5.2, zen: '#060b24', hor: '#1d2048', sun: '#ff6a3a', sunI: 0, amb: 0.4 },
  { h: 6.4, zen: '#2c4a8c', hor: '#ff9a6a', sun: '#ffa060', sunI: 0.9, amb: 0.7 },
  { h: 8.5, zen: '#3b7dd6', hor: '#a9d2f2', sun: '#fff0d8', sunI: 2.2, amb: 1.15 },
  { h: 13, zen: '#2f72cf', hor: '#bfe0f7', sun: '#ffffff', sunI: 2.6, amb: 1.25 },
  { h: 17, zen: '#3a6cc0', hor: '#f3cf9a', sun: '#ffe2b0', sunI: 2.3, amb: 1.1 },
  { h: 18.8, zen: '#2e4590', hor: '#ff9258', sun: '#ffa060', sunI: 1.6, amb: 0.85 },
  { h: 19.9, zen: '#1a2260', hor: '#d0526a', sun: '#ff6a40', sunI: 0.6, amb: 0.6 },
  { h: 21, zen: '#060a22', hor: '#1c1d48', sun: '#000000', sunI: 0, amb: 0.4 },
  { h: 24, zen: '#02040e', hor: '#0b1430', sun: '#000000', sunI: 0, amb: 0.35 },
];
