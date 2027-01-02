// Alle Rennen mit Autopilot zu Ende fahren:  node werkstatt/tests/rennen.mjs [jahreszeit] [regen] [teil/teile]
import { server, browser, spiel, pruefe, ende } from './hilfe.mjs';
const [season = 'summer', regen = '0', teil = '1/1'] = process.argv.slice(2), [k, n] = teil.split('/').map(Number);
const s = await server(), b = await browser(), p = await spiel(b, s.url, { settings: { quality: '0', season }, save: { current: 'lumen' } });
const ids = (await p.evaluate(() => { window.__game.startDriving(); window.__tick(5); return window.__game.events.list.filter(e => e.type === 'race').map(e => e.id); })).filter((_, i) => i % n === k - 1);
for (const id of ids) {
  const r = await p.evaluate(([id, regen]) => {
    const g = window.__game, T = window.__tick; g.weather.rain = g.weather.target = regen; g.settings.weather = 'x'; g.weather.t = 1e9; g.world.rain = regen;
    g.setState('free'); g.events.startRace(g.events.byId(id)); const r = g.events.race, G = r.grid, aus = window.__autopilot(0.9); let weg = 0;
    for (let i = 0; i < 60 * 420 && !(r.shown && (r.ais.every(a => a.done) || r.t > r.finishT + 60)); i++) { T(1); if (!r.started) weg = Math.max(weg, Math.hypot(g.car.pos.x - G.x, g.car.pos.z - G.z)); }
    aus(); const o = { fertig: r.finished, gezeigt: !!r.shown, t: r.finishT, rang: r.rank, feld: r.field, ki: r.ais.filter(a => a.done).length + '/' + r.ais.length, weg };
    g.events.endRace(); g.setState('free'); T(3); return o;
  }, [id, +regen]);
  pruefe(r.fertig && r.gezeigt && r.weg < 0.01, `${id}: Ziel ${r.t.toFixed(1)} s, Platz ${r.rang}/${r.feld}, KI im Ziel ${r.ki}, vor dem Start bewegt ${r.weg.toFixed(2)} m`);
}
pruefe(!p.fehler.length, 'keine Fehler' + (p.fehler.length ? ': ' + p.fehler.slice(0, 3).join(' | ') : ''));
await ende(() => b.close(), s.zu);
