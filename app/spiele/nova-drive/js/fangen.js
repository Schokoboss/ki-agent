// Fangen in zwei Spielarten:
// · Verfolgungsjagd (allein, Event-Typ „chase“): drei „Nachtfalken“ jagen dich mit echter Fahrphysik quer über die
//   Insel. Rempler und Einkesseln füllen die Erwischt-Anzeige; 120 s durchhalten = entkommen.
// · Fangen (Mehrspieler): einer ist dran und muss die anderen berühren. Wer am kürzesten dran war, gewinnt.
//   Nur das Gerät des Fängers meldet eine Berührung (fortlaufende Nummer) → alle Geräte haben dieselbe Liste und
//   rechnen daraus auf der gemeinsamen Uhr dieselben Zeiten.
import * as THREE from '../lib/three.module.min.js';
import { RaceAI } from './ai.js';
import { carContact } from './physics.js';
import { CARS, carStats, rating } from './data.js';
import { clock } from './net.js';
import { FESTIVAL } from './terrain.js';
import { clamp, wrapAngle, fmtNum } from './util.js';

const $ = id => document.getElementById(id);
const P = {};
export const CHASE_T = 120;           // so lange durchhalten (s)
const TAG_T = 180, LEAD = 6;          // Fangen: Spielzeit und Vorsprung am Anfang (s)
const SAFE = 2.5;                     // nach dem Anticken kurz niemanden berühren können (s)
const WAYS = [0, 0.22, -0.22, 0.5, -0.5, 0.85, -0.85, 1.3, -1.3];

// Pfeil über einem Auto (Fänger, Verfolger)
function arrow(scene, color) {
  const m = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.3, 4).rotateX(Math.PI), new THREE.MeshBasicMaterial({ color, fog: false }));
  m.userData.noAO = true; m.visible = false; scene.add(m);
  return m;
}
const drop = (scene, m) => { scene.remove(m); m.geometry.dispose(); m.material.dispose(); };

// ---------------------------------------------------------------- Verfolger
class Falke extends RaceAI {
  constructor(g, i, spec, stats) {
    super(g.scene, spec, '#17141f', `Nachtfalke ${i + 1}`, 1, g.world, {});
    this.g = g; this.i = i; this.col = '#ff2e4d';
    this.stats = stats; this.veh.setStats(stats);
    this.mark = arrow(g.scene, 0xff2e4d);
    this.planT = i * 0.03; this.dir = 0; this.stuck = 0; this.back = 0; this.fails = 0; this.hitT = 0; this.farT = 0; this.resets = 0;
  }
  dispose(scene) { super.dispose(scene); drop(scene, this.mark); }
  put(x, z, yaw, v = 0) {
    this.veh.reset(x, z, yaw); this.veh.vel.set(Math.sin(yaw) * v, 0, Math.cos(yaw) * v); this.veh.vf = v;
    this.dir = yaw; this.stuck = this.back = this.fails = this.farT = 0; this.sync(0);
  }
  // freie Richtung zum Ziel: mehrere Wege kurz voraus prüfen (Hindernisse, Wasser, Steilhang), der billigste gewinnt
  plan(tx, tz) {
    const W = this.g.world, v = this.veh, x = v.pos.x, z = v.pos.z, want = Math.atan2(tx - x, tz - z), look = Math.min(10 + Math.max(0, v.vf) * 0.6, Math.hypot(tx - x, tz - z));
    let best = 1e9;
    for (const k of WAYS) {
      const a = want + k, sx = Math.sin(a), sz = Math.cos(a);
      let cost = Math.abs(k) + Math.abs(wrapAngle(a - v.yaw)) * 0.3, h0 = v.pos.y;
      for (let s = 1; s <= 5; s++) {
        const d = look * s / 5, px = x + sx * d, pz = z + sz * d, h = W.heightAt(px, pz), w = 1.25 - s * 0.17;
        if (h < 0.5) cost += 3 * w;
        if (Math.abs(h - h0) > look / 5 * 0.75) cost += 1.2 * w;
        h0 = h;
        for (const c of W.near(px, pz)) {
          const dx = px - c.x, dz = pz - c.z;
          let gap;
          if (c.t === 0) gap = Math.hypot(dx, dz) - c.r;
          else { const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c; gap = Math.hypot(Math.max(0, Math.abs(lx) - c.hx), Math.max(0, Math.abs(lz) - c.hz)); }
          if (gap < 1.7) cost += 4 * w;
        }
      }
      if (cost < best) { best = cost; this.dir = a; }
    }
  }
  hunt(dt, F, go) {
    const v = this.veh, c = this.g.car, d = Math.hypot(c.pos.x - v.pos.x, c.pos.z - v.pos.z);
    this.dist = d; this.hitT = Math.max(0, this.hitT - dt);
    if (!go) { v.vel.set(0, 0, 0); this.sync(dt); this.marker(F.solo.t); return; }
    const sp = Math.max(0, v.vf), vp = Math.hypot(c.vel.x, c.vel.z);
    if ((this.planT -= dt) <= 0) {
      this.planT = 0.09;
      // vorhalten; nah dran setzt sich jeder auf seine Seite (links, hinten, rechts) – so entsteht ein Kessel
      const lead = Math.min(1.3, d / 45), side = (this.i - 1) * (d < 40 ? 2.6 : 9), sy = Math.sin(c.yaw), cy = Math.cos(c.yaw), vor = d < 25 && this.i !== 1 ? 3 : 0;
      this.plan(c.pos.x + c.vel.x * lead - cy * side + sy * vor, c.pos.z + c.vel.z * lead + sy * side + cy * vor);
    }
    const err = wrapAngle(this.dir - v.yaw), ae = Math.abs(err);
    let vT = ae < 0.12 ? 99 : clamp(46 - ae * 34, 9, 46);
    if (d < 16) vT = Math.min(vT, vp + 7);
    let inp = { throttle: sp < vT ? 1 : 0, brake: sp > vT + 3 ? 0.8 : 0, steer: clamp(-err * 2.4 + v.yawRate * 0.12, -1, 1), handbrake: false, nitro: d > 45 && ae < 0.2, direct: true };
    // festgefahren: kurz zurücksetzen und neu anfahren
    this.stuck = sp < 2 && d > 7 ? this.stuck + dt : 0;
    if (this.stuck > 0.8 && this.back <= 0) { this.back = 1.1; this.stuck = 0; this.fails++; }
    if (this.back > 0) { this.back -= dt; inp = { throttle: 0, brake: 1, steer: clamp(err * 2, -1, 1), handbrake: false, nitro: false, direct: true }; }
    else if (sp > 12) this.fails = 0;
    this.farT = d > (this.front ? 340 : 190) ? this.farT + dt : 0;
    if (this.fails >= 3 || this.farT > 2 || v.inWater > 0.5) F.comeBack(this);
    this.acc += dt;
    for (let n = 0; this.acc >= 1 / 60; n++) { if (n >= 4) { this.acc = 0; break; } v.step(1 / 60, inp); this.acc -= 1 / 60; }
    v.impacts.length = 0;
    this.sync(dt, inp); this.marker(F.solo.t);
  }
  marker(t) { const p = this.veh.pos; this.mark.visible = true; this.mark.position.set(p.x, p.y + 3 + Math.sin(t * 5 + this.i) * 0.2, p.z); this.mark.rotation.y = t * 2; }
}

export class Fangen {
  constructor(g) { this.g = g; this.solo = null; this.mp = null; this.mark = null; this.hudT = 0; }
  get on() { return !!(this.solo || this.mp); }
  // Auto festhalten (Fänger während des Vorsprungs)
  get hold() { return !!(this.mp && this.mp.t < 0 && this.mp.it === this.g.net.id); }
  // für Zusammenstöße und Minikarte
  get cars() { return this.solo ? this.solo.cars : []; }

  clearWay() {
    const g = this.g;
    if (g.flight.on) g.flight.stop();
    if (g.rewinding) g.endRewind();
    g.events.cancelSide(); g.events.near = null; g.hud.prompt(null);
    g.tm.clear();
    for (const e of g.events.list) if (e.beacon) e.beacon.hidden = true;
    $('tag').hidden = false;
  }
  stop(text) {
    const g = this.g;
    if (!this.on) return;
    if (this.solo) { for (const f of this.solo.cars) f.dispose(g.scene); g.traffic.active = true; }
    if (this.mp) { const own = g.save.owned[g.save.current] || {}; g.car.setStats(carStats(g.carSpec(), own.up || {})); }
    if (this.mark) { drop(g.scene, this.mark); this.mark = null; }
    this.solo = this.mp = null;
    for (const e of g.events.list) if (e.beacon) e.beacon.hidden = false;
    g.tm.clear(); $('tag').hidden = true;
    if (text) g.hud.toast(text, 'info');
  }
  update(dt) { if (this.solo) this.soloTick(dt); else if (this.mp) this.mpTick(dt); }

  // ---------------------------------------------------------------- Allein: Verfolgungsjagd
  startSolo(ev) {
    const g = this.g;
    this.stop(); this.clearWay();
    const own = g.save.owned[g.save.current] || {}, st = carStats(g.carSpec(), own.up || {}), k = [0.9, 0.96, 1.02][g.settings.difficulty ?? 1];
    // gleiche Leistung wie dein Auto (je nach Schwierigkeit), aber geländetauglich – Optik: Autos ähnlicher Klasse
    const stats = { ...st, top: st.top * k, accel: st.accel * k, grip: st.grip * k, offroad: Math.max(0.6, st.offroad), nitroCap: 4, nitroRegen: 0.25 };
    const R = rating(st), pool = [...CARS].sort((a, b) => Math.abs(rating(carStats(a)) - R) - Math.abs(rating(carStats(b)) - R)).filter(c => c.id !== g.save.current);
    g.traffic.active = false;
    const S = this.solo = { ev, t: -3, caught: 0, hits: 0, cars: [], last: 9, over: false };
    const a = ev.path.at(ev.s, P); g.car.reset(a.x, a.z, Math.atan2(a.tx, a.tz));
    g.camYaw = g.car.yaw; g.camY = undefined; g.skids.cut();
    for (let i = 0; i < 3; i++) {
      const f = new Falke(g, i, pool[i % pool.length], stats), q = ev.path.at(ev.path.wrapS(ev.s - 42 - i * 11), P), side = (i - 1) * 1.6;
      f.put(q.x - q.tz * side, q.z + q.tx * side, Math.atan2(q.tx, q.tz)); S.cars.push(f);
    }
    $('tag').className = 'solo';
    g.hud.toast(`🦅 Drei Nachtfalken sind hinter dir her – ${CHASE_T} Sekunden durchhalten!`, 'warn');
    g.audio.play('whoosh');
  }
  // Verfolger abgehängt oder festgefahren: taucht hinter dir auf einer Straße wieder auf
  comeBack(f) {
    const g = this.g, c = g.car, v = Math.hypot(c.vel.x, c.vel.z), dx = v > 4 ? c.vel.x / v : Math.sin(c.yaw), dz = v > 4 ? c.vel.z / v : Math.cos(c.yaw);
    f.resets++;
    // jeder dritte schneidet dir bei hohem Tempo den Weg ab und kommt von vorn
    const vorne = v > 28 && f.resets % 3 === 0;
    let best = null, bd = 1e9;
    for (const back of vorne ? [-235, -275] : [95, 130, 70]) {
      const x = c.pos.x - dx * back, z = c.pos.z - dz * back;
      for (const r of g.world.roads) {
        const h = r.path.closest(x, z); if (h.dist > 90) continue;
        const p = r.path.at(h.s, P), d = Math.hypot(p.x - c.pos.x, p.z - c.pos.z), vorn = (p.x - c.pos.x) * dx + (p.z - c.pos.z) * dz;
        if ((vorne ? d < 180 || d > 330 || vorn < d * 0.7 : d < 55 || d > 170 || vorn > d * 0.3) || this.cars.some(o => o !== f && Math.hypot(o.pos.x - p.x, o.pos.z - p.z) < 9)) continue;
        if (h.dist < bd) { bd = h.dist; best = { x: p.x, z: p.z, yaw: Math.atan2(p.tx, p.tz) }; }
      }
    }
    if (!best) { f.fails = 0; f.farT = 0; f.back = 1; return; } // keine Straße in der Nähe: später noch einmal
    if (Math.cos(best.yaw - Math.atan2(c.pos.x - best.x, c.pos.z - best.z)) < 0) best.yaw += Math.PI;
    f.front = vorne;
    f.put(best.x, best.z, best.yaw, vorne ? 16 : Math.min(40, v * 0.85 + 6));
  }
  // vom Zusammenstoß gemeldet (Auto des Spielers ↔ Verfolger)
  bump(f, force) {
    const S = this.solo;
    if (!S || S.over || f.hitT > 0 || S.t < 0) return;
    f.hitT = 0.9; S.hits++; S.caught = Math.min(1, S.caught + clamp(0.05 + force * 0.008, 0.05, 0.14));
  }
  soloTick(dt) {
    const g = this.g, S = this.solo, c = g.car;
    if (g.state !== 'free') return; // Pause hält die Jagd an
    S.t += dt;
    const n = Math.ceil(-S.t);
    if (S.t < 0 && n !== S.last) { S.last = n; g.hud.countdown(String(n)); g.audio.play('count'); }
    if (S.t >= 0 && !S.go) { S.go = true; g.hud.countdown('LAUF!'); g.audio.play('go'); }
    for (const f of S.cars) f.hunt(dt, this, S.t >= 0);
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) { // Verfolger nicht ineinander
      const a = S.cars[i], b = S.cars[j], h = Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) < 7 && carContact(a.circles(), b.circles(), a.rad, b.rad);
      if (h) { a.pos.x += h.nx * h.pen / 2; a.pos.z += h.nz * h.pen / 2; b.pos.x -= h.nx * h.pen / 2; b.pos.z -= h.nz * h.pen / 2; }
    }
    if (S.t < 0) { this.soloHud(99); return; }
    const near = Math.min(...S.cars.map(f => f.dist)), slow = Math.hypot(c.vel.x, c.vel.z) < 5;
    if (near < 7.5 && slow) S.caught += dt * 0.3; else if (near > 30) S.caught -= dt * 0.035;
    S.caught = clamp(S.caught, 0, 1);
    this.soloHud(near);
    if (S.caught >= 1 || S.t >= CHASE_T) this.soloEnd(S.t >= CHASE_T);
  }
  soloHud(near) {
    const S = this.solo, t = Math.max(0, S.t), st = S.ev.stars;
    $('tag-role').textContent = near < 15 ? 'DICHT DRAN!' : 'Nachtfalken';
    $('tag-time').textContent = `${Math.floor(t)} / ${CHASE_T} s`;
    $('tag-sub').textContent = [0, 1, 2].map(i => (t >= st[i] ? '★' : '☆')).join('') + (S.t >= 0 ? ` · nächster ${Math.round(near)} m` : ' · gleich geht’s los');
    $('tag-bar').style.width = (S.caught * 100).toFixed(0) + '%';
    $('tag').classList.toggle('alarm', S.caught > 0.6 || near < 15);
  }
  soloEnd(won) {
    const g = this.g, S = this.solo, ev = S.ev, sec = Math.min(CHASE_T, Math.floor(S.t)), stars = ev.stars.filter(s => sec >= s).length, rec = g.save.best[ev.id] || 0;
    if (sec > rec) g.save.best[ev.id] = sec;
    this.stop();
    g.hud.banner(won ? 'Entkommen!' : 'Erwischt!', `${sec} s`, stars, won ? 'Die Nachtfalken geben auf' : sec > rec && rec ? 'Neuer Rekord!' : `Halte ${ev.stars[Math.min(2, stars)]} s durch für ${stars + 1 > 3 ? 3 : stars + 1} ★`);
    g.audio.play(won ? 'win' : 'crash'); if (won && g.confetti) g.confetti();
    if (won) g.save.stats.escapes = (g.save.stats.escapes || 0) + 1;
    g.events.giveStars(ev, stars);
  }

  // ---------------------------------------------------------------- Mehrspieler: Fangen
  // Startnachricht an alle; wer dran ist, wird ausgelost
  startMp() {
    const g = this.g, n = g.net;
    if (!n.active || !n.peers.size) { g.hud.toast('Fangen geht ab zwei Spielern – lade zuerst jemanden in den Raum ein', 'warn'); return false; }
    const ids = [n.id, ...n.peers.keys()].sort(), e = { type: 'tag', from: n.id, at: Math.round(clock()), seed: 1 + Math.floor(Math.random() * 1e9), ids, it: ids[Math.floor(Math.random() * ids.length)], dur: TAG_T, wx: { r: +(g.world.rain || 0).toFixed(2), s: g.season } };
    n.send(e); this.beginMp(e);
    return true;
  }
  beginMp(e) {
    const g = this.g, n = g.net;
    if (!Array.isArray(e.ids) || !e.ids.includes(n.id) || !e.ids.includes(e.it)) return;
    this.stop(); this.clearWay();
    this.mp = { seed: e.seed, from: e.from, at: +e.at, off: n.offOf(e.from) ?? 0, dur: clamp(+e.dur || TAG_T, 20, 900), ids: [...e.ids].sort(), wx: e.wx || null, it: e.it, n: 0, hist: [{ t: 0, id: e.it }], safe: 0, t: -LEAD, last: 99, gone: new Set(), names: {}, miss: {} };
    for (const id of this.mp.ids) this.mp.names[id] = this.nameOf(id);
    // gleiche Fahrleistung für alle (sonst gewinnt das teuerste Auto), mit etwas Geländegang für Wiesen und Abkürzungen
    this.power();
    // Startplätze für alle fest aus der Startnachricht: die Läufer nebeneinander, der Fänger 18 m dahinter
    const run = this.mp.ids.filter(id => id !== e.it), k = run.indexOf(n.id), o = k < 0 ? 0 : (k % 5 - Math.min(4, run.length - 1) / 2) * 6;
    g.car.reset(FESTIVAL.x + 18 + o, FESTIVAL.z - (k < 0 ? 30 : 48) + Math.floor(Math.max(0, k) / 5) * -9, Math.PI);
    g.camYaw = g.car.yaw; g.camY = undefined; g.skids.cut();
    this.mark ||= arrow(g.scene, 0xff2e4d);
    $('tag').className = 'mp';
    g.audio.play('whoosh');
    g.hud.banner(e.it === n.id ? 'Du bist dran!' : `${this.mp.names[e.it]} ist dran`, 'Fangen', null, e.it === n.id ? `Fang die anderen – sie haben ${LEAD} s Vorsprung` : 'Hau ab! Wer am kürzesten dran ist, gewinnt');
  }
  nameOf(id) { const n = this.g.net; return id === n.id ? this.g.settings.name || 'Du' : (n.peers.get(id) || {}).name || (this.mp && this.mp.names[id]) || 'Spieler'; }
  power() {
    const M = this.mp, st = carStats(CARS.find(c => c.id === 'lumen')), it = M.it === this.g.net.id;
    this.g.car.setStats({ ...st, offroad: 0.65, top: st.top * (it ? 1.05 : 1), accel: st.accel * (it ? 1.08 : 1), nitroRegen: it ? 0.3 : 0.12 });
  }
  // Nachricht „angetickt“: nur höhere Nummern zählen, doppelte oder verspätete Meldungen ändern nichts
  onPass(m) { if (this.mp && m.seed === this.mp.seed) this.pass(m.to, +m.t, +m.n); }
  pass(to, t, n) {
    const M = this.mp, g = this.g, me = g.net.id;
    if (!(n > M.n) || !M.ids.includes(to) || !isFinite(t)) return;
    const was = M.it;
    M.n = n; M.it = to; M.hist.push({ t: Math.max(t, M.hist[M.hist.length - 1].t), id: to }); M.safe = t + SAFE;
    this.power();
    if (to === me) { g.hud.countdown('DU BIST DRAN!'); g.audio.play('crash'); g.buzz && g.buzz(120); }
    else { g.hud.toast(was === me ? `✋ ${this.nameOf(to)} erwischt!` : `${this.nameOf(to)} ist jetzt dran`, 'info'); g.audio.play(was === me ? 'bank' : 'cp'); }
  }
  tell(to) { const M = this.mp, t = +M.t.toFixed(3), n = M.n + 1; this.g.net.send({ type: 'tagp', from: this.g.net.id, seed: M.seed, to, t, n }); this.pass(to, t, n); }
  // wie lange war wer dran? (aus der gemeinsamen Liste, daher überall gleich)
  times(until) {
    const M = this.mp, o = Object.fromEntries(M.ids.map(id => [id, 0]));
    M.hist.forEach((h, i) => { const b = Math.min(until, i + 1 < M.hist.length ? M.hist[i + 1].t : until); o[h.id] += Math.max(0, b - Math.min(h.t, until)); });
    return o;
  }
  mpTick(dt) {
    const g = this.g, net = g.net, M = this.mp, me = net.id, c = g.car;
    if (!net.room) { this.stop('Fangen beendet – Verbindung zum Raum verloren'); return; }
    const o = net.offOf(M.from); if (o !== null) M.off = o;
    M.t = (clock() + M.off - M.at) / 1000 - LEAD;
    if (M.t < 0) { const n = Math.ceil(-M.t); if (n !== M.last && n <= 3) { M.last = n; g.hud.countdown(String(n)); g.audio.play('count'); } } else if (!M.go) { M.go = true; g.hud.countdown('LOS!'); g.audio.play('go'); }
    // Ausgestiegene: Raum verlassen oder seit 3 s nicht mehr im Spiel
    for (const id of M.ids) {
      if (id === me || M.gone.has(id)) continue;
      const p = net.peers.get(id); M.miss[id] = p && p.tg === M.seed ? 0 : (M.miss[id] || 0) + dt;
      if (M.miss[id] > (M.t < 4 ? 8 : 3)) { M.gone.add(id); g.hud.toast(`${this.nameOf(id)} spielt nicht mehr mit`, 'info'); }
    }
    const da = M.ids.filter(id => !M.gone.has(id));
    if (da.length < 2) { this.stop('Fangen beendet – niemand mehr da'); return; }
    // Fänger weg → das Gerät mit der kleinsten Kennung lost den nächsten aus
    if (M.gone.has(M.it) && da[0] === me && M.t < M.dur) this.tell(da[(M.n + M.seed) % da.length]);
    if (M.t >= M.dur) { this.mpEnd(); return; }
    const mates = da.filter(id => id !== me).map(id => net.peers.get(id)).filter(p => p && p.pos && p.model && p.drive);
    if (M.it === me && M.t > 0 && M.t > M.safe && (g.state === 'free')) {
      for (const p of mates) if (Math.hypot(p.pos.x - c.pos.x, p.pos.z - c.pos.z) < 7 && Math.abs(p.pos.y - c.pos.y) < 3 && carContact(c.circles(), p.circles(), c.rad + 0.3, p.rad + 0.3)) { this.tell(p.id); break; }
    }
    // Pfeil über dem Fänger
    const it = net.peers.get(M.it), K = this.mark;
    K.visible = !!(it && it.pos && it.model && it.model.visible);
    if (K.visible) { K.position.set(it.pos.x, it.pos.y + 3.1 + Math.sin(g.time * 5) * 0.2, it.pos.z); K.rotation.y = g.time * 2.5; }
    this.mpHud(mates, it);
  }
  mpHud(mates, it) {
    const M = this.mp, g = this.g, c = g.car, mine = M.it === g.net.id, sec = Math.ceil(Math.max(0, M.dur - Math.max(0, M.t)));
    // Richtung und Abstand: Fänger sieht den Nächsten, die anderen den Fänger
    let z = it;
    if (mine) { z = null; let b = 1e9; for (const p of mates) { const d = Math.hypot(p.pos.x - c.pos.x, p.pos.z - c.pos.z); if (d < b) { b = d; z = p; } } }
    const d = z && z.pos ? Math.hypot(z.pos.x - c.pos.x, z.pos.z - c.pos.z) : null;
    $('tag-role').textContent = mine ? 'DU BIST DRAN' : `${this.nameOf(M.it)} ist dran`;
    $('tag-time').textContent = M.t < 0 ? `Vorsprung ${Math.ceil(-M.t)}` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    const a = d === null ? 0 : wrapAngle(c.yaw - Math.atan2(z.pos.x - c.pos.x, z.pos.z - c.pos.z));
    $('tag-sub').innerHTML = (d === null ? '' : `<i style="transform:rotate(${a.toFixed(2)}rad)"></i> `) + `<span></span>`;
    $('tag-sub').querySelector('span').textContent = `${d === null ? '' : Math.round(d) + ' m · '}du warst ${Math.round(this.times(Math.max(0, M.t))[g.net.id])} s dran`;
    $('tag').classList.toggle('alarm', mine || (d !== null && d < 25));
  }
  mpEnd() {
    const g = this.g, M = this.mp, me = g.net.id, T = this.times(M.dur);
    const rows = M.ids.map(id => ({ id, name: this.nameOf(id), t: T[id], gone: M.gone.has(id), me: id === me })).sort((a, b) => a.gone - b.gone || a.t - b.t || (a.id < b.id ? -1 : 1));
    const pos = rows.findIndex(r => r.me) + 1, cr = pos === 1 ? 3000 : 1000;
    this.lastRows = rows;
    this.stop();
    $('fang-title').textContent = pos === 1 ? 'GEWONNEN!' : `${pos}. Platz`;
    const box = $('fang-table'); box.innerHTML = '';
    rows.forEach((r, i) => {
      const e = document.createElement('div'); e.className = 'row' + (r.me ? ' me' : '');
      e.innerHTML = `<span class="p">${r.gone ? '–' : i + 1}</span><span class="n"></span><span class="t">${r.gone ? 'ausgestiegen' : r.t.toFixed(1).replace('.', ',') + ' s dran'}</span>`;
      e.querySelector('.n').textContent = r.name; box.appendChild(e);
    });
    $('fang-reward').textContent = `+${fmtNum(cr)} CR`;
    g.reward(cr, pos === 1 ? 300 : 100, false); g.audio.play('win'); if (pos === 1 && g.confetti) g.confetti();
    g.prevState = 'free'; g.state = 'paused'; g.backTo = 'game'; g.showScreen('fang');
  }
}
