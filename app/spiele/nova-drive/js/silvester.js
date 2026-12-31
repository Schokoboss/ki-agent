// Silvester und Neujahr (31.12. und 1.1. nach der Uhr des Geräts): großes Feuerwerk mit steigenden Raketen über dem
// Festival, von der ganzen Insel aus zu sehen. Um Mitternacht Countdown, Finale und Neujahrsgruß.
import { Particles } from './effects.js';
import { FESTIVAL } from './terrain.js';
import { clamp } from './util.js';

const COLS = [[1, 0.25, 0.2], [1, 0.75, 0.2], [0.35, 1, 0.45], [0.35, 0.6, 1], [0.8, 0.4, 1], [1, 0.4, 0.75], [1, 0.95, 0.85]];
const pick = a => a[Math.floor(Math.random() * a.length)];
export const isSilvester = d => (d.getMonth() === 11 && d.getDate() === 31) || (d.getMonth() === 0 && d.getDate() === 1);
const DAUER = 600; // Finale nach Mitternacht (s)

export class Silvester {
  constructor(g, now = () => new Date()) { this.g = g; this.now = now; this.fx = null; this.rockets = []; this.t = 0; this.sec = -1; this.date = now(); this.dateT = 0; }
  get on() { return isSilvester(this.date); }
  // Sekunden seit Neujahr (negativ = davor), nur rund um Mitternacht sinnvoll
  sinceNewYear() { const d = this.date, y = d.getFullYear() + (d.getMonth() === 11 ? 1 : 0); return (d - new Date(y, 0, 1)) / 1000; }

  update(dt, scale) {
    if ((this.dateT -= dt) <= 0) { this.dateT = 0.2; this.date = this.now(); }
    if (!this.on && !this.rockets.length && !this.fx) return;
    const g = this.g, q = g.quality;
    this.fx ||= new Particles(g.scene, g.T.glow, q >= 2 ? 1500 : 700, true);
    if (this.on) this.midnight();
    const s = this.sinceNewYear(), finale = s >= 0 && s < DAUER, night = g.scenery.night;
    if (this.on && (night > 0.4 || finale) && (this.t -= dt) <= 0) {
      this.t = finale ? 0.18 + Math.random() * 0.35 : 0.7 + Math.random() * 1.3;
      this.launch();
    }
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      r.v -= 16 * dt; r.y += r.v * dt; r.x += r.vx * dt;
      this.fx.emit(r.x, r.y, r.z, (Math.random() - 0.5) * 3, -6, (Math.random() - 0.5) * 3, 1, 0.7, 0.35, 1.3, 0.5, { grav: 4, drag: 1, grow: -0.7 });
      if (r.v < 6) { this.rockets.splice(i, 1); this.burst(r); }
    }
    this.fx.update(dt, scale);
  }

  // Countdown (nur beim freien Fahren) und Neujahrsgruß genau um Mitternacht
  midnight() {
    const g = this.g, s = Math.floor(this.sinceNewYear());
    if (s === this.sec) return;
    const vor = this.sec; this.sec = s;
    if (g.state !== 'free') return;
    if (s >= -10 && s < 0) { g.hud.countdown(String(-s)); g.audio.play('count'); }
    else if (s >= 0 && s < 5 && vor < 0) { g.hud.banner('Frohes neues Jahr!', String(this.date.getFullYear()), null, 'Nova Drive wünscht dir gute Fahrt 🎆'); g.audio.play('win'); }
  }

  launch() {
    const z = FESTIVAL.z + 40 + Math.random() * 150, x = FESTIVAL.x + (Math.random() - 0.5) * 260;
    this.rockets.push({ x, y: this.g.world.heightAt(x, z) + 2, z, vx: (Math.random() - 0.5) * 8, v: 52 + Math.random() * 16, art: pick(['kugel', 'kugel', 'ring', 'weide', 'doppel']) });
  }
  burst({ x, y, z, art }) {
    const g = this.g, n = g.quality >= 2 ? 110 : 55, a = pick(COLS), b = art === 'doppel' ? pick(COLS) : a, big = 27 + Math.random() * 12;
    const kip = Math.random() * 1.2, ck = Math.cos(kip), sk = Math.sin(kip);
    for (let i = 0; i < n; i++) {
      const th = Math.random() * Math.PI * 2, ph = Math.acos(Math.random() * 2 - 1);
      let dx = Math.sin(ph) * Math.cos(th), dy = Math.cos(ph), dz = Math.sin(ph) * Math.sin(th), sp = big * (0.9 + Math.random() * 0.2), c = a;
      if (art === 'ring') { const w = i / n * Math.PI * 2; dx = Math.cos(w); dy = Math.sin(w) * sk; dz = Math.sin(w) * ck; } // gekippter Kreis
      if (art === 'doppel' && i % 2) { sp *= 0.55; c = b; }
      if (art === 'weide') { c = COLS[1]; sp *= 0.75; }
      this.fx.emit(x, y, z, dx * sp, dy * sp, dz * sp, c[0], c[1], c[2], 3.8, art === 'weide' ? 3.6 : 2.2, art === 'weide' ? { grav: 7, drag: 0.9, grow: -0.5 } : { grav: 6, drag: 1.35, grow: -0.6 });
    }
    const cp = g.camera.position, d = Math.hypot(cp.x - x, cp.z - z);
    if (d < 1100) setTimeout(() => g.audio.play('firework', clamp(1 - d / 1100, 0.08, 1)), d / 340 * 1000);
  }
}
