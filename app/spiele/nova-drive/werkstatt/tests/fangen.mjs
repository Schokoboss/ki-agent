// Fangen im Mehrspieler: drei Browser, einer mit falscher Uhr und Netzverzögerung; Anticken, gleiche Liste, Aussteiger
import { server, browser, spiel, vermittlung, pruefe, ende } from './hilfe.mjs';
const s = await server(), v = await vermittlung(), b = await browser(), query = '?broker=' + encodeURIComponent(v.url);
const init = sk => { const t = performance.timeOrigin; if (sk) Object.defineProperty(performance, 'timeOrigin', { get: () => t + sk }); };
const auf = (name, skew, car) => spiel(b, s.url, { halt: false, query, init, initArg: skew, settings: { name, season: 'summer' }, save: { current: car } });
const [A, B, C] = await Promise.all([auf('Anna', 0, 'kubo'), auf('Ben', -2500, 'phantom'), auf('Cem', 900, 'tundra')]), alle = [A, B, C];
for (const p of alle) await p.evaluate(() => { window.__game.draw = () => {}; });
const code = await A.evaluate(() => window.__game.net.create('Anna')); for (const p of [B, C]) await p.evaluate(c => window.__game.net.join(c), code);
await B.evaluate(() => { const n = window.__game.net, om = n.onMessage.bind(n), pub = n.client.publish.bind(n.client), w = () => 110 + Math.random() * 60; n.onMessage = (t, m) => setTimeout(() => om(t, m), w()); n.client.publish = (...a) => { setTimeout(() => pub(...a), w()); }; });
for (const p of alle) await p.evaluate(() => window.__game.startDriving());
for (const p of alle) await p.waitForFunction(() => { const q = [...window.__game.net.peers.values()]; return q.length === 2 && q.every(x => x.syncN >= 5); }, null, { timeout: 30000 });
// Start über den Knopf in der Lobby; Spielzeit für den Test kürzen
await A.evaluate(() => { const g = window.__game, send = g.net.send.bind(g.net), F = g.fangen, bm = F.beginMp.bind(F); g.net.send = e => send(e.type === 'tag' ? Object.assign(e, { dur: 26 }) : e); F.beginMp = e => bm(Object.assign(e, { dur: 26 })); g.pause(); g.showScreen('mp'); g.renderMP(); document.getElementById('mp-tag').click(); });
for (const p of alle) await p.waitForFunction(() => window.__game.fangen.mp, null, { timeout: 8000 });
const ids = await Promise.all(alle.map(p => p.evaluate(() => window.__game.net.id))), start = await Promise.all(alle.map(p => p.evaluate(() => { const g = window.__game, c = g.car; return { it: g.fangen.mp.it, top: +c.stats.top.toFixed(0), pos: [c.pos.x, c.pos.z], hold: g.fangen.hold, frei: Math.min(99, ...g.world.near(c.pos.x, c.pos.z).map(k => Math.hypot(k.x - c.pos.x, k.z - c.pos.z) - (k.t ? Math.hypot(k.hx, k.hz) : Math.max(0, k.r)))) }; })));
pruefe(start.every(x => x.it === start[0].it) && start.filter(x => x.hold).length === 1, `alle sind sich einig, wer dran ist (${['Anna', 'Ben', 'Cem'][ids.indexOf(start[0].it)]})`);
pruefe(Math.max(...start.map(x => x.top)) - Math.min(...start.map(x => x.top)) < 15, `gleich schnelle Autos: ${start.map(x => x.top).join('/')} km/h (Würfel, Phantom, Rover)`);
const abst = [[0, 1], [0, 2], [1, 2]].map(([i, j]) => Math.hypot(start[i].pos[0] - start[j].pos[0], start[i].pos[1] - start[j].pos[1]));
pruefe(Math.min(...abst) > 5 && start.every(x => x.frei > 2), `Startplätze getrennt (${abst.map(x => x.toFixed(0)).join('/')} m) und frei (${start.map(x => x.frei.toFixed(0)).join('/')} m bis zum nächsten Hindernis)`);
const t = await Promise.all(alle.map(p => p.evaluate(() => window.__game.fangen.mp.t))); pruefe(Math.max(...t) - Math.min(...t) < 0.25, `gemeinsame Uhr: ${t.map(x => x.toFixed(2)).join(' / ')} s`);
// dreimal anticken: das Auto des Fängers neben das nächste Opfer setzen
const stand = p => p.evaluate(() => { const M = window.__game.fangen.mp; return M && { it: M.it, n: M.n, t: M.t }; });
await A.waitForFunction(() => window.__game.fangen.mp.t > 0.5, null, { timeout: 12000 });
for (let k = 1; k <= 3; k++) {
  const it = (await stand(A)).it, F = alle[ids.indexOf(it)], opfer = ids[(ids.indexOf(it) + 1) % 3];
  await F.waitForFunction(() => window.__game.fangen.mp.t > window.__game.fangen.mp.safe + 0.3, null, { timeout: 8000 });
  await F.evaluate(o => { const g = window.__game, p = g.net.peers.get(o); g.car.reset(p.pos.x + Math.cos(p.yaw) * 1.7, p.pos.z - Math.sin(p.yaw) * 1.7, p.yaw); }, opfer);
  const ok = await Promise.all(alle.map(p => p.waitForFunction(([o, k]) => { const M = window.__game.fangen.mp; return M && M.n === k && M.it === o; }, [opfer, k], { timeout: 5000 }).then(() => true, () => false)));
  await alle[ids.indexOf(opfer)].evaluate(k => { const c = window.__game.car; c.reset(c.pos.x + (k % 2 ? 45 : -45), c.pos.z - 30 * k, c.yaw); }, k); // wegfahren, sonst geht es sofort weiter
  pruefe(ok.every(Boolean), `Anticken ${k}: auf allen drei Geräten ist ${['Anna', 'Ben', 'Cem'][ids.indexOf(opfer)]} dran`);
}
const pfeil = await Promise.all(alle.map(p => p.evaluate(() => { const g = window.__game; return [g.fangen.mp.it === g.net.id, g.fangen.mark.visible, document.getElementById('tag-role').textContent]; })));
pruefe(pfeil.every(x => x[0] !== x[1]), 'Pfeil über dem Fänger, Anzeige: ' + pfeil.map(x => x[2]).join(' · '));
// Pause hält das Spiel nicht an; am Ende dieselbe Liste
await C.evaluate(() => window.__game.pause());
for (const p of alle) await p.waitForFunction(() => window.__game.screen === 'fang', null, { timeout: 40000 }).catch(() => {});
const tab = await Promise.all(alle.map(p => p.evaluate(() => [...document.querySelectorAll('#fang-table .row')].map(r => r.querySelector('.n').textContent + ' ' + r.querySelector('.t').textContent).join(' | '))));
pruefe(tab[0] && tab.every(x => x === tab[0]), `gleiche Ergebnisliste: ${tab[0]}${tab.every(x => x === tab[0]) ? '' : ' ≠ ' + tab.slice(1).join(' ≠ ')}`);
const summe = tab[0].match(/[\d,]+(?= s dran)/g).reduce((a, x) => a + parseFloat(x.replace(',', '.')), 0); pruefe(Math.abs(summe - 26) < 0.3, `Zeiten ergeben zusammen die Spielzeit (${summe.toFixed(1)} von 26 s)`);
const zurueck = await B.evaluate(() => { document.getElementById('fang-go').click(); const g = window.__game; return [g.state, Math.round(g.car.stats.top), g.fangen.on]; });
pruefe(zurueck[0] === 'free' && zurueck[1] === 325 && !zurueck[2], `danach fährt Ben wieder seinen Phantom (${zurueck[1]} km/h)`);
// zweites Spiel: der Fänger steigt aus → ein anderer ist dran
await B.evaluate(() => window.__game.fangen.startMp()); for (const p of alle) await p.waitForFunction(() => window.__game.fangen.mp && window.__game.fangen.mp.t > 1, null, { timeout: 14000 });
const weg = ids.indexOf((await stand(A)).it), rest = alle.filter((_, i) => i !== weg); await alle[weg].evaluate(() => window.__game.net.leave());
const neu = await Promise.all(rest.map(p => p.waitForFunction(w => { const M = window.__game.fangen.mp; return M && M.it !== w && M.it; }, ids[weg], { timeout: 12000 }).then(h => h.jsonValue(), () => null)));
pruefe(neu[0] && neu[0] === neu[1], 'Fänger steigt aus → beide anderen haben denselben neuen Fänger');
const f = alle.flatMap(p => p.fehler); pruefe(!f.length, 'keine Fehler ' + f.slice(0, 3).join(' | '));
await ende(() => b.close(), s.zu, v.zu);
