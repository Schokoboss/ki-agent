// Langzeit-Test der Web-Version von Nova Leistung (https://schokoboss.github.io/ki-agent/leistung/).
// Misst LANGZEIT_MINUTEN lang alle ~15 s wie ein Handy (Pixel 7). Im mittleren Drittel wird die CPU
// künstlich auf die Hälfte gebremst – so, als wäre das Handy heiß. Prüft: Erkennt die Seite das Bremsen?
// Gibt es Fehlalarme, wenn nichts bremst? Wie stark schwanken die Messungen? Gibt es JavaScript-Fehler?
// Danach laufen einmal der FPS-Test (3D-Szene, ca. 40 s) und der Langzeit-Modus (auf 40 s verkürzt). Ohne Grafikchip rechnet Chromium das Bild in Software –
// die FPS-Zahlen sind hier also winzig; geprüft wird nur, dass der Test durchläuft und ein Ergebnis zeigt.
//
//   node handy-tests/web-langzeit.js            (SEITE_URL, LANGZEIT_MINUTEN, ERGEBNIS optional)
const fs = require('fs');
const path = require('path');
const { chromium, devices } = require('playwright');

const SEITE = process.env.SEITE_URL || 'https://schokoboss.github.io/ki-agent/leistung/';
const MINUTEN = parseFloat(process.env.LANGZEIT_MINUTEN || '30');
const OUT = process.env.ERGEBNIS || 'ergebnis';
const BREMSE = 2;   // CPU-Bremse im mittleren Drittel (2 = halbe Geschwindigkeit)

const pruefungen = [];
const notizen = [];
function pruefe(ok, name, detail = '') {
  pruefungen.push({ ok: !!ok, name, detail });
  console.log(`${ok ? '✅' : '❌'} ${name}${detail ? ' – ' + detail : ''}`);
  return !!ok;
}
const median = a => { const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pause = ms => new Promise(r => setTimeout(r, ms));

async function messe(seite) {
  const t = Date.now();
  await seite.click('#messen');
  await seite.waitForFunction(() => {
    const k = document.getElementById('messen');
    return !k.disabled && k.textContent.includes('Nochmal');
  }, null, { timeout: 60000 });
  return seite.evaluate(dauer => {
    const v = JSON.parse(localStorage.getItem('verlauf') || '[]');
    return {
      prozent: parseInt(document.getElementById('prozent').textContent, 10),
      status: document.getElementById('status').textContent,
      punkte: v.length ? v[v.length - 1].p : null,
      kalt: JSON.parse(localStorage.getItem('kalt') || '0'),
      verlaufLaenge: v.length,
      dauer,
    };
  }, Date.now() - t);
}

/** Startet den FPS-Test und wartet, bis die 3D-Bühne wieder zu ist. */
async function fpsTest(seite) {
  const t = Date.now();
  await seite.click('#fps-start');                  // öffnet die Bühne sofort
  await seite.waitForFunction(() => !document.body.classList.contains('buehne-offen') && !document.getElementById('fps-start').disabled,
    null, { timeout: 300000, polling: 500 });
  return seite.evaluate(dauer => {
    const m = document.getElementById('fps-meldung');
    return {
      meldung: m.classList.contains('versteckt') ? '' : m.textContent.trim(),
      zeilen: [...document.querySelectorAll('#fps-tabelle tr')].map(tr => [...tr.cells].map(td => td.textContent.trim())),
      gespeichert: JSON.parse(localStorage.getItem('fpsTest') || 'null'),
      dauer,
    };
  }, Date.now() - t);
}
const fpsZeilen = seite => seite.$$eval('#fps-tabelle tr', z => z.length);

/** Langzeit-Test der Seite (?testdauer=… macht ihn kurz) starten; optional nach `beendenNach` ms selbst beenden. */
async function langzeitTest(seite, stufe, beendenNach = 0, bild = '') {
  const t = Date.now();
  await seite.click(`label[for="ls-${stufe}"]`);
  await seite.click('#lang-start');
  let live = '';
  if (beendenNach) {
    await seite.waitForTimeout(beendenNach);
    await seite.click('#fps-stopp');
  } else {
    // Live-Anzeige auf der Bühne: große FPS-Zahl und Vergleich mit dem Anfang
    live = await seite.waitForFunction(() => {
      const f = document.getElementById('ll-fps'), v = document.getElementById('ll-vergleich');
      return f && /\d/.test(f.textContent) && v && /Anfang \d/.test(v.textContent)
        ? f.textContent + ' FPS · ' + v.textContent + ' · ' + document.getElementById('ll-rest').textContent : false;
    }, null, { timeout: 120000, polling: 500 }).then(h => h.jsonValue()).catch(() => '');
    if (bild) {   // Bild vom Gefecht: kurz warten, bis Schüsse und Rauch zu sehen sind
      await seite.waitForTimeout(4000);
      await seite.screenshot({ path: bild }).catch(() => {});
    }
  }
  await seite.waitForFunction(() => !document.body.classList.contains('buehne-offen') && !document.getElementById('lang-start').disabled,
    null, { timeout: 300000, polling: 500 });
  return seite.evaluate(dauer => {
    const m = document.getElementById('lang-meldung');
    return {
      meldung: m.classList.contains('versteckt') ? '' : m.textContent.trim(),
      sichtbar: !document.getElementById('lang-ergebnis').classList.contains('versteckt'),
      kacheln: [...document.querySelectorAll('#lang-zahlen .kennzahl')].map(k => [...k.children].map(c => c.textContent.trim()).join(' ')),
      linie: (document.querySelector('#lang-diagramm path.linie') || { getAttribute: () => '' }).getAttribute('d'),
      rat: [...document.querySelectorAll('#lang-rat p')].map(p => p.textContent),
      urteil: (document.getElementById('lang-urteil-titel') || {}).textContent || '',
      empfehlung: [...document.querySelectorAll('#lang-empfehlung-liste dt')].map(d => d.textContent + ' ' + d.nextElementSibling.textContent),
      streifen: document.querySelectorAll('#lang-diagramm rect[class^="st-"]').length,
      liste: document.querySelectorAll('#lang-liste li').length,
      gespeichert: JSON.parse(localStorage.getItem('langzeit') || 'null'),
      gefecht: window.novaGefecht ? window.novaGefecht() : null,
      dauer,
    };
  }, Date.now() - t).then(r => Object.assign(r, { live }));
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });

  // 1) Ist online dieselbe Seite wie im Repo? Nach einem Push wird sie parallel veröffentlicht – bis zu 8 min warten.
  //    Ist sie dann immer noch alt, wird die Seite aus dem Repo getestet (die Prüfung zeigt den Unterschied an).
  const datei = path.join(__dirname, '..', 'handy-leistung', 'web', 'index.html');
  const lokal = fs.readFileSync(datei, 'utf8');
  let ziel = SEITE;
  if (/^https?:/.test(SEITE)) {
    let online = null, fehler = '';
    for (const bis = Date.now() + 8 * 60000; ; ) {
      try { online = await (await fetch(SEITE + (SEITE.includes('?') ? '&' : '?') + 'v=' + Date.now(), { cache: 'no-store' })).text(); fehler = ''; }
      catch (e) { fehler = String(e); }
      if (online === lokal || Date.now() > bis) break;
      console.log('Online-Seite noch nicht auf dem Stand des Repos – warte auf die Veröffentlichung …');
      await pause(20000);
    }
    if (fehler && online === null) pruefe(false, 'Online-Seite erreichbar', fehler);
    else pruefe(online === lokal, 'Online-Seite ist auf dem Stand des Repos', `${online.length} Zeichen online, ${lokal.length} im Repo`);
    if (online !== lokal) {
      ziel = 'file://' + datei;
      notizen.push('Getestet wurde die Seite aus dem Repo, weil die Online-Seite (noch) anders ist.');
    }
  }

  // Ohne Grafikchip braucht WebGL Chromiums Software-Grafik (SwiftShader) – neuere Versionen schalten sie nur so ein.
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
  // Pixel-7-Profil, aber Pixeldichte 1: Ohne Grafikchip rechnet Chromium die 3D-Szene in Software – in voller
  // Handy-Auflösung (2,6 Mio. Pixel) dauert ein Bild auf „Episch“ so lange, dass Chromium aufgibt.
  const kontext = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: 1, locale: 'de-DE' });
  const seite = await kontext.newPage();
  const jsFehler = [];
  seite.on('pageerror', e => jsFehler.push(String(e)));
  seite.on('console', m => { if (m.type() === 'error') jsFehler.push(m.text()); });
  await seite.goto(ziel, { waitUntil: 'networkidle' });
  await seite.waitForSelector('#messen');
  const cdp = await kontext.newCDPSession(seite);

  // 2) Bildschirm-Hz
  await seite.waitForFunction(() => /Hz/.test(document.getElementById('hz-wert').textContent), null, { timeout: 15000 }).catch(() => {});
  const hz = await seite.textContent('#hz-wert');
  pruefe(/\d+\s*Hz/.test(hz), 'Bildschirm-Hz werden gemessen', hz.trim());

  // 3) Langzeit
  const ende = Date.now() + MINUTEN * 60000;
  const drittel = MINUTEN * 60000 / 3;
  const start = Date.now();
  const zeilen = [];
  let gebremst = false;
  while (Date.now() < ende) {
    const runde = Date.now();
    const phase = Math.min(2, Math.floor((runde - start) / drittel));
    const soll = phase === 1;
    if (soll !== gebremst) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: soll ? BREMSE : 1 });
      gebremst = soll;
    }
    const m = await messe(seite);
    m.minute = +((runde - start) / 60000).toFixed(1);
    m.gebremst = gebremst;
    zeilen.push(m);
    console.log(`[${m.minute.toFixed(1)} min] ${gebremst ? 'GEBREMST' : 'normal  '} ${m.punkte} Punkte = ${m.prozent} % (${m.status}), ${m.dauer} ms`);
    await pause(Math.max(0, 15000 - (Date.now() - runde)));
  }
  if (gebremst) await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await seite.screenshot({ path: path.join(OUT, 'web-ende.png'), fullPage: false });

  // 3b) FPS-Test (3D-Szene wie Fortnite) einmal – ca. 40 s
  if (!(await seite.$('#fps-start'))) {
    pruefe(false, 'FPS-Test ist auf der Seite', 'kein Knopf #fps-start gefunden');
  } else {
    try {
      const f = await fpsTest(seite);
      const werte = (f.gespeichert && f.gespeichert.werte) || [];
      const zahlen = werte.every(w => Number.isFinite(w.fps) && w.fps > 0 && Number.isFinite(w.ruckler));
      pruefe(!f.meldung && f.zeilen.length === 4 && werte.length === 4 && zahlen, 'FPS-Test läuft durch und zeigt ein Ergebnis',
        f.meldung || `${f.zeilen.map(z => `${z[0]} ${z[1]} FPS`).join(' · ')} in ${(f.dauer / 1000).toFixed(0)} s`);
      if (werte.length) notizen.push('FPS-Test (Software-Grafik ohne Grafikchip, darum sehr niedrig): '
        + werte.map(w => `${w.stufe} ${w.fps} FPS / ${w.ruckler} % Ruckler`).join(', '));
      const karte = await seite.$('section[aria-labelledby="t-fps"]');
      if (karte) await karte.screenshot({ path: path.join(OUT, 'web-fps.png') });
    } catch (e) {
      pruefe(false, 'FPS-Test läuft durch und zeigt ein Ergebnis', String(e).split('\n')[0]);
    }
  }

  // 3c) Langzeit-Modus (5/10/20 min auf dem Handy) – hier mit ?testdauer=40 auf 40 Sekunden verkürzt
  if (!(await seite.$('#lang-start'))) {
    pruefe(false, 'Langzeit-Test ist auf der Seite', 'kein Knopf #lang-start gefunden');
  } else {
    try {
      await seite.goto(ziel + (ziel.includes('?') ? '&' : '?') + 'testdauer=40', { waitUntil: 'load' });
      const l = await langzeitTest(seite, 'niedrig', 0, path.join(OUT, 'web-gefecht.png'));
      const g = l.gespeichert || {};
      const punkte = (l.linie.match(/[ML]/g) || []).length;
      pruefe(!l.meldung && l.sichtbar && g.dauerSek === 40 && !g.abgebrochen && l.kacheln.length === 6 && punkte >= 4 && l.rat.length >= 2
        && l.urteil && l.empfehlung.length >= 2 && l.streifen === punkte,
        'Langzeit-Test läuft durch und zeigt Urteil, Kennzahlen, Verlauf und Empfehlung',
        l.meldung || `${g.dauerSek} s gemessen in ${(l.dauer / 1000).toFixed(0)} s · „${l.urteil}“ · ${l.kacheln.join(' | ')} · `
          + `${punkte} Punkte im Verlauf · ${l.empfehlung.join(' / ')}`);
      pruefe(!!l.live, 'Während des Langzeit-Tests: Live-Anzeige mit FPS, Vergleich zum Anfang und Restzeit', l.live || 'nichts angezeigt');
      const k = l.gefecht || {};
      pruefe(k.schuesse > 50 && k.treffer > 5 && k.waende >= 1 && k.raketen >= 1 && k.explosionen >= 1 && k.meisteTeile > 100,
        'Auf der Insel wird gekämpft: Schüsse, Treffer, Holzwände, Raketen und Explosionen',
        l.gefecht ? `${k.schuesse} Schüsse · ${k.treffer} Treffer · ${k.aus} ausgeschieden · ${k.waende} Wände · ${k.raketen} Raketen · `
          + `${k.explosionen} Explosionen · ${k.landungen} gelandet · bis zu ${k.meisteTeile} Effekt-Teile` : 'keine Gefechtsdaten');
      notizen.push(`Langzeit-Test (40 s, Niedrig, Software-Grafik): ${(l.rat[0] || '').slice(0, 140)}`);
      const karte = await seite.$('section[aria-labelledby="t-lang"]');
      if (karte) await karte.screenshot({ path: path.join(OUT, 'web-langzeit.png') });

      // Vorzeitig beenden: ab der Hälfte zeigt die Seite das bis dahin Gemessene
      const b = await langzeitTest(seite, 'niedrig', 30000);
      const gb = b.gespeichert || {};
      pruefe(b.sichtbar && gb.abgebrochen === true && gb.dauerSek >= 20 && gb.dauerSek < 40 && /beendet/.test(b.rat[0] || ''),
        'Langzeit-Test vorzeitig beendet: zeigt, was bis dahin gemessen wurde',
        b.meldung || `${gb.dauerSek} s · „${(b.rat[0] || '').slice(0, 80)}“`);
      pruefe(b.liste >= 2, 'Frühere Langzeit-Tests stehen in der Liste', `${b.liste} Einträge`);

      // Auswertung mit ausgedachten Zahlen: 10 min, ab Minute 6 von 60 auf 45 FPS; und 10 min gleichmäßig am Limit
      const a = await seite.evaluate(() => {
        const lauf = sek => {
          const zeiten = new Uint32Array(1001);
          for (const f of sek) zeiten[Math.round(1000 / f)] += f;
          return Object.assign({ stufe: 'hoch', hz: 60, akku: null }, window.novaLangzeit.auswerten({ sek, zeiten, n: sek.reduce((x, y) => x + y, 0), grob: 0 }));
        };
        const heiss = lauf(Array.from({ length: 600 }, (_, i) => i < 360 ? 60 : 45));
        const kalt = lauf(Array.from({ length: 600 }, (_, i) => 60 - (i % 13 === 0 ? 1 : 0)));
        const nl = window.novaLangzeit;
        return { heiss, heissRat: nl.rat(heiss), kalt, kaltRat: nl.rat(kalt),
          heissUrteil: nl.urteil ? nl.urteil(heiss).titel : '', kaltUrteil: nl.urteil ? nl.urteil(kalt).titel : '',
          heissEmpf: nl.empfehlung ? nl.empfehlung(heiss) : {}, kaltEmpf: nl.empfehlung ? nl.empfehlung(kalt) : {} };
      });
      pruefe(a.heiss.abSek === 360 && Math.round(a.heiss.abfall * 100) === 25 && /Ab Minute 6 sinken die FPS/.test(a.heissRat[0]),
        'Langzeit-Auswertung erkennt Bremsen wegen Hitze („Ab Minute 6 … −25 %“)', a.heissRat[0]);
      pruefe(a.kalt.abSek === null && a.kalt.abfall < 0.1 && /kein Bremsen/.test(a.kaltRat[0]),
        'Langzeit-Auswertung: kein Fehlalarm, wenn die FPS gleich bleiben', a.kaltRat[0]);
      pruefe(a.heissUrteil === 'Bremst deutlich' && a.heissEmpf.stufe === 'mittel' && a.heissEmpf.limit === 45
        && a.kaltUrteil === 'Bleibt stabil' && a.kaltEmpf.stufe === 'hoch' && a.kaltEmpf.limit === 60,
        'Langzeit-Urteil und Fortnite-Empfehlung passen (heiß: Mittel + Limit 45 · kühl: Hoch + Limit 60)',
        `heiß: ${a.heissUrteil}, ${a.heissEmpf.stufe}/${a.heissEmpf.limit} · kühl: ${a.kaltUrteil}, ${a.kaltEmpf.stufe}/${a.kaltEmpf.limit}`);
    } catch (e) {
      pruefe(false, 'Langzeit-Test läuft durch und zeigt Verlauf und Auswertung', String(e).split('\n')[0]);
    }
  }

  // 4) Auswertung
  const normal = zeilen.filter((z, i) => !z.gebremst && i > 0);          // erste = Bezugswert
  const langsam = zeilen.filter(z => z.gebremst);
  const pn = normal.map(z => z.punkte);
  if (pn.length) {
    const mw = pn.reduce((a, b) => a + b, 0) / pn.length;
    const sd = Math.sqrt(pn.reduce((a, b) => a + (b - mw) ** 2, 0) / pn.length);
    notizen.push(`Ohne Bremse: ${pn.length} Messungen, Punkte Median ${median(pn)}, min ${Math.min(...pn)}, max ${Math.max(...pn)}, Schwankung ±${(sd / mw * 100).toFixed(1)} %`);
    const fehlalarm = normal.filter(z => z.prozent < 90).length;
    pruefe(fehlalarm <= Math.max(1, Math.floor(normal.length * 0.1)), 'Kaum Fehlalarme, wenn nichts bremst',
      `${fehlalarm} von ${normal.length} Messungen unter 90 % (niedrigste: ${Math.min(...normal.map(z => z.prozent))} %)`);
  }
  if (langsam.length) {
    const pl = langsam.map(z => z.prozent);
    const erkannt = langsam.filter(z => z.prozent < 78).length;
    pruefe(erkannt >= Math.ceil(langsam.length * 0.9), 'Gebremstes Handy wird erkannt („Bremst deutlich/stark“)',
      `${erkannt} von ${langsam.length} erkannt, Median ${median(pl)} % bei ${BREMSE}× Bremse`);
    const n = zeilen.filter(z => !z.gebremst);
    const nachher = n.filter(z => z.minute > (2 * drittel) / 60000);
    if (nachher.length) {
      pruefe(median(nachher.map(z => z.prozent)) >= 90, 'Nach der Bremse wieder „Volle Leistung“',
        `Median ${median(nachher.map(z => z.prozent))} %`);
    }
  }
  const dauern = zeilen.map(z => z.dauer);
  pruefe(Math.max(...dauern) < 8000, 'Eine Messung dauert nur ein paar Sekunden',
    `${(median(dauern) / 1000).toFixed(1)} s (max ${(Math.max(...dauern) / 1000).toFixed(1)} s)`);
  pruefe(zeilen[zeilen.length - 1].verlaufLaenge <= 12, 'Verlauf bleibt bei höchstens 12 Einträgen', `${zeilen[zeilen.length - 1].verlaufLaenge}`);

  // 5) Neu laden: letzte Messung wird wieder angezeigt
  await seite.reload({ waitUntil: 'networkidle' });
  const rat = await seite.textContent('#rat');
  pruefe(/Letzte Messung/.test(rat), 'Nach dem Neuladen steht die letzte Messung da', rat.slice(0, 80));
  if (await seite.$('#fps-tabelle')) {
    const n = await fpsZeilen(seite);
    pruefe(n === 4, 'Nach dem Neuladen steht das FPS-Ergebnis da', `${n} Zeilen`);
  }
  if (await seite.$('#lang-zahlen')) {
    const k = await seite.$$eval('#lang-zahlen .kennzahl', z => z.length);
    pruefe(k === 6, 'Nach dem Neuladen steht das Langzeit-Ergebnis da', `${k} Kennzahlen`);
  }
  pruefe(jsFehler.length === 0, 'Keine JavaScript-Fehler', jsFehler.slice(0, 3).join(' | '));
  await browser.close();

  // 6) Bericht
  const ok = pruefungen.filter(p => p.ok).length;
  let t = `## Nova Leistung Web – Langzeit-Test (Chromium, Pixel-7-Profil)\n\n**${ok} von ${pruefungen.length} Prüfungen bestanden** · Langzeit: ${MINUTEN} min\n\n`;
  t += pruefungen.map(p => `- ${p.ok ? '✅' : '❌'} ${p.name}${p.detail ? ' – ' + p.detail : ''}`).join('\n') + '\n';
  if (notizen.length) t += '\n**Notizen**\n\n' + notizen.map(n => '- ' + n).join('\n') + '\n';
  t += '\n**Verlauf**\n\n| Minute | Bremse | Punkte | Ergebnis | Dauer |\n|---|---|---|---|---|\n';
  t += zeilen.map(z => `| ${z.minute} | ${z.gebremst ? BREMSE + '×' : '–'} | ${z.punkte} | ${z.prozent} % ${z.status} | ${(z.dauer / 1000).toFixed(1)} s |`).join('\n') + '\n';
  fs.writeFileSync(path.join(OUT, 'bericht.md'), t);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, t + '\n');
  console.log('\n===== BERICHT =====\n' + t + '===== ENDE =====');
  process.exit(ok === pruefungen.length ? 0 : 1);
})().catch(e => { console.error('ABBRUCH:', e); process.exit(2); });
