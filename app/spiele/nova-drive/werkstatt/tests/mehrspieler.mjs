// Mehrspieler-Rennen zwischen zwei Browsern mit falsch gehender Uhr (B +3,7 s) und Netzverzögerung (120–180 ms je Weg):
// gleiches Wetter/gleiche Jahreszeit wie beim Startenden, gemeinsamer Start, gleiche Ergebnisliste, Admin-Flugzeug sichtbar
import { server, browser, spiel, vermittlung, pruefe, ende } from './hilfe.mjs';
const EV = process.argv[2] || 'r_berg', s = await server(), v = await vermittlung(), b = await browser(), query = '?broker=' + encodeURIComponent(v.url);
const init = sk => { const t = performance.timeOrigin; window.__echt = () => t + performance.now(); if (sk) Object.defineProperty(performance, 'timeOrigin', { get: () => t + sk }); };
const auf = (name, skew, season, weather, car) => spiel(b, s.url, { halt: false, query, init, initArg: skew, settings: { name, season, weather, mpAI: true }, save: { current: car } });
const [A, B] = await Promise.all([auf('Anna', 0, 'winter', 'rain', 'kestrel'), auf('Ben', 3700, 'summer', 'sun', 'tundra')]);
for (const p of [A, B]) await p.evaluate(() => { const g = window.__game; g.draw = () => {}; window.__los = 0; const l = g.loop.bind(g); g.loop = t => { l(t); const r = g.events.race; if (r && r.started && !window.__los) window.__los = window.__echt(); }; });
const code = await A.evaluate(() => window.__game.net.create('Anna')); await B.evaluate(c => window.__game.net.join(c), code);
await B.evaluate(() => { const n = window.__game.net, om = n.onMessage.bind(n), pub = n.client.publish.bind(n.client), w = () => 120 + Math.random() * 60; n.onMessage = (t, m) => setTimeout(() => om(t, m), w()); n.client.publish = (...a) => { setTimeout(() => pub(...a), w()); }; });
for (const p of [A, B]) await p.evaluate(() => window.__game.startDriving());
for (const p of [A, B]) await p.waitForFunction(() => { const q = [...window.__game.net.peers.values()][0]; return q && q.syncN >= 6; }, null, { timeout: 30000 });
const off = await B.evaluate(() => [...window.__game.net.peers.values()][0].off);
pruefe(Math.abs(off + 3700) < 60, `Uhrenabgleich: ${off.toFixed(0)} ms (echt −3700)`);
// Flugzeug des Admins
await A.evaluate(() => { const g = window.__game; g.settings.admin = true; g.togglePlane(); });
const flug = await B.waitForFunction(() => { const q = [...window.__game.net.peers.values()][0]; return q && q.pl && q.planeM && q.planeM.visible && !q.model.visible; }, null, { timeout: 15000 }).then(() => true, () => false);
await A.evaluate(() => window.__game.togglePlane());
pruefe(flug, 'B sieht A als Flugzeug');
await A.waitForTimeout(700);
await Promise.all([A, B].map((p, i) => p.evaluate(K => { window.__autopilot(K); }, [0.9, 0.95][i])));
await A.evaluate(id => window.__game.events.startRace(window.__game.events.byId(id)), EV);
await Promise.all([A, B].map(p => p.waitForFunction(() => window.__los, null, { timeout: 40000 })));
const wx = await Promise.all([A, B].map(p => p.evaluate(() => { const g = window.__game; return [g.season, g.world.snow, +g.world.rain.toFixed(2), +window.__los.toFixed(0)]; })));
pruefe(wx[0].slice(0, 3).join() === wx[1].slice(0, 3).join() && wx[1][0] === 'winter' && wx[1][2] > 0.5, `Wetter im Rennen: A ${wx[0].slice(0, 3)} · B ${wx[1].slice(0, 3)} (B hat Sommer/Sonne eingestellt)`);
pruefe(Math.abs(wx[1][3] - wx[0][3]) < 120, `LOS: B ${wx[1][3] - wx[0][3]} ms nach A`);
await Promise.all([A, B].map(p => p.waitForFunction(() => { const r = window.__game.events.race; return r && r.shown && r.ais.every(a => a.done) && [...r.humans.values()].every(h => h.fin); }, null, { timeout: 120000 }).catch(() => {})));
await A.waitForTimeout(900);
const tab = p => p.evaluate(() => [...document.querySelectorAll('#res-table .row')].map(r => r.querySelector('.n').textContent.replace('👤 ', '') + ' ' + r.querySelector('.t').textContent).join(' | '));
const [ta, tb] = await Promise.all([tab(A), tab(B)]);
pruefe(ta && ta === tb, `Ergebnislisten gleich: ${ta}${ta === tb ? '' : ' ≠ ' + tb}`);
for (const p of [A, B]) await p.evaluate(() => document.getElementById('res-continue').click());
await B.waitForTimeout(1200);
const nach = await B.evaluate(() => [window.__game.season, window.__game.world.snow]);
pruefe(nach[0] === 'summer' && nach[1] === 0, `nach dem Rennen hat B wieder ${nach[0]}`);
pruefe(!A.fehler.length && !B.fehler.length, 'keine Fehler ' + [...A.fehler, ...B.fehler].slice(0, 3).join(' | '));
await ende(() => b.close(), s.zu, v.zu);
