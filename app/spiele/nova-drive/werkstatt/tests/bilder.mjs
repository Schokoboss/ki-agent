// Screenshots an festen Orten:  node werkstatt/tests/bilder.mjs <ziel-ordner> <name> [jahreszeit] [grafikstufe] [regen 0..1] [orte]
import { server, browser, spiel } from './hilfe.mjs';
const [ziel = '.', name = 'bild', season = 'summer', q = '3', regen = '0', nur = ''] = process.argv.slice(2);
const s = await server(), b = await browser();
const p = await spiel(b, s.url, { w: 960, h: 540, settings: { quality: q, season }, save: { current: 'aurum' } });
await p.evaluate(() => { window.__game.startDriving(); document.getElementById('hud').hidden = true; });
const ORTE = { wald: ['r_wald', 60, 12.5], pass: ['r_pass', 900, 10], kueste: ['r_kueste', 60, 18.9], stadt: ['r_stadt', 60, 21.5], festival: ['r_festival', -60, 15], see: ['r_see', 200, 9] };
for (const [ort, [id, ds, h]] of Object.entries(ORTE)) {
  if (nur && !nur.split(',').includes(ort)) continue;
  await p.evaluate(([id, ds, h, regen]) => {
    const g = window.__game, ev = g.events.byId(id), P = ev.path.at(ev.path.wrapS(ev.s + ds), {});
    g.settings.time = 'x'; g.scenery.setTime(h); g.weather.rain = g.weather.target = regen; if (regen) g.settings.weather = 'x'; g.weather.t = 1e9;
    g.car.reset(P.x, P.z, Math.atan2(P.tx, P.tz)); g.camYaw = g.car.yaw; g.camY = undefined; g.envT = 99;
    window.__tick(90); g.scenery.setTime(h); g.updateEnv(true); window.__tick(2); window.__zeichnen(); window.__zeichnen();
  }, [id, ds, h, +regen]);
  await p.screenshot({ path: `${ziel}/${name}-${ort}.png`, timeout: 240000 });
}
console.log('Fehler:', p.fehler.join(' | ') || 'keine');
await b.close(); s.zu();
