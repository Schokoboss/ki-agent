// Jahreszeiten, Schneemann-Jagd, Weihnachtsbaum, Silvester-Feuerwerk
import { server, browser, spiel, pruefe, ende } from './hilfe.mjs';
const s = await server(), b = await browser();
const p = await spiel(b, s.url, { settings: { quality: '2', season: 'winter' } });
const r = await p.evaluate(async () => {
  const g = window.__game, T = window.__tick, W = g.winter, S = g.silvester, o = {};
  S.now = () => new Date(2026, 5, 15); g.startDriving(); T(20);
  o.winter = { snow: g.world.snow, baum: W.tree.visible, maenner: W.spots.length, naechste: Math.min(...W.spots.flatMap((a, i) => W.spots.slice(i + 1).map(c => Math.hypot(a.x - c.x, a.z - c.z)))), minikarte: W.nearby(W.spots[0].x, W.spots[0].z).length };
  // jeden Schneemann mit echter Physik umfahren
  const po = g.input.poll.bind(g.input); let cr = g.save.credits; const fehl = [];
  W.spots.forEach((m, i) => {
    const d = 9; g.car.reset(m.x + Math.sin(m.yaw) * d, m.z + Math.cos(m.yaw) * d, m.yaw + Math.PI); g.camY = undefined;
    g.input.poll = () => Object.assign(po(), { throttle: 1 }); T(150); g.input.poll = po; if (m.alive) fehl.push(i);
  });
  o.jagd = { gefunden: g.save.snowmen.ids.length, fehl, cr: g.save.credits - cr, banner: document.getElementById('banner').textContent };
  // Jahreszeiten umschalten
  o.zeiten = {};
  for (const z of ['spring', 'summer', 'autumn', 'winter', 'summer']) { g.settings.season = z; T(3); window.__zeichnen(); o.zeiten[z] = [g.season, g.world.snow, W.tree.visible, W.treeCol.r, W.men.visible, g.leafFx.pts.visible, g.snowFx.pts.visible, g.hud.mapImg === g.mapBase]; }
  g.settings.season = 'auto'; T(1); o.auto = g.season;
  // Haftung: Schnee kostet abseits der Straße mehr als auf ihr
  // Silvester
  g.scenery.setTime(23); g.settings.time = 'x'; T(700); const lebt = () => (S.fx ? [...S.fx.life].filter(v => v > 0).length : 0); o.vorher = lebt();
  S.now = () => new Date(2026, 11, 31, 20, 0, 0); T(600); o.abend = { an: S.on, leben: [...S.fx.life].filter(v => v > 0).length };
  const zaehl = document.getElementById('countdown'), texte = new Set(); let ms = new Date(2026, 11, 31, 23, 59, 48).getTime(); S.now = () => new Date(ms);
  for (let i = 0; i < 60 * 20; i++) { ms += 16.7; T(1); texte.add(zaehl.textContent); if (/neues Jahr/.test(document.getElementById('banner').textContent)) o.gruss ||= document.getElementById('banner').textContent; }
  o.count = [...texte].filter(t => /^\d+$/.test(t)).length; o.finale = [...S.fx.life].filter(v => v > 0).length;
  const t0 = performance.now(); for (let i = 0; i < 300; i++) S.update(0.016, 500); o.ms = (performance.now() - t0) / 300;
  S.now = () => new Date(2027, 0, 2); T(700); o.danach = { an: S.on, leben: [...S.fx.life].filter(v => v > 0).length };
  return o;
});
pruefe(r.winter.snow === 1 && r.winter.baum && r.winter.maenner === 15 && r.winter.minikarte === 1, `Winter: Schnee, Baum, ${r.winter.maenner} Schneemänner (Mindestabstand ${r.winter.naechste.toFixed(0)} m)`);
pruefe(r.jagd.gefunden === 15 && r.jagd.cr >= 17500, `Schneemann-Jagd: ${r.jagd.gefunden}/15 umgefahren, +${r.jagd.cr} CR, „${r.jagd.banner}“ ${r.jagd.fehl.length ? 'nicht getroffen: ' + r.jagd.fehl : ''}`);
const Z = r.zeiten;
pruefe(Z.winter[1] === 1 && Z.winter[2] && Z.summer[1] === 0 && !Z.summer[2] && Z.summer[3] < 0 && !Z.summer[4] && Z.autumn[5] && !Z.summer[5] && Z.summer[7] && !Z.autumn[7], 'Umschalten: ' + JSON.stringify(Z));
pruefe(['spring', 'summer', 'autumn', 'winter'].includes(r.auto), 'Automatisch = ' + r.auto);
pruefe(r.vorher === 0 && r.abend.an && r.abend.leben > 60, `Silvester-Abend: ${r.abend.leben} Funken, im Sommer ${r.vorher}`);
pruefe(r.count >= 10 && /2027/.test(r.gruss || '') && r.finale > 300, `Mitternacht: Countdown ${r.count} Zahlen, „${r.gruss}“, Finale ${r.finale} Funken, ${r.ms.toFixed(2)} ms/Bild`);
pruefe(!r.danach.an && r.danach.leben === 0, `am 2. Januar wieder aus (${r.danach.leben} Funken)`);
pruefe(!p.fehler.length, 'keine Fehler' + (p.fehler.length ? ': ' + p.fehler.slice(0, 3).join(' | ') : ''));
await ende(() => b.close(), s.zu);
