// Verfolgungsjagd allein:  node werkstatt/tests/jagd.mjs [auto] [schwierigkeit 0..2]
import { server, browser, spiel, pruefe, ende } from './hilfe.mjs';
const [car = 'lumen', diff = '1'] = process.argv.slice(2), s = await server(), b = await browser(), p = await spiel(b, s.url, { settings: { quality: '0', season: 'summer', difficulty: +diff }, save: { current: car } });
const r = await p.evaluate(() => {
  const g = window.__game, T = window.__tick, po = g.input.poll.bind(g.input), Q = {}, $ = id => document.getElementById(id), o = { l: [] }; g.startDriving(); T(5);
  // K = Anteil des Kurventempos (0 = stehen bleiben)
  const lauf = (ev, K) => {
    g.fangen.startSolo(ev); const S = g.fangen.solo, path = ev.path, c = g.car, d = []; let hint = ev.s, n = 0;
    g.input.poll = () => { const i = po(); if (!K) return i; const h = path.closest(c.pos.x, c.pos.z, hint, 80); hint = h.s; const sp = Math.max(0, c.vf), q = path.at(path.wrapS(hint + 7 + sp * 0.42), Q);
      let e = Math.atan2(q.x - c.pos.x, q.z - c.pos.z) - c.yaw; while (e > Math.PI) e -= 2 * Math.PI; while (e < -Math.PI) e += 2 * Math.PI;
      let v = 90; for (let k = 2; k < 12 + sp * 1.3; k += 4) v = Math.min(v, Math.sqrt(9.81 * c.stats.grip / Math.max(1e-4, Math.abs(path.at(path.wrapS(hint + k), Q).curv))) + k * 0.16); v *= K;
      return { ...i, steer: Math.max(-1, Math.min(1, -e * 2.4 + c.yawRate * 0.12)), direct: true, throttle: sp < v ? 1 : 0, brake: sp > v + 2 ? 1 : 0, nitro: false, handbrake: false }; };
    while (g.fangen.solo === S && n < 60 * 130) { T(1); n++; if (S.t > 5 && n % 6 === 0) d.push(Math.min(...S.cars.map(f => f.dist))); }
    g.input.poll = po; d.sort((a, b) => a - b); const q = x => (d.length ? Math.round(d[Math.floor(d.length * x)]) : -1);
    const e = { id: ev.id, K, t: Math.min(120, S.t), caught: S.caught, hits: S.hits, nah: q(.1), mitte: q(.5), resets: S.cars.map(f => f.resets), banner: $('banner').textContent }; o.l.push(e); return e;
  };
  for (const id of ['f_stadt', 'f_wald', 'f_kueste']) for (const K of [0, 0.7, 0.92]) lauf(g.events.byId(id), K);
  o.best = g.save.best.f_kueste; o.sterne = g.save.stars.f_kueste; o.danach = { on: g.fangen.on, verkehr: g.traffic.active, tag: $('tag').hidden, saeulen: g.events.list.some(e => e.beacon && e.beacon.hidden) };
  // Bedienung: Hinweis an der Lichtsäule, Pause hält an, Abbrechen räumt auf
  const ev = g.events.byId('f_wald'); g.car.reset(ev.x, ev.z, ev.yaw); T(5); o.hinweis = $('prompt').hidden ? '' : $('prompt').textContent.replace(/\s+/g, ' ').trim();
  $('prompt-go').click(); T(300); const t0 = g.fangen.solo.t; g.pause(); o.knopf = $('p-abort').hidden ? '' : $('p-abort').textContent; T(60); o.pause = g.fangen.solo.t === t0;
  const n0 = g.scene.children.length; $('p-abort').click(); T(3); o.weg = { on: g.fangen.on, state: g.state, teile: n0 - g.scene.children.length };
  return o;
});
for (const e of r.l) console.log(`       ${e.id} K=${e.K}: ${e.t.toFixed(0)} s, erwischt ${(e.caught * 100).toFixed(0)} %, ${e.hits} Rempler, Abstand nah/mittel ${e.nah}/${e.mitte} m, neu gesetzt ${e.resets.join('/')}`);
const still = r.l.filter(e => !e.K), lang = r.l.filter(e => e.K === 0.7), gut = r.l.filter(e => e.K === 0.92);
pruefe(still.every(e => e.caught >= 1 && e.t > 4 && e.t < 30), 'wer stehen bleibt, wird gefangen: ' + still.map(e => e.t.toFixed(0) + ' s').join(', '));
pruefe(gut.reduce((a, e) => a + e.t, 0) > lang.reduce((a, e) => a + e.t, 0), `gut fahren hilft: ${gut.map(e => e.t.toFixed(0)).join('/')} s statt ${lang.map(e => e.t.toFixed(0)).join('/')} s`);
pruefe(r.l.every(e => Math.max(...e.resets) < 30) && /s/.test(r.l[0].banner), `Anzeige am Ende: „${r.l[0].banner}“`);
pruefe(!r.danach.on && r.danach.verkehr && r.danach.tag && !r.danach.saeulen && r.best > 0, `danach aufgeräumt, Rekord ${r.best} s, ${r.sterne || 0} Sterne`);
pruefe(/Verfolgungsjagd/.test(r.hinweis), `Hinweis: „${r.hinweis}“`);
pruefe(r.pause && r.knopf === 'Jagd abbrechen' && !r.weg.on && r.weg.state === 'free' && r.weg.teile >= 6, `Pause hält an, Abbrechen räumt auf ${JSON.stringify(r.weg)}`);
pruefe(!p.fehler.length, 'keine Fehler ' + p.fehler.slice(0, 3).join(' | '));
await ende(() => b.close(), s.zu);
