// Winter-Extras: geschmückter Weihnachtsbaum am Festival und die Schneemann-Jagd (15 Schneemänner an den Straßen).
// Beides ist nur im Winter da; umgefahrene Schneemänner bleiben bis zum nächsten Winter weg.
import * as THREE from '../lib/three.module.min.js';
import { part, merge } from './geo.js';
import { mulberry32, fmtNum } from './util.js';
import { FESTIVAL } from './terrain.js';
import { snowGeneric } from './jahreszeit.js';

export const SNOWMEN = 15;
const EACH = 500, ALL = 10000;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _e = new THREE.Euler();
// Ein Winter reicht über Neujahr: Januar bis Juni zählen zum Winter des Vorjahres
const winterKey = (d = new Date()) => d.getFullYear() - (d.getMonth() < 6 ? 1 : 0);

export class Winter {
  constructor(g) {
    this.g = g; this.on = false; this.t = 0;
    this.buildTree(); this.buildSnowmen();
    this.setSeason(g.season);
  }
  found() {
    const s = this.g.save, k = winterKey();
    if (!s.snowmen || s.snowmen.key !== k) s.snowmen = { key: k, ids: [] };
    return s.snowmen.ids;
  }
  setSeason(name) {
    this.on = name === 'winter';
    this.tree.visible = this.on;
    this.treeCol.r = this.on ? 2.6 : -99; // ohne Baum auch kein Hindernis
    this.men.visible = this.on;
    if (this.on) this.refresh();
  }

  // ---------- Weihnachtsbaum
  buildTree() {
    const g = this.g, W = g.world, C = W.festival.crowd;
    // freier Platz auf dem Festivalgelände: nicht auf der Straße, nicht im Publikum, Abstand zu Hindernissen
    const ok = (x, z) => W.edgeAt(x, z) > 9 && !(C && Math.abs(x - C.x) < C.hx + 5 && Math.abs(z - C.z) < C.hz + 5)
      && !W.near(x, z).some(c => Math.hypot(c.x - x, c.z - z) < (c.t === 0 ? c.r : Math.max(c.hx, c.hz)) + 6) && Math.hypot(x - FESTIVAL.x - 18, z - FESTIVAL.z + 30) > 16;
    let best = [FESTIVAL.x - 24, FESTIVAL.z - 8];
    search: for (let r = 0; r < 60; r += 4) for (let a = 0; a < 12; a++) {
      const x = FESTIVAL.x - 14 + Math.cos(a / 12 * 6.283) * r, z = FESTIVAL.z - 12 + Math.sin(a / 12 * 6.283) * r;
      if (ok(x, z)) { best = [x, z]; break search; }
    }
    const [tx, tz] = best, rnd = mulberry32(24);
    const parts = [part(new THREE.CylinderGeometry(0.5, 0.65, 2.4, 10), '#4d3320', 0, 1.2, 0)];
    const H = 17, tiers = 7, cone = y => 5.2 * Math.max(0, 1 - (y - 1.6) / (H - 1.4)); // Radius des Baums in Höhe y
    for (let i = 0; i < tiers; i++) {
      const y = 1.6 + i * 2.15, r = cone(y), h = 3.6 - i * 0.12, geo = new THREE.ConeGeometry(r, h, 18, 1);
      const P = geo.attributes.position; // gezackter Rand: jede zweite Astspitze hängt tiefer und steht weiter vor
      for (let k = 0; k < P.count; k++) if (P.getY(k) < 0) { const f = Math.round((Math.atan2(P.getX(k), P.getZ(k)) + 9.42) / 6.283 * 18) % 2 ? 1.08 : 0.86; P.setXYZ(k, P.getX(k) * f, P.getY(k) - (f > 1 ? 0.35 : 0), P.getZ(k) * f); }
      parts.push(part(geo, i % 2 ? '#1f5a2c' : '#19502a', 0, y + h / 2, 0, 0, i * 0.35));
    }
    // Geschenke
    const GC = [['#d7263d', '#ffd23f'], ['#1b98e0', '#ffffff'], ['#36a852', '#d7263d'], ['#7a5cff', '#ffd23f'], ['#ffd23f', '#d7263d'], ['#ff5fa2', '#ffffff']];
    for (let i = 0; i < 9; i++) {
      const a = i / 9 * 6.283 + rnd() * 0.3, d = 5.6 + rnd() * 1.6, s = 0.8 + rnd() * 0.8, x = Math.cos(a) * d, z = Math.sin(a) * d, [c1, c2] = GC[i % GC.length], ry = rnd() * 3;
      parts.push(part(new THREE.BoxGeometry(s, s * 0.8, s), c1, x, s * 0.4, z, 0, ry), part(new THREE.BoxGeometry(s * 1.03, s * 0.82, s * 0.18), c2, x, s * 0.41, z, 0, ry), part(new THREE.BoxGeometry(s * 0.18, s * 0.82, s * 1.03), c2, x, s * 0.41, z, 0, ry));
    }
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    snowGeneric(mat, g.scenery.seasonU);
    const body = new THREE.Mesh(merge(parts), mat); body.castShadow = body.receiveShadow = true;
    // Stern: zwei gekreuzte Zacken-Körper
    const star = new THREE.Shape(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.48 : 1.15, a = i / 10 * 6.283 + Math.PI / 2; star[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }
    this.starMat = new THREE.MeshBasicMaterial({ color: 0xffd84a });
    this.star = new THREE.Mesh(new THREE.ExtrudeGeometry(star, { depth: 0.25, bevelEnabled: false }).translate(0, 0, -0.125), this.starMat);
    this.star.position.y = H + 1.35;
    // Lichterkette: Spirale farbiger Lämpchen, die versetzt funkeln
    const n = 210, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), ph = new Float32Array(n), L = [[1, 0.25, 0.2], [1, 0.8, 0.25], [0.3, 0.9, 0.4], [0.35, 0.6, 1], [1, 0.45, 0.8], [1, 0.95, 0.8]];
    for (let i = 0; i < n; i++) { const f = i / n, y = 2.1 + f * (H - 2.6), a = f * 6.283 * 9, r = cone(y) * 1.02 + 0.12; pos.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3); col.set(L[i % L.length], i * 3); ph[i] = rnd() * 6.283; }
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); lg.setAttribute('color', new THREE.BufferAttribute(col, 3)); lg.setAttribute('ph', new THREE.BufferAttribute(ph, 1));
    this.lightMat = new THREE.ShaderMaterial({
      uniforms: { t: { value: 0 }, night: { value: 0 }, sc: { value: 600 }, map: { value: g.T.glow } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true,
      vertexShader: 'attribute float ph; uniform float t, night, sc; varying vec3 vC; void main(){ vC = color * (0.45 + 0.55 * sin(t * 2.4 + ph)) * (0.75 + night * 1.1); vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = clamp((0.5 + night * 0.45) * sc / max(1.0, -mv.z), 2.0, 90.0); gl_Position = projectionMatrix * mv; }',
      fragmentShader: 'uniform sampler2D map; varying vec3 vC; void main(){ float a = texture2D(map, gl_PointCoord).a; gl_FragColor = vec4(max(vC, 0.0) * a, 1.0); }',
    });
    const lights = new THREE.Points(lg, this.lightMat);
    this.tree = new THREE.Group(); this.tree.add(body, this.star, lights);
    this.tree.position.set(tx, W.heightAt(tx, tz) - 0.1, tz);
    g.scene.add(this.tree);
    this.treeCol = { t: 0, x: tx, z: tz, r: 2.6 }; W.addCollider(this.treeCol);
  }

  // ---------- Schneemänner
  buildSnowmen() {
    const g = this.g, W = g.world, rnd = mulberry32(2412), spots = [];
    const roads = W.roads.filter(r => r.id !== 'festival');
    for (let tries = 0; tries < 6000 && spots.length < SNOWMEN; tries++) {
      const r = roads[Math.floor(rnd() * roads.length)], p = r.path.at(rnd() * r.path.length, {}), side = rnd() < 0.5 ? 1 : -1, d = r.def.hw + 2.4;
      const x = p.x - p.tz * side * d, z = p.z + p.tx * side * d, y = W.heightAt(x, z);
      if (y < 2.4 || W.edgeAt(x, z) < 1.6 || Math.abs(W.heightAt(x + 1.5, z) - W.heightAt(x - 1.5, z)) + Math.abs(W.heightAt(x, z + 1.5) - W.heightAt(x, z - 1.5)) > 1.3) continue;
      if (spots.some(o => Math.hypot(o.x - x, o.z - z) < 230) || g.events.list.some(e => Math.hypot(e.x - x, e.z - z) < 28)) continue;
      if (W.near(x, z).some(c => Math.hypot(c.x - x, c.z - z) < (c.t === 0 ? c.r : Math.max(c.hx, c.hz)) + 1.6)) continue;
      spots.push({ x, z, y, yaw: Math.atan2(p.x - x, p.z - z), tilt: (rnd() - 0.5) * 0.12, s: 0.95 + rnd() * 0.25 });
    }
    this.spots = spots;
    const ball = (r, y, sq = 0.92) => part(new THREE.SphereGeometry(r, 14, 10).scale(1, sq, 1), '#f2f6fc', 0, y, 0), dot = (x, y, z, r, c) => part(new THREE.SphereGeometry(r, 6, 5), c, x, y, z);
    const parts = [ball(0.72, 0.6), ball(0.52, 1.5), ball(0.37, 2.2),
      part(new THREE.ConeGeometry(0.075, 0.48, 7), '#ff7a1a', 0, 2.2, 0.55, Math.PI / 2),
      dot(-0.13, 2.32, 0.33, 0.05, '#15151a'), dot(0.13, 2.32, 0.33, 0.05, '#15151a'), dot(0, 1.7, 0.49, 0.055, '#15151a'), dot(0, 1.45, 0.52, 0.055, '#15151a'),
      part(new THREE.TorusGeometry(0.36, 0.1, 6, 14), '#d7263d', 0, 1.92, 0, Math.PI / 2), part(new THREE.BoxGeometry(0.16, 0.6, 0.07), '#d7263d', 0.22, 1.62, 0.46, -0.15),
      part(new THREE.CylinderGeometry(0.46, 0.46, 0.06, 14), '#1d1d26', 0, 2.48, 0), part(new THREE.CylinderGeometry(0.29, 0.31, 0.46, 14), '#1d1d26', 0, 2.73, 0), part(new THREE.CylinderGeometry(0.315, 0.315, 0.1, 14), '#7a5cff', 0, 2.56, 0),
      part(new THREE.CylinderGeometry(0.03, 0.045, 0.95, 5), '#5a3d26', -0.8, 1.7, 0, 0, 0, 1.05), part(new THREE.CylinderGeometry(0.03, 0.045, 0.95, 5), '#5a3d26', 0.8, 1.7, 0, 0, 0, -1.05)];
    this.men = new THREE.InstancedMesh(merge(parts), new THREE.MeshLambertMaterial({ vertexColors: true }), Math.max(1, spots.length));
    this.men.castShadow = this.men.receiveShadow = true; this.men.frustumCulled = false;
    g.scene.add(this.men);
  }
  refresh() {
    const f = this.found();
    this.spots.forEach((o, i) => {
      o.alive = !f.includes(i);
      const s = o.alive ? o.s : 0;
      this.men.setMatrixAt(i, _m.compose(_p.set(o.x, o.y - 0.05, o.z), _q.setFromEuler(_e.set(0, o.yaw, o.tilt)), _s.set(s, s, s)));
    });
    this.men.count = this.spots.length; this.men.instanceMatrix.needsUpdate = true;
  }
  // für die Minikarte: Schneemänner in der Nähe
  nearby(x, z, r = 170) { return this.on ? this.spots.filter(o => o.alive && Math.hypot(o.x - x, o.z - z) < r) : []; }

  update(dt, car, driving) {
    if (!this.on) return;
    this.t += dt;
    const g = this.g, n = g.scenery.night;
    this.lightMat.uniforms.t.value = this.t; this.lightMat.uniforms.night.value = n;
    this.star.rotation.y = this.t * 0.6; this.starMat.color.setRGB(1, 0.82, 0.3).multiplyScalar(1 + n * 1.6);
    if (!driving) return;
    for (let i = 0; i < this.spots.length; i++) {
      const o = this.spots[i];
      if (!o.alive || Math.abs(o.x - car.pos.x) > 6 || Math.abs(o.z - car.pos.z) > 6 || Math.abs(o.y - car.pos.y) > 3) continue;
      if (car.circles().some(c => Math.hypot(c[0] - o.x, c[1] - o.z) < car.rad + 0.62 * o.s)) this.smash(i);
    }
  }
  smash(i) {
    const g = this.g, o = this.spots[i], f = this.found(), v = g.car.vel;
    f.push(i); this.refresh();
    for (let k = 0; k < 34; k++) g.smoke.emit(o.x + (Math.random() - 0.5), o.y + 0.3 + Math.random() * 2, o.z + (Math.random() - 0.5), v.x * 0.35 + (Math.random() - 0.5) * 7, 2 + Math.random() * 5, v.z * 0.35 + (Math.random() - 0.5) * 7, 0.8, 0.97, 1, 1.1, 0.7, { drag: 1.6, grow: 1.6, grav: 7 });
    v.x *= 0.96; v.z *= 0.96;
    g.audio.play('smash'); g.buzz && g.buzz(35);
    g.eco.track('smash', 1);
    g.reward(EACH, 50, false);
    const total = this.spots.length;
    if (f.length >= total) {
      g.reward(ALL, 1000, false); g.audio.play('win');
      g.hud.banner('Schneemann-Jagd geschafft!', `+${fmtNum(ALL)} CR`, null, `Alle ${total} Schneemänner erwischt – nächsten Winter stehen neue da`);
    } else g.hud.toast(`⛄ Schneemann ${f.length}/${total} · +${EACH} CR`, 'info');
    g.saveGame();
  }
}
