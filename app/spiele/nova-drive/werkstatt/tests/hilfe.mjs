// Gemeinsame Werkzeuge der Nova-Drive-Tests: kleiner Webserver, Spiel in Chromium öffnen, Bilder von Hand takten,
// Autopilot. Braucht Playwright (npm i playwright). Aufruf der Tests:  node werkstatt/tests/<name>.mjs
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, dirname, normalize, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

export const ROOT = normalize(join(dirname(fileURLToPath(import.meta.url)), '..', '..'));
const TYP = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.glb': 'model/gltf-binary', '.txt': 'text/plain' };

export async function server() {
  const s = createServer(async (q, r) => {
    try {
      const p = normalize(join(ROOT, decodeURIComponent(new URL(q.url, 'http://x').pathname)));
      if (!p.startsWith(ROOT)) throw 0;
      const d = await readFile(p.endsWith('/') ? p + 'index.html' : p);
      r.writeHead(200, { 'content-type': TYP[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' }); r.end(d);
    } catch { r.writeHead(404); r.end(); }
  });
  await new Promise(f => s.listen(0, '127.0.0.1', f));
  return { url: `http://127.0.0.1:${s.address().port}/`, zu: () => s.close() };
}
export const browser = () => chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });

// Spiel öffnen: save/settings überschreiben die Vorgaben; halt = Bilder von Hand takten (window.__tick), Zeichnen nur auf Wunsch
export async function spiel(b, url, { save = {}, settings = {}, w = 320, h = 180, halt = true, query = '', init = null, initArg = null } = {}) {
  const ctx = await b.newContext({ viewport: { width: w, height: h }, serviceWorkers: 'block' });
  if (init) await ctx.addInitScript(init, initArg);
  const p = await ctx.newPage();
  p.fehler = [];
  p.on('pageerror', e => p.fehler.push(e.message + ' @ ' + ((e.stack || '').split('\n')[1] || '').trim()));
  p.on('console', m => { if (m.type() === 'error') p.fehler.push(m.text().slice(0, 300)); });
  await p.goto(url + 'LIES-MICH.txt', { waitUntil: 'commit' });
  const auto = save.current || 'kestrel';
  await p.evaluate(([s, t]) => { localStorage.setItem('novadrive-save-v1', JSON.stringify(s)); localStorage.setItem('novadrive-settings-v1', JSON.stringify(t)); },
    [{ welcomed: true, tut: 99, current: auto, credits: 5000, owned: { [auto]: { up: {}, color: '#e8432e' } }, login: { last: '2099-01-01', streak: 1 }, ...save },
      { quality: '0', voice: false, device: 'pc', keyHelp: false, weather: 'sun', time: 'day', ...settings }]);
  await p.goto(url + 'index.html' + query, { timeout: 300000, waitUntil: 'commit' });
  await p.waitForSelector('#title:not([hidden])', { timeout: 600000 });
  await p.evaluate(halt => {
    const g = window.__game;
    window.__zeichnen = g.draw.bind(g);
    if (halt) { window.requestAnimationFrame = () => 0; g.draw = () => {}; }
    let now = performance.now();
    window.__tick = (n = 1, ms = 16.7) => { for (let i = 0; i < n; i++) { now += ms; g.loop(now); } };
    // Autopilot: folgt der Strecke nach dem Kurvenprofil des eigenen Autos (K = Anteil des Ideals)
    window.__autopilot = K => {
      const po = g.input.poll.bind(g.input), Q = {};
      g.input.poll = () => {
        const i = po(), r = g.events.race;
        if (!r || !r.started || r.finished) return i;
        const c = g.car, path = r.path, sp = Math.max(0, c.vf), q = path.at(path.wrapS(r.pS + 7 + sp * 0.42), Q);
        let e = Math.atan2(q.x - c.pos.x, q.z - c.pos.z) - c.yaw; while (e > Math.PI) e -= 2 * Math.PI; while (e < -Math.PI) e += 2 * Math.PI;
        let v = 1e9; for (let d = 2; d < 10 + sp * 0.9; d += 3) v = Math.min(v, r.prof[path.idx(Math.round(path.wrapS(r.pS + d) / path.ds))]);
        v *= K;
        return { ...i, steer: Math.max(-1, Math.min(1, -e * 2.4 + c.yawRate * 0.12)), direct: true, throttle: sp < v ? 1 : 0, brake: sp > v + 1.5 ? 1 : 0, handbrake: false, nitro: false };
      };
      return () => { g.input.poll = po; };
    };
  }, halt);
  return p;
}
let schlecht = 0;
export const pruefe = (ok, text) => { console.log((ok ? '  ok   ' : '  FEHLT ') + text); if (!ok) schlecht++; return ok; };
export const ende = async (...zu) => { for (const f of zu) await f(); console.log(schlecht ? `${schlecht} Prüfung(en) fehlgeschlagen` : 'alles in Ordnung'); process.exit(schlecht ? 1 : 0); };
// MQTT-Vermittlung für Mehrspieler-Tests (braucht aedes und ws, z. B. über NODE_PATH)
export async function vermittlung() {
  const req = createRequire(import.meta.url), finde = n => { try { return req(n); } catch { return req(req.resolve(n, { paths: (process.env.NODE_PATH || '').split(':').filter(Boolean) })); } };
  const A = finde('aedes'), ws = finde('ws'), http = finde('http');
  const aedes = A.Aedes && A.Aedes.createBroker ? await A.Aedes.createBroker() : A.createBroker ? await A.createBroker() : A.Aedes ? new A.Aedes() : A();
  const s = http.createServer(); new ws.WebSocketServer({ server: s, path: '/mqtt' }).on('connection', (c, r) => aedes.handle(ws.createWebSocketStream(c), r));
  await new Promise(f => s.listen(0, '127.0.0.1', f));
  return { url: `ws://127.0.0.1:${s.address().port}/mqtt`, zu: () => { s.closeAllConnections(); s.close(); aedes.close(); } };
}
