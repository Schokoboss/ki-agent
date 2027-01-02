// Nova Drive – Spielablauf, Kamera, Menüs, Garage, Karte, Speichern, Herausforderungen.
import * as THREE from '../lib/three.module.min.js';
import { World, FESTIVAL, HALF } from './terrain.js';
import { Scenery } from './world.js';
import { makeTextures, makeDetailTextures, loadPhotoTextures, loadTreeImpostors } from './textures.js';
import { buildCar, styleDims, loadCarModels, setTailGlow, setCarDetail, disposeCar, applyLivery, LIVERIES, applyMods, RIMS, TINTS, WINGS } from './carmodel.js';
import { loadWorldModels, modelUrl, clone as cloneModel } from './models.js';
import { Vehicle, carContact } from './physics.js';
import { Traffic } from './ai.js';
import { Events, Skills, TYPE_NAMES, pushPair } from './events.js';
import { HUD, makeMapImage } from './hud.js';
import { Audio, isTurbo } from './audio.js';
import { TimeMachine, introCam, INTRO, Replay, REPLAY_FRAMES } from './cine.js';
import { Input, isWheelId } from './input.js';
import { Particles, Smoke, Skids, Rain } from './effects.js';
import { CARS, UPGRADES, carStats, rating, carClass, CLASS_COLORS, EVENTS, RADIO, TIPS, CHAMPS, CLASS_ORDER, carLevel, upgradeCost } from './data.js';
import { clamp, lerp, damp, fmtNum, fmtTime, wrapAngle, breathe, view, updateView, logicalPoint, localPoint, mulberry32 } from './util.js';
import { EVENT_COLORS } from './world.js';
import { Economy, PRIZES, daysToMonday } from './economy.js';
import { RoadGraph, NavRibbon, RaceLine, say, fmtDist, TURN_ICON, turnText } from './nav.js';
import { Net } from './net.js';
import { Flight } from './flight.js';
import { Fangen } from './fangen.js';
import { Winter } from './winter.js';
import { Silvester } from './silvester.js';
import { SEASONS, SEASON_NAMES, seasonOfDate, seasonMap, Flocken } from './jahreszeit.js';
import { Achievements } from './achievements.js';
import { GTAOPass } from '../lib/postprocessing/GTAOPass.js';
import { EffectComposer } from '../lib/postprocessing/EffectComposer.js';
import { RenderPass } from '../lib/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../lib/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../lib/postprocessing/OutputPass.js';
import { ShaderPass } from '../lib/postprocessing/ShaderPass.js';

const SAVE_KEY = 'novadrive-save-v1', SET_KEY = 'novadrive-settings-v1';
const $ = id => document.getElementById(id);
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* voll/privat */ } },
};
const P = {};
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion();

class Game {
  constructor() {
    this.save = Object.assign({ credits: 25000, fans: 0, owned: {}, current: null, best: {}, stars: {}, posters: [], races: 0, wins: 0 }, store.get(SAVE_KEY) || {});
    this.settings = Object.assign({ quality: 'auto', control: 'buttons', autoGas: false, sfx: 0.8, music: 0.45, station: 0, cam: 0, name: '', difficulty: 1, time: 'dyn',
      sens: 1, tiltInvert: false, ctl: 1, haptic: true, weather: 'dyn', voice: true, device: 'auto', keyHelp: true, hd: 'auto', mpAI: false, wheel: null, wheelGain: 2, line: 'voll', season: 'auto' }, store.get(SET_KEY) || {});
    // ?pc in der Adresse (z. B. vom Starter am Laptop) schaltet den PC-Modus fest ein
    const q = new URLSearchParams(location.search);
    if (q.has('pc')) this.settings.device = 'pc';
    if (q.has('handy')) this.settings.device = 'phone';
    // Admin-Modus (Flugzeug fliegen): ?admin in der Adresse schaltet ihn dauerhaft ein, ?admin=0 aus
    if (q.has('admin')) { this.settings.admin = q.get('admin') !== '0'; store.set(SET_KEY, this.settings); }
    const mobile = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && innerWidth < 1100);
    this.mobile = mobile;
    // Handy hochkant mit Drehsperre: Spiel selbst quer legen (nicht im PC-Modus)
    this.allowTurn = mobile && this.settings.device !== 'pc';
    updateView(this.allowTurn);
    this.orbit = { yaw: 0, pitch: 0, zoom: 1, drag: false, t: 0 };
    this.tm = new TimeMachine(); this.replay = null; this.rewinding = false;
    // „Auto“ = Hyper (GPU-lastig); die dynamische Auflösung fängt schwächere Geräte ab, bei Dauer-Ruckeln kommt ein Tipp
    // „Auto“: Stufe nach Gerät/Grafikchip; läuft es dauerhaft zu langsam, merkt sich das Spiel eine niedrigere (autoLevel)
    this.autoQ = this.settings.quality === 'auto';
    this.quality = this.autoQ ? (Number.isFinite(this.settings.autoLevel) ? this.settings.autoLevel : guessQuality(mobile)) : +this.settings.quality;
    this.fx = 0; // Effekt-Stufe der Laufzeit-Regelung (0 = alles an)
    this.state = 'loading';
    this.screen = null;
    this.camMode = this.settings.cam || 0;
    this.shake = 0; this.time = 0;
    this.waypoint = null;
    this.challenge = parseChallenge();
    this.mpCode = (location.hash.match(/#mp=([A-Za-z0-9]{5})/) || [])[1] || null; // Einladungslink zum Mehrspieler-Raum
    this.nearMap = new Map();
    this.smashChain = 0;
  }

  // ---------------------------------------------------------------- Start
  async boot() {
    const bar = $('load-bar'), msg = $('load-msg'), pct = $('load-pct'), tipEl = $('load-tip');
    const tips = [...TIPS].sort(() => Math.random() - 0.5);
    let tipI = 0, tipT = -1e9, shown = 0;
    // Gesamt-Fortschritt aus Abschnitten: sec(von, bis) liefert eine Funktion für 0…1 innerhalb des Abschnitts
    const prog = (p, m) => {
      shown = Math.max(shown, p);
      bar.style.width = (shown * 100).toFixed(1) + '%';
      pct.textContent = Math.floor(shown * 100) + ' %';
      if (m) msg.textContent = m + ' …';
      const now = performance.now();
      if (now - tipT > 5200) { tipT = now; tipEl.textContent = '💡 ' + tips[tipI++ % tips.length]; }
    };
    const sec = (a, b) => (f, m) => prog(a + (b - a) * clamp(f, 0, 1), m);
    prog(0.005, 'Motor vorwärmen');
    await frame();
    const R = this.renderer = new THREE.WebGLRenderer({ canvas: $('c'), antialias: this.quality === 2, powerPreference: 'high-performance' });
    // Hyper rendert am PC mindestens 1,5-fach (Supersampling); die dynamische Auflösung regelt bei Bedarf herunter
    const dpr = window.devicePixelRatio || 1;
    this.maxPR = this.mobile ? Math.min(dpr, [0.85, 1, 1.25, 1.5, 1.75][this.quality])
      : this.quality >= 4 ? Math.min(3, Math.max(1.5, dpr))
      : Math.min(window.devicePixelRatio || 1, this.quality >= 3 ? 3 : this.quality >= 2 ? 2 : this.quality >= 1 ? 1.5 : 1);
    this.pr = this.maxPR;
    R.setPixelRatio(this.pr);
    R.setSize(view.w, view.h);
    R.toneMapping = THREE.ACESFilmicToneMapping;
    R.toneMappingExposure = 1.05;
    R.outputColorSpace = THREE.SRGBColorSpace;
    R.shadowMap.enabled = this.quality >= 1;
    R.shadowMap.type = this.quality >= 3 && !this.mobile ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, view.w / view.h, 0.3, 3000);
    const aniso = Math.min(16, R.capabilities.getMaxAnisotropy());
    this.T = makeTextures(aniso, this.quality >= 2);
    // Welt
    this.world = new World(this.quality);
    this.world.events = EVENTS;
    await this.world.generate(sec(0.02, 0.62)); // meldet 0…0.6
    await makeDetailTextures(this.T, aniso, this.quality >= 3, sec(0.38, 0.43));
    // HD-Paket (2K-Texturen mit Rauheit): automatisch auf Hyper und am PC ab Ultra – nicht in der Einzeldatei
    const s = this.settings;
    // Einzeldatei: HD nur, wenn das HD-Paket eingebettet ist (NovaDrive-HD.html) – dann schon ab „Hoch“ automatisch
    const emb = globalThis.__NOVA_MODELS, embHD = !!(emb && emb['models/tex-hd/grass_d.webp']);
    this.hd = (!emb || embHD) && (s.hd === 'on' || (s.hd === 'auto' && (embHD ? this.quality >= 2 : this.quality >= 4 || (this.quality >= 3 && this.pc))));
    await loadPhotoTextures(this.T, aniso, modelUrl, sec(0.43, 0.45), this.hd);
    // offline spielbar: Dateien werden beim ersten Laden zwischengespeichert (nur über http/https)
    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol) && !globalThis.__NOVA_MODELS) navigator.serviceWorker.register('sw.js').catch(() => {});
    prog(0.45, 'Modelle aus der Werkstatt laden');
    await loadWorldModels(sec(0.45, 0.5));
    await loadTreeImpostors(this.T, aniso, modelUrl);
    setCarDetail(this.quality);
    this.scenery = new Scenery(this.scene, this.world, this.T, this.quality);
    this.scenery.mobile = this.mobile;
    await this.scenery.buildAsync(sec(0.5, 0.78));
    this.makeEnv();
    if (this.quality >= 3) this.setupComposer();
    prog(0.78, 'Karte zeichnen');
    this.mapImg = await makeMapImage(this.world, this.quality >= 3 ? 1536 : this.quality >= 1 ? 1024 : 768, sec(0.78, 0.84));
    this.hud = new HUD(this);
    this.mapBase = this.mapImg;
    this.applySeason();
    this.audio = new Audio();
    this.input = new Input();
    this.input.bindTouch(document);
    this.applyControlMode();
    $('fps').hidden = !this.settings.showFps;
    // Effekte
    this.smoke = new Smoke(this.scene, this.T.puff, this.quality >= 1 ? 260 : 140);
    this.sparks = new Particles(this.scene, this.T.glow, 220, true);
    this.skids = new Skids(this.scene, this.quality >= 1 ? 1800 : 900);
    this.rainFx = new Rain(this.scene, this.quality >= 2 ? 1800 : this.quality >= 1 ? 1200 : 600);
    this.snowFx = new Flocken(this.scene, this.quality >= 2 ? 1500 : this.quality >= 1 ? 900 : 450);
    this.leafFx = new Flocken(this.scene, this.quality >= 2 ? 70 : 35, true);
    this.weather = { rain: this.settings.weather === 'rain' ? 1 : 0, target: 0, t: 200, thunder: 15 };
    prog(0.84, 'Autos aus der Werkstatt holen');
    await loadCarModels(CARS.map(c => c.id), sec(0.84, 0.9));
    // Spieler
    if (!this.save.current || !this.save.owned[this.save.current]) this.save.current = null;
    const spec = this.carSpec() || CARS[0];
    this.car = new Vehicle(this.world, carStats(spec, {}), styleDims(spec.style));
    this.car.sens = this.settings.sens;
    this.setPlayerCar(spec.id);
    prog(0.91, 'Verkehr und Gegner bereitstellen');
    await breathe(0);
    this.traffic = new Traffic(this.scene, this.world, this.quality >= 2 ? 16 : this.quality >= 1 ? 12 : 7);
    this.skills = new Skills(this);
    this.events = new Events(this);
    this.events.init();
    this.winter = new Winter(this); // Weihnachtsbaum, Schneemänner
    this.silvester = new Silvester(this); // 31.12./1.1.: großes Feuerwerk
    this.net = new Net(this);
    this.ach = new Achievements(this);
    this.flight = new Flight(this); // Admin: frei fliegen
    this.fangen = new Fangen(this); // Verfolgungsjagd und Fangen im Mehrspieler
    this.eco = new Economy(this);
    this.graph = new RoadGraph(this.world);
    this.ribbon = new NavRibbon(this.scene, this.world);
    this.raceLine = new RaceLine(this.scene, this.world);
    this.spawnAtFestival();
    this.scenery.setTime(this.settings.time === 'dyn' ? (this.silvester.on ? 21.2 : 17.2) : TIME_FIXED[this.settings.time] ?? 17.2);
    this.updateEnv(true);
    this.bindUI();
    this.bindNet();
    this.bindMouseCam();
    this.bindTurnedScroll();
    this.hud.money();
    this.updatePosters();
    // Shader vorbereiten und die Welt einmal von mehreren Orten aus rendern → kein Ruckeln beim Losfahren
    prog(0.93, 'Shader vorbereiten');
    await breathe(0);
    // Kunstflieger (Showcase/Admin-Flug) unsichtbar klein mit vorbereiten – sonst hängt das erste Bild, in dem er auftaucht
    const planePre = cloneModel('plane');
    if (planePre) { planePre.scale.setScalar(0.01); planePre.frustumCulled = false; planePre.traverse(o => { o.frustumCulled = false; }); this.scene.add(planePre); }
    try { if (R.compileAsync) await R.compileAsync(this.scene, this.camera); else R.compile(this.scene, this.camera); } catch { /* egal */ }
    const spots = [[FESTIVAL.x, FESTIVAL.z - 60], [-620, 40], [600, -100], [0, -700], [700, 400]];
    for (let i = 0; i < spots.length; i++) {
      prog(0.95 + 0.05 * i / spots.length, 'Welt vorab rendern');
      const [x, z] = spots[i], y = this.world.heightAt(x, z) + 8;
      this.camera.position.set(x, y, z); this.camera.lookAt(x + 40, y - 6, z + 40);
      if (planePre) planePre.position.set(x + 20, y - 3, z + 20); // im Bild (winzig) → auch Schatten-Varianten fertig
      this.scenery.update(0.016, i, this.camera.position, 0, this.camera.position);
      this.draw();
      await frame();
    }
    if (planePre) this.scene.remove(planePre);
    this.spawnAtFestival();
    prog(1, 'Bereit');
    this.last = performance.now();
    $('loading').classList.add('done');
    setTimeout(() => $('loading').remove(), 700);
    this.showScreen('title');
    if (this.mpCode) { this.backTo = 'title'; this.showScreen('mp'); $('mp-code').value = this.mpCode; this.mpJoin(); }
    requestAnimationFrame(t => this.loop(t));
    addEventListener('resize', () => this.resize());
    addEventListener('orientationchange', () => setTimeout(() => this.resize(), 250));
    // „Als App installieren“ (Chrome/Android): eigene App mit Symbol, startet immer quer und im Vollbild
    addEventListener('beforeinstallprompt', e => { e.preventDefault(); this.installEvt = e; this.updateInstallBtn(); });
    // USB-Lenkrad angesteckt: Hinweis zum Einrichten (Pedale zuordnen)
    addEventListener('gamepadconnected', e => {
      const id = e.gamepad.id;
      if (this.settings.wheel && this.settings.wheel.id === id) this.hud.toast('🏎 Lenkrad bereit', 'info');
      else if (isWheelId(id)) this.hud.toast('🏎 Lenkrad erkannt – Einstellungen → USB-Lenkrad → Einrichten (Pedale zuordnen)', 'info');
    });
    addEventListener('appinstalled', () => { this.installEvt = null; $('t-install').hidden = true; this.hud.toast('Nova Drive ist installiert – Symbol auf dem Startbildschirm', 'info'); });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { this.audio.suspend(); if (this.state === 'free' || this.state === 'race') this.pause(); }
      else this.audio.resume();
    });
    this.resize();
  }

  // Spiegel-Umgebung (Lack, Glas, nasse Straße) aus dem aktuellen Himmel – wird laufend nachgeführt
  // Gemalte Rundum-Ansicht (Himmel, Wolken, dunkle Baum-/Hügelkante am Horizont, Boden): die scharfe Horizontlinie
  // und die Wolken sind es, die Lack und Scheiben „glänzen“ lassen – ein glatter Farbverlauf wirkt im Spiegel matt.
  makeEnv() {
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    const s = this.envScene = new THREE.Scene();
    const cv = this.envCanvas = document.createElement('canvas'); cv.width = 512; cv.height = 256;
    const tex = this.envTex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    this.envSky = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide }));
    s.add(this.envSky);
    // Baumkante und Wolken fest (aus Summen von Sinuswellen bzw. festem Zufall)
    const rnd = mulberry32(99);
    this.envRidge = Array.from({ length: 512 }, (_, i) => { const a = i / 512 * Math.PI * 2;
      return 4 + 3.2 * Math.sin(a * 3 + 1) + 1.8 * Math.sin(a * 7 + 2) + 1.1 * Math.sin(a * 19) + 0.9 * Math.abs(Math.sin(a * 53)) + 0.6 * Math.abs(Math.sin(a * 131)); });
    this.envClouds = Array.from({ length: 16 }, () => ({ x: rnd(), el: 6 + rnd() * 34, w: 0.05 + rnd() * 0.09, h: 3 + rnd() * 5 }));
    this.envSun = new THREE.Mesh(new THREE.SphereGeometry(1.1, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffffff }));
    s.add(this.envSun);
    this.updateEnv(true);
  }
  updateEnv(force) {
    const S = this.scenery, u = S.skyU;
    const key = [S.time.toFixed(1), (S.rain || 0).toFixed(2), S.season].join('|');
    if (!force && key === this.envKey) return;
    this.envKey = key;
    const top = u.zenith.value.clone(), hor = u.horizon.value.clone();
    const day = 1 - S.night * 0.85, wet = S.rain || 0;
    const bot = (S.season === 'winter' ? new THREE.Color(0.5, 0.55, 0.63) : S.season === 'autumn' ? new THREE.Color(0.15, 0.11, 0.05) : new THREE.Color(0.11, 0.13, 0.08)).multiplyScalar(day * (1 - wet * 0.3));
    const ridge = new THREE.Color(0.035, 0.055, 0.03).multiplyScalar(day).lerp(hor.clone().multiplyScalar(0.35), 0.35 + wet * 0.3);
    // Himmel kann heller als 1 sein: auf 0..1 malen, die Helligkeit trägt die Materialfarbe
    const k = Math.max(1, top.r, top.g, top.b, hor.r, hor.g, hor.b);
    const st = c => c.clone().multiplyScalar(1 / k).getStyle();
    const cv = this.envCanvas, g = cv.getContext('2d'), W = cv.width, H = cv.height, hy = H / 2;
    const elY = el => hy - el / 90 * hy; // Höhenwinkel (Grad) → Zeile
    let gr = g.createLinearGradient(0, 0, 0, hy);
    gr.addColorStop(0, st(top)); gr.addColorStop(0.55, st(top.clone().lerp(hor, 0.45))); gr.addColorStop(1, st(hor));
    g.fillStyle = gr; g.fillRect(0, 0, W, hy + 1);
    // Wolken: weich, oben hell, von unten von der Sonnenfarbe angestrahlt
    const cl = hor.clone().lerp(new THREE.Color(1, 1, 1), 0.6).multiplyScalar(1 - S.night * 0.8).lerp(new THREE.Color(0.5, 0.52, 0.55), wet * 0.5);
    g.globalAlpha = 0.55 * (1 - S.night * 0.5);
    for (const c of this.envClouds) for (const dx of [0, -W]) {
      const cx = c.x * W + dx, cy = elY(c.el), rw = c.w * W, rh = c.h / 90 * hy;
      const rg = g.createRadialGradient(cx, cy, 0, cx, cy, rw);
      rg.addColorStop(0, st(cl)); rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.save(); g.translate(cx, cy); g.scale(1, rh / rw); g.translate(-cx, -cy); g.fillStyle = rg; g.fillRect(cx - rw, cy - rw, rw * 2, rw * 2); g.restore();
    }
    g.globalAlpha = 1;
    // Boden unter dem Horizont
    gr = g.createLinearGradient(0, hy, 0, H);
    gr.addColorStop(0, st(bot.clone().lerp(hor, 0.25))); gr.addColorStop(0.15, st(bot)); gr.addColorStop(1, st(bot.clone().multiplyScalar(0.6)));
    g.fillStyle = gr; g.fillRect(0, hy, W, H - hy);
    // Baum- und Hügelkante (dunkel, leicht dunstig)
    g.fillStyle = st(ridge); g.beginPath(); g.moveTo(0, hy + 2);
    for (let i = 0; i <= W; i++) g.lineTo(i, elY(this.envRidge[i % W]));
    g.lineTo(W, hy + 2); g.closePath(); g.fill();
    this.envTex.needsUpdate = true;
    this.envSky.material.color.setScalar(k);
    const up = S.sunDir.y > -0.05;
    this.envSun.visible = up;
    this.envSun.position.copy(S.sunDir).multiplyScalar(8);
    this.envSun.material.color.copy(u.sunCol.value).multiplyScalar(6);
    const rt = this.pmrem.fromScene(this.envScene, 0.02);
    this.scene.environment = rt.texture;
    if (this.envRT) this.envRT.dispose();
    this.envRT = rt;
  }

  // Ultra: Bloom-Leuchten, 4× Kantenglättung, Farbstimmung mit Vignette
  setupComposer() {
    const R = this.renderer;
    const hdr = R.extensions.has('EXT_color_buffer_half_float') || R.extensions.has('EXT_color_buffer_float');
    const rt = new THREE.WebGLRenderTarget(view.w * this.pr, view.h * this.pr, { type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, samples: this.mobile ? 2 : 4 });
    const c = this.composer = new EffectComposer(R, rt);
    c.addPass(new RenderPass(this.scene, this.camera));
    // Schutzfilter: ungültige Pixel (NaN/Unendlich) durch Schwarz ersetzen und extreme Helligkeit begrenzen,
    // sonst verteilen Leuchten/Verdeckung einen einzigen kaputten Pixel über das ganze Bild
    c.addPass(new ShaderPass({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
        void main(){ vec4 c = texture2D(tDiffuse, vUv);
          bool bad = !(c.r == c.r) || !(c.g == c.g) || !(c.b == c.b) || max(max(abs(c.r), abs(c.g)), abs(c.b)) > 60000.0;
          gl_FragColor = bad ? vec4(0.0, 0.0, 0.0, 1.0) : vec4(clamp(c.rgb, 0.0, 48.0), 1.0); }`,
    }));
    // Hyper: Umgebungsverdeckung (GTAO) – Kontaktschatten unter Autos, in Ecken, zwischen Bäumen und Häusern
    if (this.quality >= 4) {
      const ao = this.ao = new GTAOPass(this.scene, this.camera, view.w, view.h);
      ao.updateGtaoMaterial({ radius: 1.6, distanceExponent: 1.2, thickness: 1.5, scale: 1.1, samples: 12, distanceFallOff: 1, screenSpaceRadius: false });
      ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, rings: 2, samples: 12 });
      ao.blendIntensity = 0.85;
      // halbe Auflösung reicht für weiche Verdeckung (ein Viertel der Pixel)
      const aoSize = ao.setSize.bind(ao);
      ao.setSize = (w, h) => aoSize(Math.max(1, Math.ceil(w / 2)), Math.max(1, Math.ceil(h / 2)));
      // nur feste Flächen mit Normalen zählen: Sprites (Wolken, Symbole), Durchsichtiges und Flächen ohne Normalen
      // (Bremsspuren, Partikel) würden sonst ungültige Werte liefern, die die Rauschfilterung übers Bild schmiert
      ao.overrideVisibility = function () {
        const cache = this._visibilityCache;
        this.scene.traverse(o => {
          cache.set(o, o.visible);
          if (o.isPoints || o.isLine || o.isSprite || o.userData.noAO) { o.visible = false; return; }
          if (o.isMesh) {
            const m = Array.isArray(o.material) ? o.material[0] : o.material;
            if (!o.geometry.attributes.normal || (m && (m.transparent || m.isShaderMaterial || m.isMeshBasicMaterial))) o.visible = false;
          }
        });
      };
      c.addPass(ao);
    }
    this.bloom = new UnrealBloomPass(new THREE.Vector2(view.w, view.h), 0.42, 0.55, 1.0);
    c.addPass(this.bloom);
    c.addPass(new OutputPass());
    this.grade = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, vig: { value: 0.24 }, sat: { value: 1.1 }, sunPos: { value: new THREE.Vector2(0.5, 0.5) },
        sunVis: { value: 0 }, sunCol: { value: new THREE.Color(1, 0.9, 0.7) }, speed: { value: 0 }, rain: { value: 0 }, time: { value: 0 }, aspect: { value: 1.78 } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform sampler2D tDiffuse; uniform float vig, sat, sunVis, speed, rain, time, aspect; uniform vec2 sunPos; uniform vec3 sunCol; varying vec2 vUv;
        float h21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
        // Regentropfen auf der Kameralinse: zwei Lagen, Tropfen erscheinen, brechen das Bild und rinnen teils herab
        vec2 drops(vec2 uv) {
          vec2 off = vec2(0.0);
          for (int L = 0; L < 2; L++) {
            float sc = L == 0 ? 7.0 : 12.0;
            vec2 g = uv * vec2(sc * aspect, sc), id = floor(g), f = fract(g) - 0.5;
            float h = h21(id + float(L) * 17.0);
            float life = fract(time * (0.12 + h * 0.18) + h);
            vec2 ctr = vec2(h - 0.5, fract(h * 7.31) - 0.5) * 0.5;
            ctr.y -= step(0.72, h) * life * life * 0.45;
            vec2 d = f - ctr;
            float r = 0.1 + 0.13 * fract(h * 13.7);
            float m = smoothstep(r, r * 0.55, length(d)) * (1.0 - life * life) * step(0.3, h);
            off += d * m;
          }
          return off;
        }
        void main(){
          vec2 dOff = rain > 0.01 ? drops(vUv) * rain : vec2(0.0);
          vec4 c = texture2D(tDiffuse, vUv - dOff * 0.07);
          c.rgb += length(dOff) * 0.35 * rain;
          if (speed > 0.01) {
            vec2 dir = vUv - 0.5; float k = speed * 0.03 * smoothstep(0.12, 0.62, length(dir));
            vec3 acc = c.rgb;
            for (int i = 1; i <= 5; i++) acc += texture2D(tDiffuse, vUv - dir * k * float(i)).rgb;
            c.rgb = acc / 6.0;
          }
          if (sunVis > 0.01) {
            vec2 delta = (vUv - sunPos) * (0.9 / 16.0);
            vec2 p = vUv; float illum = 0.0, decay = 1.0;
            for (int i = 0; i < 16; i++) { p -= delta; vec3 s = texture2D(tDiffuse, p).rgb; illum += max(dot(s, vec3(0.3333)) - 0.76, 0.0) * decay; decay *= 0.92; }
            c.rgb += sunCol * illum * 0.18 * sunVis;
            // Linsenreflexe: Geisterbilder gespiegelt durch die Bildmitte + Halo um die Sonne
            vec2 toC = vec2(0.5) - sunPos; vec3 fl = vec3(0.0);
            for (int i = 0; i < 4; i++) {
              float k = 0.55 + float(i) * 0.42;
              vec2 gp = sunPos + toC * k * 1.6;
              float dd = length((vUv - gp) * vec2(aspect, 1.0)), rr = 0.025 + 0.022 * float(i);
              vec3 tint = i == 1 ? vec3(0.55, 0.8, 1.0) : i == 3 ? vec3(0.8, 0.6, 1.0) : vec3(1.0, 0.85, 0.6);
              fl += tint * smoothstep(rr, rr * 0.35, dd) * 0.05;
            }
            float hd = length((vUv - sunPos) * vec2(aspect, 1.0));
            fl += vec3(1.0, 0.9, 0.75) * smoothstep(0.018, 0.0, abs(hd - 0.24)) * 0.04;
            c.rgb += fl * sunCol * sunVis;
          }
          float l = dot(c.rgb, vec3(0.299, 0.587, 0.114));
          c.rgb = mix(vec3(l), c.rgb, sat); vec2 d = (vUv - 0.5) * vec2(1.25, 1.0);
          c.rgb *= 1.0 - vig * smoothstep(0.32, 0.85, length(d)); gl_FragColor = c; }`,
    });
    c.addPass(this.grade);
    c.setPixelRatio(this.pr);
    c.setSize(view.w, view.h);
  }
  draw() {
    if (this.composer) {
      // Sonnenstrahlen: Sonne auf dem Bildschirm? Tempo-Unschärfe ab 130 km/h
      const G = this.grade.uniforms, S = this.scenery, cam = this.camera;
      const sp = _v.copy(S.sunDir).multiplyScalar(1500).add(cam.position).project(cam);
      const fwd = _v2.set(0, 0, -1).applyQuaternion(cam.quaternion);
      let vis = fwd.dot(S.sunDir) > 0 && S.sunDir.y > -0.02 ? 1 : 0;
      vis *= smooth(-1.3, -0.9, sp.x) * smooth(1.3, 0.9, sp.x) * smooth(-1.3, -0.9, sp.y) * smooth(1.3, 0.9, sp.y);
      vis *= (1 - S.night) * (1 - (S.rain || 0)) * smooth(-0.02, 0.06, S.sunDir.y);
      G.sunPos.value.set(sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5);
      G.sunVis.value = vis;
      G.sunCol.value.copy(S.skyU.sunCol.value);
      const drive = this.state === 'free' || this.state === 'race';
      G.speed.value = drive ? clamp((this.car.speedKmh - 130) / 170, 0, 1) * (this.car.nitroOn ? 1.4 : 1) : 0;
      // Tropfen nur in Außenkameras beim Fahren (nicht in Menüs/Motorhaube) – Fahrtwind lässt sie seltener haften
      const wet = this.weather ? clamp((this.weather.rain - 0.35) / 0.6, 0, 1) : 0;
      G.rain.value = drive && this.season !== 'winter' && this.camMode !== 2 && !this.replay ? wet * (1 - clamp(this.car.speedKmh / 260, 0, 0.6)) : 0;
      G.time.value = this.time; G.aspect.value = view.w / view.h;
      this.updateReflections();
      this.composer.render();
    } else this.renderer.render(this.scene, this.camera);
  }

  // Hyper: echte Spiegelungen der Umgebung im eigenen Auto (Würfelkamera am Auto, alle 2 Bilder neu).
  // Die Unschärfe-Karte (PMREM) wird hier selbst berechnet – nicht nebenbei mitten im Rendern.
  setupReflections() {
    if (this.quality < 4 || this.cubeRT) return;
    // 8 Bit: die sehr helle Sonne kann hier nicht überlaufen (Halbfloat → Unendlich → NaN in der Unschärfe-Karte)
    this.cubeRT = new THREE.WebGLCubeRenderTarget(256, { type: THREE.UnsignedByteType });
    this.cubeCam = new THREE.CubeCamera(0.5, 650, this.cubeRT);
    this.reflGen = new THREE.PMREMGenerator(this.renderer);
    this.reflEnv = null; this.reflModel = null; this.cubeN = 0;
  }
  applyReflections(model) {
    if (!this.reflEnv || !model) return;
    model.traverse(o => { if (o.isMesh && o.material && 'envMap' in o.material && o.material.envMap !== this.reflEnv.texture) { o.material.envMap = this.reflEnv.texture; o.material.needsUpdate = true; } });
    this.reflModel = model;
  }
  updateReflections() {
    if (!this.cubeCam || (this.fx >= 1 && this.reflEnv)) return; // Laufzeit-Regelung: Spiegelbild einfrieren
    const garage = this.state === 'garage' && this.previewModel;
    const tgt = garage ? this.previewModel : this.carModel;
    if (!tgt || !tgt.visible) return;
    const R = this.renderer, au = R.shadowMap.autoUpdate, grass = this.scenery.grass && this.scenery.grass.im, flowers = this.scenery.grass && this.scenery.grass.fim;
    const gv = grass ? grass.visible : false;
    tgt.visible = false; if (grass) grass.visible = false; if (flowers) flowers.visible = false; R.shadowMap.autoUpdate = false;
    if (!this.reflEnv) {
      // erstes Mal: alle sechs Seiten auf einmal
      this.cubeCam.position.set(tgt.position.x, tgt.position.y + 0.9, tgt.position.z);
      this.cubeCam.updateMatrixWorld();
      this.cubeCam.update(R, this.scene);
      this.reflEnv = this.reflGen.fromCubemap(this.cubeRT.texture, this.reflEnv);
    } else {
      // danach eine Seite pro Bild (6× günstiger), Unschärfe-Karte nach der sechsten neu
      const face = this.cubeN++ % 6;
      if (face === 0) { this.cubeCam.position.set(tgt.position.x, tgt.position.y + 0.9, tgt.position.z); this.cubeCam.updateMatrixWorld(); }
      const prev = R.getRenderTarget(), tex = this.cubeRT.texture, mip = tex.generateMipmaps;
      tex.generateMipmaps = face === 5 && mip;
      R.setRenderTarget(this.cubeRT, face);
      R.render(this.scene, this.cubeCam.children[face]);
      tex.generateMipmaps = mip;
      R.setRenderTarget(prev);
      if (face === 5) this.reflEnv = this.reflGen.fromCubemap(tex, this.reflEnv);
    }
    tgt.visible = true; if (grass) grass.visible = gv; if (flowers) flowers.visible = gv; R.shadowMap.autoUpdate = au;
    if (this.reflModel !== tgt) this.applyReflections(tgt);
  }

  // ---------------------------------------------------------------- Auto
  carSpec(id = this.save.current) { return CARS.find(c => c.id === id); }
  setPlayerCar(id) {
    const spec = this.carSpec(id) || CARS[0];
    const own = this.save.owned[spec.id] || { up: {}, color: spec.colors[0] };
    if (this.carModel) { if (this.reflModel === this.carModel) this.reflModel = null; disposeCar(this.carModel); }
    this.carModel = buildCar(spec, own.color || spec.colors[0]);
    if (own.livery) applyLivery(this.carModel, own.livery);
    if (own.mods) applyMods(this.carModel, own.mods);
    this.carModel.userData.carId = spec.id;
    this.setupReflections(); this.applyReflections(this.carModel);
    this.scene.add(this.carModel);
    // Bodenschatten
    const d = styleDims(spec.style);
    if (!this.blob) {
      this.blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: this.T.blob, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -20 }));
      this.blob.renderOrder = 24;
      this.scene.add(this.blob);
      this.headL = new THREE.SpotLight(0xfff1d0, 0, 90, 0.5, 0.6, 1.2);
      this.headL.position.set(0, 0.9, 1.2);
      this.headT = new THREE.Object3D(); this.headT.position.set(0, -2, 20);
      this.headL.target = this.headT;
    }
    this.carModel.add(this.headL, this.headT);
    // sichtbare Lichtkegel bei Nacht (Hoch/Ultra)
    if (this.quality >= 2) {
      if (!this.beamMat) this.beamMat = new THREE.ShaderMaterial({
        uniforms: { op: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
        vertexShader: 'varying float vY; void main(){ vY = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        // die ersten ~3 m am Scheinwerfer ausblenden: sonst stapeln sich die Kegel aus der Verfolgerkamera zu einem hellen Fleck über der Haube
        fragmentShader: 'uniform float op; varying float vY; void main(){ gl_FragColor = vec4(vec3(1.0, 0.95, 0.82) * op * pow(vY, 2.2) * smoothstep(1.0, 0.78, vY), 1.0); }',
      });
      const d0 = styleDims(spec.style);
      for (const sx of [-1, 1]) {
        const cone = new THREE.Mesh(new THREE.ConeGeometry(2.4, 15, 18, 1, true), this.beamMat);
        cone.rotation.x = -Math.PI / 2;
        cone.position.set(sx * (d0.W / 2 - 0.32), d0.nose - 0.12, d0.L / 2 + 7.5);
        cone.renderOrder = 35;
        this.carModel.add(cone);
      }
    }
    this.blob.scale.set(d.W * 1.6, d.L * 1.35, 1);
    this.car.setDims(d);
    this.car.setStats(carStats(spec, own.up));
    this.carStyle = spec.style;
  }
  rating(id = this.save.current) { const s = this.carSpec(id); return rating(carStats(s, (this.save.owned[id] || {}).up || {})); }

  spawnAtFestival() {
    const F = FESTIVAL, net = this.net;
    // im Mehrspieler-Raum nebeneinander statt aufeinander: fester Platz nach Reihenfolge der Kennungen im Raum
    let o = 0, row = 0;
    if (net && net.room) { const slot = [net.id, ...net.peers.keys()].sort().indexOf(net.id); o = (slot % 5 - 2) * 4.5; row = Math.floor(slot / 5) * 9; }
    this.car.reset(F.x + 18 + o, F.z - 30 + row, Math.PI);
    this.syncCar(0);
  }

  respawn() {
    const c = this.car;
    let best = null;
    if (this.events.race) {
      const r = this.events.race;
      const p = r.path.at(r.pS, P);
      best = { x: p.x, z: p.z, yaw: Math.atan2(p.tx, p.tz) };
    } else {
      let bd = 1e9;
      for (const r of this.world.roads) {
        const h = r.path.closest(c.pos.x, c.pos.z);
        if (h.dist < bd) { bd = h.dist; const p = r.path.at(h.s, P); best = { x: p.x, z: p.z, yaw: Math.atan2(p.tx, p.tz) }; if (Math.cos(best.yaw - c.yaw) < 0) best.yaw += Math.PI; }
      }
    }
    c.reset(best.x, best.z, best.yaw);
    this.skids.cut();
    this.tm.clear();
    this.camYaw = best.yaw;
    this.fade();
  }
  fade() { const f = $('fade'); f.classList.remove('on'); void f.offsetWidth; f.classList.add('on'); }

  teleport(x, z, yaw) {
    if (this.flight.on) this.flight.stop();
    this.fangen.stop('Schnellreise – Fangen beendet');
    this.car.reset(x, z, yaw);
    this.tm.clear();
    this.camYaw = yaw;
    this.skids.cut();
    this.fade();
  }

  // ---------------------------------------------------------------- Belohnung & Level
  // Fans je Level steigen schneller als früher (1.200 + 450 × Level), damit Level etwas wert sind
  level() {
    let f = this.save.fans, L = 1;
    while (f >= 1200 + 450 * L) { f -= 1200 + 450 * L; L++; }
    return { level: L, frac: f / (1200 + 450 * L) };
  }
  reward(cr, fans, toast) {
    const before = this.level().level;
    this.save.credits += cr; this.save.fans += fans;
    if (cr > 0 && this.save.stats) this.save.stats.earned += cr;
    const after = this.level().level;
    this.hud.money(cr, fans);
    if (after > before) {
      // bescheidener Bonus; Glücksrad-Dreh nur alle 5 Level; neue Autos zum Kaufen freigeschaltet?
      const bonus = 1000 + after * 250, spin = after % 5 === 0;
      const unlocked = CARS.filter(c => carLevel(c) > before && carLevel(c) <= after).map(c => `${c.maker} ${c.name}`);
      this.save.credits += bonus;
      this.hud.banner('Festival-Level ' + after, `+${fmtNum(bonus)} CR`, 3, unlocked.length ? `Jetzt kaufbar: ${unlocked.join(', ')}` : spin ? 'Die Menge jubelt! + Glücksrad-Dreh' : 'Die Menge jubelt!');
      this.audio.play('win');
      if (spin && this.eco) this.eco.addSpin('Festival-Level ' + after);
      this.hud.money();
    }
    this.saveGame();
  }
  saveGame() { store.set(SAVE_KEY, this.save); }
  saveSettings() { store.set(SET_KEY, this.settings); }

  // Geister (eigene Bestzeit) kompakt speichern
  saveGhost(id, pts, time) {
    const own = this.save.owned[this.save.current] || {};
    store.set('novadrive-ghost-' + id, { car: this.save.current, color: own.color, time, data: encodePts(pts, 1) });
  }
  loadGhost(id) {
    const g = store.get('novadrive-ghost-' + id);
    if (!g) return null;
    try { return { car: g.car, color: g.color, time: g.time, pts: decodePts(g.data, 1), rate: 10 }; } catch { return null; }
  }

  // ---------------------------------------------------------------- Bildschirme
  showScreen(name) {
    for (const s of document.querySelectorAll('.screen')) s.hidden = s.id !== name;
    this.screen = name;
    const hudOn = !name;
    $('hud').hidden = !hudOn;
    if (name === 'title') { this.state = 'title'; this.titleT = 0; }
    if (name === 'garage') { if (this.flight.on) this.flight.stop(); this.fangen.stop('Fangen beendet'); this.openGarage(); }
    if (name === 'map') this.openMap();
    if (name === 'settings') this.openSettings();
    if (name === 'daily') this.openDaily();
    if (name === 'wheel') this.openWheel();
    if (name === 'mp') this.renderMP();
    if (name === 'champ') this.renderChamps();
    if (name === 'ach') this.ach.render($('ach-list'));
    if (name === 'wheelcal') this.startWheelCal(); else this.wc = null;
    if (this.input) this.input.calibrating = name === 'wheelcal';
    if (name === 'pause' || name === 'title') this.updateSpinBadges();
    if (name === 'title') { const nb = $('champ-new'); if (nb) nb.hidden = !!this.save.seenChamp; }
  }
  updateSpinBadges() {
    const n = this.save.spins || 0;
    for (const id of ['t-wheel', 'p-wheel']) { const el = $(id); if (el) el.textContent = n ? `Glücksrad (${n})` : 'Glücksrad'; }
    const h = $('h-spin'); if (h) { h.hidden = !n; h.textContent = `🎡 ${n}`; }
    const d = this.save.daily, open = d ? d.tasks.filter(t => !t.done).length : 0;
    for (const id of ['t-daily', 'p-daily']) { const el = $(id); if (el) el.textContent = open ? `Tagesaufgaben (${open} offen)` : 'Tagesaufgaben ✓'; }
  }

  // ---------------------------------------------------------------- Tagesaufgaben & Profil
  openDaily() {
    this.eco.ensureDaily();
    const d = this.save.daily, box = $('d-tasks');
    box.innerHTML = '';
    for (const t of d.tasks) {
      const row = document.createElement('div'); row.className = 'task' + (t.done ? ' done' : '');
      const f = Math.min(1, t.prog / t.goal);
      const prog = t.type === 'km' ? `${t.prog.toFixed(1)} / ${t.goal}` : t.type === 'speed' || t.type === 'skill' || t.type === 'drift' ? `${fmtNum(t.prog)} / ${fmtNum(t.goal)}` : `${Math.floor(t.prog)} / ${t.goal}`;
      row.innerHTML = `<div class="tk-top"><span class="tk-name"></span><span class="tk-cr">${t.done ? '✓' : '+' + fmtNum(t.cr) + ' CR'}</span></div><div class="bar"><i style="width:${(f * 100).toFixed(1)}%"></i></div><div class="tk-prog">${prog}</div>`;
      row.querySelector('.tk-name').textContent = this.eco.taskText(t);
      box.appendChild(row);
    }
    $('d-bonus').textContent = d.bonus ? '🎡 Bonus-Dreh für heute abgeholt' : '🎡 Alle 3 geschafft = Glücksrad-Dreh';
    // Wochen-Herausforderungen
    const W = this.eco.ensureWeekly(), wb = $('w-tasks'), dl = daysToMonday();
    $('w-left').textContent = `· neue in ${dl} Tag${dl > 1 ? 'en' : ''}${W.bonus ? ' · Bonus abgeholt ✓' : ' · alle 3 = +25.000 CR + Dreh'}`;
    wb.innerHTML = '';
    for (const t of W.tasks) {
      const row = document.createElement('div'); row.className = 'task' + (t.done ? ' done' : '');
      const f = t.done ? 1 : t.goal ? Math.min(1, t.prog / t.goal) : 0;
      row.innerHTML = `<div class="tk-top"><span class="tk-name"></span><span class="tk-cr">${t.done ? '✓' : '+' + fmtNum(t.cr) + ' CR'}</span></div>` + (t.goal ? `<div class="bar"><i style="width:${(f * 100).toFixed(1)}%"></i></div><div class="tk-prog">${t.type === 'km' ? t.prog.toFixed(1) : Math.floor(t.prog)} / ${t.goal}</div>` : '');
      row.querySelector('.tk-name').textContent = this.eco.weeklyText(t);
      wb.appendChild(row);
    }
    const lg = this.save.login || { streak: 0 };
    $('d-streak').innerHTML = [1, 2, 3, 4, 5, 6, 7].map(i => `<span class="${i <= lg.streak ? 'on' : ''}">${i}</span>`).join('');
    const st = this.save.stats, lv = this.level();
    const stars = Object.values(this.save.stars).reduce((a, b) => a + b, 0);
    const rows = [
      ['Festival-Level', lv.level], ['Fans', fmtNum(this.save.fans)], ['Credits', fmtNum(this.save.credits) + ' CR'], ['Insgesamt verdient', fmtNum(st.earned) + ' CR'],
      ['Gefahren', st.km.toFixed(1) + ' km'], ['Rennen / Siege', `${st.races} / ${st.wins}`], ['Höchsttempo', st.top + ' km/h'], ['Beste Skill-Kette', fmtNum(st.bestChain)],
      ['Knapp vorbei', st.near], ['Zerstört', st.smashed], ['Plakate', `${this.save.posters.length} / 20`], ['Sterne', `${stars} / ${this.events.list.length * 3}`],
      ['Autos', `${Object.keys(this.save.owned).length} / ${CARS.length}`], ['Scheunenfunde', `${(this.save.barns || []).length} / ${this.events.barns.length}`], ['Aussichtspunkte', `${(this.save.views || []).length} / ${(this.events.views || []).length}`], ['Glücksrad gedreht', st.spins],
      ...(this.season === 'winter' ? [['Schneemänner', `${this.winter.found().length} / ${this.winter.spots.length}`]] : []),
    ];
    $('d-stats').innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
  }

  // ---------------------------------------------------------------- Glücksrad
  openWheel() {
    $('w-left').textContent = this.save.spins ? `${this.save.spins} Dreh${this.save.spins > 1 ? 's' : ''} verfügbar` : 'Keine Drehs – verdiene welche mit Level-Aufstiegen und Tagesaufgaben';
    $('w-spin').disabled = !this.save.spins || this.wheelBusy;
    $('w-result').textContent = '';
    this.wheelAngle = this.wheelAngle || 0;
    this.drawWheel(this.wheelAngle);
  }
  drawWheel(rot) {
    const c = $('w-canvas'), g = c.getContext('2d'), S = c.width, R = S / 2 - 8;
    const total = PRIZES.reduce((a, p) => a + p.w, 0);
    g.clearRect(0, 0, S, S);
    g.save(); g.translate(S / 2, S / 2); g.rotate(rot);
    let a = -Math.PI / 2;
    for (const p of PRIZES) {
      const da = p.w / total * Math.PI * 2;
      g.fillStyle = p.color; g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, R, a, a + da); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 3; g.stroke();
      g.save(); g.rotate(a + da / 2); g.fillStyle = '#fff'; g.font = `700 ${Math.round(S / 22)}px "Chakra Petch", sans-serif`; g.textAlign = 'right'; g.textBaseline = 'middle';
      g.shadowColor = 'rgba(0,0,0,.5)'; g.shadowBlur = 4; g.fillText(p.label, R - 12, 0); g.restore();
      a += da;
    }
    g.restore();
    g.fillStyle = '#16142a'; g.beginPath(); g.arc(S / 2, S / 2, S * 0.1, 0, 7); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 4; g.stroke();
    g.fillStyle = '#ffd23f'; g.font = `700 ${Math.round(S / 16)}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('★', S / 2, S / 2 + 2);
    // Zeiger oben
    g.fillStyle = '#fff'; g.beginPath(); g.moveTo(S / 2 - 14, 2); g.lineTo(S / 2 + 14, 2); g.lineTo(S / 2, 34); g.closePath(); g.fill();
    g.strokeStyle = '#16142a'; g.lineWidth = 2; g.stroke();
  }
  spinWheel() {
    if (this.wheelBusy || !this.save.spins) return;
    this.save.spins--; this.saveGame();
    this.wheelBusy = true; $('w-spin').disabled = true; $('w-result').textContent = '';
    const i = this.eco.pickPrize();
    const total = PRIZES.reduce((a, p) => a + p.w, 0);
    let a0 = 0; for (let k = 0; k < i; k++) a0 += PRIZES[k].w / total * Math.PI * 2;
    const da = PRIZES[i].w / total * Math.PI * 2;
    const target = a0 + da * (0.2 + Math.random() * 0.6); // Winkel im Segment (ab oben, im Uhrzeigersinn)
    const start = this.wheelAngle % (Math.PI * 2);
    const end = -target + Math.PI * 2 * (6 + Math.floor(Math.random() * 2));
    const t0 = performance.now(), dur = 4600;
    let lastSeg = -1;
    const step = now => {
      const t = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - t, 4);
      const ang = start + (end - start) * e;
      this.wheelAngle = ang;
      this.drawWheel(ang);
      const seg = Math.floor(((-ang % (Math.PI * 2)) + Math.PI * 4) % (Math.PI * 2) / (Math.PI * 2) * 24);
      if (seg !== lastSeg) { lastSeg = seg; this.audio.play('ui'); }
      if (t < 1) requestAnimationFrame(step);
      else {
        const res = this.eco.givePrize(i);
        this.audio.play(res.car || PRIZES[i].cr >= 50000 ? 'win' : 'bank');
        $('w-result').innerHTML = `<b></b><span></span>`;
        $('w-result').querySelector('b').textContent = res.title;
        $('w-result').querySelector('span').textContent = res.value;
        this.wheelBusy = false;
        $('w-left').textContent = this.save.spins ? `${this.save.spins} Dreh${this.save.spins > 1 ? 's' : ''} verfügbar` : 'Keine Drehs mehr';
        $('w-spin').disabled = !this.save.spins;
        this.hud.money();
        this.updateSpinBadges();
      }
    };
    requestAnimationFrame(step);
  }

  sellCar() {
    const id = this.garageSel, val = this.eco.sellValue(id), spec = this.carSpec(id);
    if (!this.save.owned[id] || id === this.save.current) return;
    if (!confirm(`${spec.maker} ${spec.name} für ${fmtNum(val)} CR verkaufen?`)) return;
    delete this.save.owned[id];
    this.save.credits += val;
    this.audio.play('bank'); this.saveGame(); this.hud.money();
    this.renderGarage();
  }
  setState(s) { this.state = s; if (s === 'free' || s === 'race') this.showScreen(null); }

  pause() {
    if (this.state !== 'free' && this.state !== 'race') return;
    this.prevState = this.state;
    this.state = 'paused';
    $('p-abort').hidden = !this.events.race && !this.fangen.on;
    $('p-abort').textContent = this.fangen.on ? (this.fangen.mp ? 'Fangen verlassen' : 'Jagd abbrechen') : 'Rennen abbrechen';
    $('p-restart').hidden = !this.events.race;
    this.showScreen('pause');
    this.audio.updateCar(this.car, { throttle: 0 }, false, this.carStyle);
  }
  resume() { this.setState(this.prevState || 'free'); this.last = performance.now(); }

  async toggleFull() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else {
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        if (screen.orientation && screen.orientation.lock && this.mobile) await screen.orientation.lock('landscape').catch(() => {});
      }
    } catch { this.hud.toast('Vollbild geht hier nicht – am Laptop F11 drücken', 'warn'); }
  }

  async goFullscreen() {
    try {
      if (this.mobile && !document.fullscreenElement && document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape').catch(() => {});
    } catch { /* egal */ }
  }

  bindUI() {
    const click = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', e => { e.preventDefault(); this.audio.init(); this.audio.play('ui'); fn(e); }); };
    // Titel
    click('t-drive', async () => {
      await this.goFullscreen();
      this.audio.init();
      this.audio.setVolumes(this.settings.sfx, this.settings.music);
      this.audio.setStation(this.settings.station);
      if (!this.save.current) { this.showScreen('starter'); this.renderStarter(); return; }
      this.startDriving();
    });
    click('t-garage', () => { if (!this.save.current) { this.showScreen('starter'); this.renderStarter(); return; } this.backTo = 'title'; this.showScreen('garage'); });
    click('t-map', () => { this.backTo = 'title'; this.showScreen('map'); });
    click('t-install', async () => {
      const e = this.installEvt;
      if (!e) { this.backTo = 'title'; this.showScreen('install'); return; } // Browser bietet es nicht direkt an → Anleitung
      e.prompt(); try { await e.userChoice; } catch {} this.installEvt = null; this.updateInstallBtn();
    });
    this.updateInstallBtn();
    click('t-settings', () => { this.backTo = 'title'; this.showScreen('settings'); });
    click('t-mp', () => { this.backTo = 'title'; this.showScreen('mp'); });
    click('tut-x', () => { this.save.tut = 99; this.saveGame(); this.renderTut(); });
    click('t-champ', () => { this.save.seenChamp = true; this.saveGame(); $('champ-new').hidden = true; if (!this.save.current) { this.showScreen('starter'); this.renderStarter(); return; } this.backTo = 'title'; this.showScreen('champ'); });
    click('p-champ', () => { this.backTo = 'pause'; this.showScreen('champ'); });
    click('t-ach', () => { this.backTo = 'title'; this.showScreen('ach'); });
    click('p-ach', () => { this.backTo = 'pause'; this.showScreen('ach'); });
    click('p-mp', () => { this.backTo = 'pause'; this.showScreen('mp'); });
    click('h-mp', () => { if (this.state !== 'free' && this.state !== 'race') return; this.pause(); this.backTo = 'pause'; this.showScreen('mp'); });
    click('t-daily', () => { this.backTo = 'title'; this.showScreen('daily'); });
    click('t-wheel', () => { this.backTo = 'title'; this.showScreen('wheel'); });
    click('p-daily', () => { this.backTo = 'pause'; this.showScreen('daily'); });
    click('p-wheel', () => { this.backTo = 'pause'; this.showScreen('wheel'); });
    click('h-spin', () => { if (this.state !== 'free') return; this.prevState = 'free'; this.state = 'paused'; this.backTo = 'game'; this.showScreen('wheel'); });
    click('w-spin', () => this.spinWheel());
    click('g-sell', () => this.sellCar());
    // HUD
    click('h-pause', () => this.pause());
    click('h-map', () => { if (this.events.race) return; this.prevState = this.state; this.state = 'paused'; this.backTo = 'game'; this.showScreen('map'); });
    click('h-cam', () => this.cycleCam());
    click('h-radio', () => this.nextStation());
    click('h-reset', () => this.respawn());
    click('h-plane', () => this.togglePlane());
    // Admin-Modus ohne Adresszeile (z. B. App vom Startbildschirm): 7× schnell auf „Einstellungen“ tippen
    let adminTaps = [];
    $('s-title').addEventListener('click', () => {
      const t = performance.now(); adminTaps = adminTaps.filter(x => t - x < 3000); adminTaps.push(t);
      if (adminTaps.length >= 7) {
        adminTaps = []; this.settings.admin = !this.settings.admin; this.saveSettings();
        this.hud.toast(this.settings.admin ? '🛠 Admin-Modus an – ✈-Knopf oben (PC: Taste L) zum Fliegen' : '🛠 Admin-Modus aus', 'info');
        if (!this.settings.admin && this.flight.on) this.flight.stop();
      }
    });
    click('h-full', () => this.toggleFull());
    click('cine-skip', () => { this.skipCine = true; });
    click('prompt-go', () => { const ev = this.events.byId($('prompt').dataset.id); if (ev && ev.type === 'chase') this.fangen.startSolo(ev); else if (ev) this.events.startRace(ev); });
    // Pause
    click('p-resume', () => this.resume());
    click('p-photo', () => this.openPhoto());
    click('p-nav-race', () => { this.navToNextRace(); this.resume(); });
    click('p-nav-fest', () => { this.setNav(FESTIVAL.x, FESTIVAL.z - 40, 'Festival'); this.resume(); });
    click('nav-x', () => this.clearNav(true));
    click('ph-back', () => this.closePhoto());
    click('ph-filter', () => { this.photo.filter = (this.photo.filter + 1) % PHOTO_FILTERS.length; this.applyPhotoFilter(); });
    $('ph-shot').addEventListener('click', e => { e.preventDefault(); this.takePhoto(); });
    click('p-garage', () => { if (this.events.race) this.events.endRace(true); this.backTo = 'game'; this.showScreen('garage'); });
    click('p-map', () => { this.backTo = 'pause'; this.showScreen('map'); });
    click('p-settings', () => { this.backTo = 'pause'; this.showScreen('settings'); });
    click('p-abort', () => { this.fangen.stop(); this.events.endRace(true); this.resume(); this.state = 'free'; });
    click('p-restart', () => { const r = this.events.race, ev = r.ev, gd = r.ghostData, ch = r.champ; this.events.endRace(true); this.events.startRace(ev, gd, ch ? { champ: { ...ch, counted: false } } : {}); });
    click('p-title', () => { this.fangen.stop(); if (this.events.race) this.events.endRace(true); this.spawnAtFestival(); this.showScreen('title'); });
    // Ergebnisse
    click('res-continue', () => { this.events.endRace(); this.setState('free'); });
    click('res-again', () => {
      const r = this.events.race; const ev = r.ev, gd = r.ghostData;
      if (r.champ && this.save.champRun && this.save.champRun.id === r.champ.id) { this.events.endRace(); this.startChampRace(); return; }
      this.events.endRace(); this.events.startRace(ev, gd);
    });
    click('res-share', () => this.shareChallenge());
    // Zurück-Knöpfe
    for (const b of document.querySelectorAll('[data-back]')) b.addEventListener('click', e => { e.preventDefault(); this.audio.play('ui'); this.back(); });
    // Herausforderung
    click('ch-accept', () => this.acceptChallenge());
    click('ch-later', () => { this.challenge = null; this.startDriving(); });
    // Hochformat-Hinweis antippen = Vollbild versuchen
    $('rotate').addEventListener('click', () => this.goFullscreen());
  }

  back() {
    const to = this.backTo;
    if (this.wheelBusy) return;
    if (this.screen === 'wheelcal') { this.showScreen('settings'); return; }
    if (['settings', 'map', 'garage', 'daily', 'wheel', 'install', 'mp', 'champ', 'ach'].includes(this.screen)) {
      if (to === 'title') this.showScreen('title');
      else if (to === 'pause') this.showScreen('pause');
      else { this.setState(this.prevState === 'race' && this.events.race ? 'race' : 'free'); this.last = performance.now(); }
    }
  }

  brakeAssistOn() { const v = this.settings.brakeAssist; return v === 'on' || (v !== 'off' && !this.pc); }

  // ---------------------------------------------------------------- Einführung für neue Spieler
  // Schritte: 0 Gas · 1 Lenken · 2 Drift · 3 zur Lichtsäule (Navi) · 4 erstes Rennen · 5 fertig (Belohnung) · 99 aus
  tutText(step) {
    const pc = this.pc, pad = this.input.padUsed, wheel = pad && this.input.wheelUsed;
    const gas = wheel ? 'Gaspedal' : pad ? 'RT' : pc ? 'W oder ↑' : '▲ (rechts)';
    const steer = wheel ? 'Lenkrad drehen' : pad ? 'linker Stick' : pc ? 'A/D oder ←/→' : this.settings.control === 'tilt' ? 'Handy neigen' : this.settings.control === 'slider' ? 'links wischen' : this.settings.control === 'wheel' ? 'Lenkrad links unten drehen' : '◀ ▶ (links)';
    const hb = wheel ? 'linke Schaltwippe' : pad ? 'A' : pc ? 'Leertaste' : 'HB';
    return [
      `Gas geben: ${gas} halten`,
      `Lenken: ${steer}`,
      `Driften: in einer Kurve kurz ${hb} drücken und gegenlenken`,
      'Fahr zur lila Lichtsäule 🏁 – das Navi zeigt den Weg. Dort Rennen starten.',
      `Dein erstes Rennen! Rot auf der Ideallinie = bremsen. Fehler? ⏪ halten = zurückspulen`,
      'Geschafft! +5.000 CR · Im Menü warten 🏆 Meisterschaften, die 🎨 Lackiererei (Garage) und 👥 Mehrspieler.',
    ][step] || '';
  }
  renderTut() {
    const el = $('tut'), s = this.save.tut;
    // nicht über Bannern (Willkommen, Rekorde) und nicht in Kamerafahrten
    el.hidden = !(s >= 0 && s <= 5) || (!!this.events.race && s < 4) || !!this.cineMode || $('banner').classList.contains('show');
    if (el.hidden) return;
    $('tut-step').textContent = s < 5 ? `${s + 1}/5` : '✓';
    $('tut-text').textContent = this.tutText(s);
    el.classList.toggle('done', s === 5);
  }
  tutSet(s) {
    this.save.tut = s; this.tutT = 0; this.tutAcc = 0; this.saveGame(); this.renderTut();
    if (s >= 1 && s <= 4) this.audio.play('cp');
    if (s === 3 && !this.events.race) this.navToNextRace();
    if (s === 5) { this.reward(5000, 500, true); setTimeout(() => { if (this.save.tut === 5) this.tutSet(99); }, 9000); }
  }
  tutEvent(kind) {
    const s = this.save.tut;
    if (!(s >= 0 && s < 5)) return;
    if (kind === 'drift' && s === 2) this.tutSet(3);
    else if (kind === 'race' && s <= 3) this.tutSet(4);
    else if (kind === 'finish' && s === 4) this.tutSet(5);
  }
  tutTick(dt, inp) {
    if (this.save.tut === undefined) this.save.tut = this.save.stats && this.save.stats.races > 0 ? 99 : 0; // alte Spielstände: keine Einführung
    const s = this.save.tut;
    if (!(s >= 0 && s <= 5)) { if (!$('tut').hidden) $('tut').hidden = true; return; }
    this.tutT = (this.tutT || 0) + dt;
    const car = this.car;
    if (s === 0 && car.speedKmh > 55) this.tutAcc = (this.tutAcc || 0) + dt;
    if (s === 0 && this.tutAcc > 0.8) this.tutSet(1);
    else if (s === 1 && Math.abs(inp.steer || 0) > 0.45 && car.speedKmh > 25) { this.tutAcc = (this.tutAcc || 0) + dt; if (this.tutAcc > 0.7) this.tutSet(2); }
    else if (s === 2 && this.tutT > 75) this.tutSet(3); // wer nicht driftet, kommt trotzdem weiter
    else if (s === 5 && this.tutT > 9) this.tutSet(99); // „Geschafft“-Karte auch nach Neustart wieder ausblenden
    // Text an Gerät/Steuerung anpassen und Sichtbarkeit (Kino, Rennen) nachführen – 2× pro Sekunde reicht
    this._tutR = (this._tutR || 0) - dt;
    if (this._tutR <= 0) { this._tutR = 0.5; this.renderTut(); }
  }

  // ---------------------------------------------------------------- Meisterschaften
  carClassOf(id = this.save.current) {
    const spec = this.carSpec(id), own = this.save.owned[id] || {};
    return spec ? carClass(rating(carStats(spec, own.up || {}))) : 'D';
  }
  champFits(C, id = this.save.current) { return CLASS_ORDER.indexOf(this.carClassOf(id)) <= CLASS_ORDER.indexOf(C.cls); }
  renderChamps() {
    const box = $('ch-list'); box.innerHTML = '';
    const run = this.save.champRun, done = this.save.champs || {}, mine = this.carClassOf(), spec = this.carSpec();
    for (const C of CHAMPS) {
      const card = document.createElement('div');
      const won = done[C.id] && done[C.id].best === 1, running = run && run.id === C.id;
      card.className = 'ch-card' + (won ? ' won' : '');
      const prize = this.carSpec(C.car);
      const races = C.events.map(id => (this.events.byId(id) || {}).name || id).join(' · ');
      let state, cls;
      if (running) { state = `Läuft: Rennen ${run.round + 1}/3 · ${run.points.__me || 0} Punkte`; cls = 'run'; }
      else if (won) { state = '🏆 Gewonnen'; cls = 'ok'; }
      else if (done[C.id]) { state = `Bestes Ergebnis: ${done[C.id].best}. Platz`; cls = ''; }
      else if (!this.champFits(C)) { state = `Dein ${spec ? spec.name : 'Auto'} ist Klasse ${mine} – zu stark`; cls = 'no'; }
      else { state = 'Dein Auto passt ✓'; cls = 'ok'; }
      card.innerHTML = `<div class="ch-cls" style="background:${CLASS_COLORS[C.cls]}">≤ ${C.cls}</div>
        <div class="ch-body"><b></b><span class="muted r"></span><span class="p"></span><span class="ch-state ${cls}"></span></div><button class="btn primary">${running ? 'Weiter ▶' : 'Starten'}</button>`;
      card.querySelector('b').textContent = C.name + (C.dirt ? ' · Schotter' : '');
      card.querySelector('.r').textContent = races;
      card.querySelector('.p').textContent = `Preis: ${fmtNum(C.reward)} CR + ${prize ? prize.maker + ' ' + prize.name : ''}`;
      card.querySelector('.ch-state').textContent = state;
      card.querySelector('button').onclick = () => { this.audio.play('ui'); this.startChamp(C.id); };
      box.appendChild(card);
    }
  }
  startChamp(id) {
    const C = CHAMPS.find(c => c.id === id);
    if (!C) return;
    if (!this.champFits(C)) { this.hud.toast(`Dein Auto ist Klasse ${this.carClassOf()} – hier ist höchstens ${C.cls} erlaubt. Wechsle in der Garage.`, 'warn'); return; }
    let run = this.save.champRun;
    if (!run || run.id !== id) run = this.save.champRun = { id, round: 0, points: {}, seed: Math.floor(Math.random() * 1e9) };
    this.saveGame();
    this.startChampRace();
  }
  startChampRace() {
    if (this.flight.on) this.flight.stop();
    const run = this.save.champRun, C = run && CHAMPS.find(c => c.id === run.id);
    if (!C) return;
    const ev = this.events.byId(C.events[run.round]);
    if (!ev) return;
    // Gegner-Autos aus derselben Klasse (bei Schotter geländetauglich)
    const ci = CLASS_ORDER.indexOf(C.cls);
    let pool = CARS.filter(c => { const k = CLASS_ORDER.indexOf(carClass(rating(carStats(c, {})))); return k <= ci && k >= ci - 1 && (!C.dirt || c.offroad > 0.3); });
    if (pool.length < 3) pool = CARS.filter(c => CLASS_ORDER.indexOf(carClass(rating(carStats(c, {})))) <= ci);
    if (this.state === 'photo') { $('c').style.filter = ''; $('ph-vig').hidden = true; }
    if (this.events.race) this.events.endRace(true);
    if (this.nav) this.clearNav();
    if (this.state === 'title') this.startDriving();
    this.setState('free');
    this.camYaw = undefined; this.camY = undefined;
    this.events.startRace(ev, null, { champ: { id: C.id, seed: run.seed, pool, counted: false } });
  }
  // nach jedem Meisterschaftsrennen: Punkte addieren, Zwischen-/Endstand für die Ergebnisanzeige
  champAfterRace(list) {
    const run = this.save.champRun, C = run && CHAMPS.find(c => c.id === run.id);
    if (!C) return null;
    for (const e of list) { const k = e.me ? '__me' : e.name; run.points[k] = (run.points[k] || 0) + e.pts; }
    run.round++;
    const table = Object.entries(run.points).map(([k, pts]) => ({ name: k === '__me' ? null : k, me: k === '__me', pts })).sort((a, b) => b.pts - a.pts || (a.me ? -1 : 1));
    const myRank = table.findIndex(t => t.me) + 1, done = run.round >= C.events.length;
    let text = '';
    if (done) {
      this.save.champs ||= {};
      const prev = this.save.champs[C.id];
      this.save.champs[C.id] = { best: Math.min(prev ? prev.best : 99, myRank) };
      delete this.save.champRun;
      if (myRank === 1) {
        const prize = this.carSpec(C.car);
        let extra = '';
        if (prize && !this.save.owned[prize.id]) { this.save.owned[prize.id] = { up: {}, color: prize.colors[0] }; extra = ` + ${prize.maker} ${prize.name} (in der Garage)`; }
        else if (prize) { const cr = Math.round(Math.min(prize.price * 0.2, 60000) / 500) * 500; this.save.credits += cr; extra = ` + ${fmtNum(cr)} CR (Auto schon vorhanden)`; }
        this.reward(C.reward, C.fans, true);
        text = `🏆 Meister! +${fmtNum(C.reward)} CR${extra}`;
        this.eco.addSpin && this.eco.addSpin('Meisterschaft: ' + C.name);
        this.confetti();
      } else if (myRank <= 3) {
        const cr = Math.round(C.reward * (myRank === 2 ? 0.4 : 0.2));
        this.reward(cr, Math.round(C.fans * 0.3), true);
        text = `${myRank}. Platz in der Meisterschaft · +${fmtNum(cr)} CR`;
      } else text = `${myRank}. Platz in der Meisterschaft – versuch es nochmal!`;
    }
    this.saveGame();
    return { name: C.name, round: run.round, rounds: C.events.length, table, myRank, done, text };
  }

  // ---------------------------------------------------------------- Mehrspieler (verschiedene Geräte)
  bindNet() {
    const n = this.net, click = (id, fn) => $(id).addEventListener('click', e => { e.preventDefault(); this.audio.init(); this.audio.play('ui'); fn(e); });
    n.on((kind, data) => {
      if (kind === 'status') { if (this.screen === 'mp') this.renderMP(); this.updateMPChip(); }
      else if (kind === 'joined') this.hud.toast(`👥 ${data.name} ist dabei`, 'info');
      else if (kind === 'left') this.hud.toast(`👥 ${data.name} hat den Raum verlassen`, 'info');
      else if (kind === 'event' && data.type === 'race') this.joinRemoteRace(data);
      else if (kind === 'event' && data.type === 'tag') this.joinTag(data);
      else if (kind === 'event' && data.type === 'tagp') this.fangen.onPass(data);
      else if (kind === 'version') this.hud.toast(`👥 ${data.name || 'Ein Mitspieler'} hat eine andere Spielversion – bitte bei beiden neu laden, sonst stimmen Plätze und Zeiten nicht`, 'warn');
    });
    click('mp-create', () => this.mpCreate());
    click('mp-join', () => this.mpJoin());
    click('mp-leave', () => { n.leave(); history.replaceState(null, '', location.href.split('#')[0]); this.mpMsg(''); this.renderMP(); });
    click('mp-share', () => this.mpShare());
    click('mp-tag', () => { if (this.save.current && this.leaveAll()) this.fangen.startMp(); });
    click('fang-again', () => { if (this.leaveAll()) this.fangen.startMp(); });
    click('fang-go', () => this.setState('free'));
    click('mp-copy', () => { (navigator.clipboard ? navigator.clipboard.writeText(n.room) : Promise.reject()).then(() => this.hud.toast('Code kopiert', 'info'), () => {}); });
    click('mp-drive', () => { if (this.state === 'title') $('t-drive').click(); else this.back(); });
    $('mp-code').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); this.mpJoin(); } });
    $('mp-code').addEventListener('input', e => { const t = e.target; t.value = t.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5); });
    $('mp-name').addEventListener('change', e => { this.settings.name = e.target.value.trim().slice(0, 16); this.saveSettings(); n.sendState(); this.renderMP(); });
    $('mp-ai').addEventListener('change', e => { this.settings.mpAI = e.target.checked; this.saveSettings(); });
    addEventListener('pagehide', () => n.leave());
  }
  mpMsg(t, warn) { const el = $('mp-msg'); el.textContent = t; el.classList.toggle('warn', !!warn); }
  mpName() { const v = $('mp-name').value.trim().slice(0, 16); if (v !== (this.settings.name || '')) { this.settings.name = v; this.saveSettings(); } return v || 'Spieler'; }
  async mpCreate() {
    const n = this.net;
    if (n.status === 'verbinde') return;
    if (n.room) n.leave();
    this.mpName();
    this.mpMsg('Raum wird erstellt …');
    try {
      const code = await n.create(this.settings.name || 'Spieler');
      history.replaceState(null, '', location.href.split('#')[0] + '#mp=' + code);
      this.mpMsg('Raum offen – schick den Code oder Link an deine Freunde.');
    } catch { this.mpMsg('Keine Verbindung zum Mehrspieler-Dienst. Internet prüfen und nochmal versuchen.', true); }
    this.renderMP();
  }
  async mpJoin() {
    const n = this.net, code = $('mp-code').value;
    if (n.status === 'verbinde') return;
    if (code.length !== 5) { this.mpMsg('Der Raum-Code hat 5 Zeichen.', true); return; }
    if (n.room) n.leave();
    this.mpName();
    this.mpMsg('Suche Raum ' + code.toUpperCase() + ' …');
    this.renderMP();
    try {
      await n.join(code);
      history.replaceState(null, '', location.href.split('#')[0] + '#mp=' + n.room);
      this.mpMsg('Drin! Fahr los – du siehst die anderen auf der Insel.');
    } catch (e) {
      this.mpMsg(e && e.message === 'Raum nicht gefunden' ? `Raum ${code.toUpperCase()} nicht gefunden – Code prüfen oder den Gastgeber fragen, ob der Raum noch offen ist.` : 'Keine Verbindung zum Mehrspieler-Dienst. Internet prüfen und nochmal versuchen.', true);
    }
    this.renderMP();
  }
  mpShare() {
    const code = this.net.room;
    if (!code) return;
    const url = location.href.split('#')[0] + '#mp=' + code;
    const text = `👥 Fahr mit mir bei Nova Drive! Raum-Code: ${code}`;
    if (/^https?:/.test(location.protocol) && navigator.share) navigator.share({ title: 'Nova Drive – Mehrspieler', text, url }).catch(() => {});
    else if (navigator.clipboard) navigator.clipboard.writeText(/^https?:/.test(location.protocol) ? text + '\n' + url : text).then(() => this.hud.toast('Einladung kopiert – schick sie deinen Freunden!', 'info'), () => {});
  }
  renderMP() {
    const n = this.net, on = !!n.room; $('mp-tag').disabled = !n.peers.size;
    $('mp-out').hidden = on; $('mp-in').hidden = !on;
    if (document.activeElement !== $('mp-name')) $('mp-name').value = this.settings.name || '';
    $('mp-ai').checked = !!this.settings.mpAI;
    $('mp-state').textContent = { aus: '', verbinde: '⏳ Verbinde …', verbunden: '🟢 Verbunden', fehler: '🔴 Keine Verbindung' }[n.status] || '';
    for (const id of ['mp-create', 'mp-join']) $(id).disabled = n.status === 'verbinde';
    if (on) {
      $('mp-room').textContent = n.room;
      const list = $('mp-list'); list.innerHTML = '';
      const row = (txt, cls) => { const d = document.createElement('div'); d.className = 'mp-p ' + (cls || ''); d.textContent = txt; list.appendChild(d); };
      const spec = this.carSpec();
      row(`👤 ${this.settings.name || 'Spieler'} (du)${spec ? ' · ' + spec.maker + ' ' + spec.name : ''}`, 'me');
      for (const p of n.peers.values()) row(`👤 ${p.name}${p.spec ? ' · ' + p.spec.maker + ' ' + p.spec.name : ''}${p.drive ? '' : ' · im Menü'}`);
      if (!n.peers.size) row('Noch niemand da – teile den Code oder Link.', 'empty');
    }
    $('mp-drive').textContent = this.state === 'title' ? 'Losfahren ▶' : 'Weiterfahren ▶';
  }
  updateMPChip() {
    const n = this.net, el = $('h-mp');
    el.hidden = !n.room;
    if (n.room) el.textContent = `👥 ${n.room} · ${n.peers.size + 1}${n.status === 'verbunden' ? '' : ' ⏳'}`;
  }
  // alles beenden, was gerade läuft (Rennen, Wiederholung, Menü, Foto, Flug …) und ins freie Fahren wechseln
  leaveAll() {
    if (this.flight.on) this.flight.stop();
    if (this.state === 'photo') { $('c').style.filter = ''; $('ph-vig').hidden = true; }
    if (this.replay) { this.replay.finish(); this.replay = null; this.skipCine = false; this.setCine(null); }
    if (this.rewinding) this.endRewind();
    if (this.events.race) this.events.endRace(true);
    this.fangen.stop();
    this.challenge = null; this.wheelBusy = false;
    if (this.nav) this.clearNav();
    if (this.state === 'title') this.startDriving();
    this.setState('free');
    this.camYaw = undefined; this.camY = undefined;
    return true;
  }
  joinTag(e) {
    if (this.state === 'loading') return;
    const who = this.net.peers.get(e.from), name = who ? who.name : 'Ein Mitspieler';
    if (!this.save.current) { this.hud.toast(`${name} startet Fangen – wähl erst dein Auto`, 'warn'); return; }
    if (!Array.isArray(e.ids) || !e.ids.includes(this.net.id)) return;
    this.leaveAll(); this.fangen.beginMp(e);
  }
  // ein Mitspieler hat ein Rennen gestartet → alle fahren mit, egal wo sie gerade sind
  joinRemoteRace(e) {
    if (this.flight.on) this.flight.stop();
    const ev = this.events.byId(e.ev);
    if (!ev || this.state === 'loading') return;
    const who = this.net.peers.get(e.from), name = who ? who.name : 'Ein Mitspieler';
    if (!this.save.current) { this.hud.toast(`${name} startet ein Rennen – wähl erst dein Auto`, 'warn'); return; }
    this.leaveAll();
    this.events.startRace(ev, null, { mp: e });
    this.hud.toast(`👥 ${name} startet „${ev.name}“ – alle fahren mit!`, 'info');
  }

  // ---------------------------------------------------------------- USB-Lenkrad einrichten (Lenkachse, Pedale, Knöpfe)
  findWheelPad() {
    const pads = [...(navigator.getGamepads ? navigator.getGamepads() : [])].filter(Boolean);
    return pads.find(p => isWheelId(p.id, this.settings.wheel)) || pads.find(p => p.mapping !== 'standard') || pads[0] || null;
  }
  startWheelCal() {
    this.wc = { step: 'find', pad: -1, id: '', res: {}, used: new Set(), hat: new Set() };
    this.renderWheelCal();
    // eigener 30-ms-Takt: Anschläge und Pedalwege nicht verpassen, auch wenn das Bild ruckelt
    clearInterval(this.wcTimer);
    this.wcTimer = setInterval(() => this.tickWheelCal(0.03), 30);
    $('wc-next').onclick = e => { e.preventDefault(); this.audio.play('ui'); this.wcNext(); };
    $('wc-skip').onclick = e => { e.preventDefault(); this.audio.play('ui'); this.wcNext(true); };
  }
  wcRead(p) { return { a: [...p.axes], b: p.buttons.map(b => b.value || (b.pressed ? 1 : 0)) }; }
  wcGo(step, p) {
    const w = this.wc;
    w.step = step; w.base = p ? this.wcRead(p) : null; w.min = []; w.max = []; w.lock = null; w.still = 0; w.last = null; w.ready = false;
    this.renderWheelCal();
  }
  wcNext(skip) {
    const w = this.wc, s = this.settings;
    if (!w) return;
    const order = ['steer', 'gas', 'brake', 'nitro', 'hand', 'done'];
    if (w.step === 'steer') {
      if (!w.ready) { if (!skip) this.hud.toast('Erst das Lenkrad ganz nach links und rechts drehen', 'warn'); return; }
      let bi = -1, br = 0;
      for (let i = 0; i < w.max.length; i++) if (!w.hat.has(i) && w.max[i] - w.min[i] > br) { br = w.max[i] - w.min[i]; bi = i; }
      w.res.steer = { i: bi, c: +((w.max[bi] + w.min[bi]) / 2).toFixed(3), r: +((w.max[bi] - w.min[bi]) / 2).toFixed(3) };
      w.used.add('a' + bi);
    }
    if (w.step === 'done') {
      s.wheel = { id: w.id, ...w.res };
      this.saveSettings(); this.applyControlMode();
      this.hud.toast('🏎 Lenkrad eingerichtet – viel Spaß!', 'info');
      this.input.wheelUsed = true; this.input.padUsed = true;
      this.showScreen('settings');
      return;
    }
    if (w.step === 'find') return;
    const p = navigator.getGamepads()[w.pad];
    this.wcGo(order[order.indexOf(w.step) + 1], p);
  }
  tickWheelCal(dt) {
    const w = this.wc;
    if (this.screen !== 'wheelcal' || !w) { clearInterval(this.wcTimer); this.wc = null; this.input.calibrating = false; return; }
    if (this.input.took('Enter') || this.input.took('NumpadEnter')) this.wcNext();
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    if (w.step === 'find') {
      const q = this.findWheelPad();
      if (q && (q.axes.some(v => Math.abs(v) > 0.02 && v < 1.05) || q.buttons.some(b => b.pressed))) { w.pad = q.index; w.id = q.id; this.wcGo('steer', q); }
      return;
    }
    const p = pads[w.pad];
    if (!p || p.id !== w.id) { this.wcGo('find'); return; }
    const cur = this.wcRead(p), meter = $('wc-meter'), live = $('wc-live');
    for (let i = 0; i < cur.a.length; i++) if (cur.a[i] > 1.05) w.hat.add(i); // Steuerkreuz-Achse in Ruhe
    if (w.step === 'steer') {
      let bi = -1, br = 0;
      for (let i = 0; i < cur.a.length; i++) {
        if (w.hat.has(i)) continue;
        w.min[i] = Math.min(w.min[i] ?? cur.a[i], cur.a[i]); w.max[i] = Math.max(w.max[i] ?? cur.a[i], cur.a[i]);
        if (w.max[i] - w.min[i] > br) { br = w.max[i] - w.min[i]; bi = i; }
      }
      w.ready = br > 1.1;
      const v = bi >= 0 ? cur.a[bi] : 0;
      meter.style.left = (50 + Math.min(0, v) * 50) + '%'; meter.style.width = Math.abs(v) * 50 + '%';
      live.textContent = bi >= 0 && br > 0.1 ? `Achse ${bi}: ${v.toFixed(2)} · Weg ${Math.round(br / 2 * 100)} %` + (w.ready ? ' ✓' : '') : 'Warte auf Drehung …';
      $('wc-next').disabled = !w.ready;
      return;
    }
    if (w.step === 'gas' || w.step === 'brake') {
      // stärkste Änderung gegenüber dem Start: Achse (Pedal) oder analoger Knopf
      let best = null;
      for (let i = 0; i < cur.a.length; i++) {
        if (w.hat.has(i) || w.used.has('a' + i)) continue;
        w.min[i] = Math.min(w.min[i] ?? cur.a[i], cur.a[i]); w.max[i] = Math.max(w.max[i] ?? cur.a[i], cur.a[i]);
        const span = w.max[i] - w.min[i];
        if (!best || span > best.span) best = { k: 'a', i, span };
      }
      for (let i = 0; i < cur.b.length; i++) {
        if (w.used.has('b' + i)) continue;
        const span = Math.max(0, cur.b[i] - (w.base.b[i] || 0));
        if (span > 0.5 && (!best || span > best.span)) best = { k: 'b', i, span };
      }
      if (!w.lock && best && best.span > 0.6) {
        if (best.k === 'b') w.lock = { k: 'b', i: best.i };
        else { const i = best.i, b0 = w.base.a[i] ?? 0; const full = Math.abs(w.max[i] - b0) >= Math.abs(w.min[i] - b0) ? w.max[i] : w.min[i]; w.lock = { k: 'a', i, full, dir: Math.sign(full - b0) || 1 }; }
      }
      const L = w.lock;
      if (L && L.k === 'a') {
        const v = cur.a[L.i];
        if ((v - L.full) * L.dir > 0) L.full = v; // weiter durchgetreten
        const span = Math.max(1e-3, w.max[L.i] - w.min[L.i]), f = Math.abs(v - L.full) / span;
        w.still = w.last !== null && Math.abs(v - w.last) < 0.01 ? w.still + dt : 0; w.last = v;
        meter.style.left = '0'; meter.style.width = (1 - f) * 100 + '%';
        live.textContent = `Achse ${L.i} erkannt · ${Math.round((1 - f) * 100)} %`;
        if (f > 0.6 && w.still > 0.3) { // losgelassen und ruhig → Ruhelage merken
          w.res[w.step] = { k: 'a', i: L.i, rest: +v.toFixed(3), full: +L.full.toFixed(3) }; w.used.add('a' + L.i); this.audio.play('cp'); this.wcNext();
        }
      } else if (L && L.k === 'b') {
        const v = cur.b[L.i];
        meter.style.left = '0'; meter.style.width = v * 100 + '%';
        live.textContent = `Pedal als Knopf ${L.i} erkannt`;
        if (v < 0.1) { w.res[w.step] = { k: 'b', i: L.i }; w.used.add('b' + L.i); this.audio.play('cp'); this.wcNext(); }
      } else { meter.style.width = '0'; live.textContent = 'Warte auf das Pedal …'; }
      return;
    }
    if (w.step === 'nitro' || w.step === 'hand') {
      const i = cur.b.findIndex((v, k) => v > 0.5 && (w.base.b[k] || 0) < 0.5 && !w.used.has('b' + k));
      if (w.lock === null && i >= 0) { w.lock = { i }; live.textContent = `Knopf ${i}`; }
      if (w.lock && cur.b[w.lock.i] < 0.3) { w.res[w.step] = w.lock.i; w.used.add('b' + w.lock.i); this.audio.play('cp'); this.wcNext(); }
    }
  }
  renderWheelCal() {
    const w = this.wc, T = {
      find: 'Lenkrad per USB anschließen und einmal am Lenkrad drehen oder ein Pedal drücken – der Browser meldet es erst danach.',
      steer: '1/5 · Dreh das Lenkrad ganz nach links und ganz nach rechts (bis zum Anschlag), dann zurück zur Mitte.',
      gas: '2/5 · Gaspedal einmal ganz durchtreten und wieder loslassen.',
      brake: '3/5 · Bremspedal einmal ganz durchtreten und wieder loslassen.',
      nitro: '4/5 · Drück den Knopf oder die Schaltwippe für Nitro.',
      hand: '5/5 · Drück den Knopf oder die Schaltwippe für die Handbremse.',
      done: '✓ Fertig! Gas, Bremse, Lenkung und Knöpfe sind zugeordnet.',
    };
    $('wc-step').textContent = T[w.step];
    $('wc-dev').textContent = w.id ? '🏎 ' + w.id.replace(/\s*\(.*\)\s*$/, '').slice(0, 60) : 'Kein Lenkrad gefunden';
    $('wc-next').hidden = w.step === 'find' || w.step === 'gas' || w.step === 'brake' || w.step === 'nitro' || w.step === 'hand';
    $('wc-next').disabled = w.step === 'steer' && !w.ready;
    $('wc-next').textContent = w.step === 'done' ? 'Speichern ✓' : 'Weiter ▸';
    $('wc-skip').hidden = !['gas', 'brake', 'nitro', 'hand'].includes(w.step);
    document.querySelector('.wc-bar').classList.toggle('center', w.step === 'steer');
    $('wc-meter').style.width = '0'; $('wc-live').textContent = '';
  }

  startDriving() {
    if (this.challenge) { this.showChallenge(); return; }
    if (this.net.room) this.spawnAtFestival();
    this.setState('free');
    this.eco.loginBonus();
    if (this.silvester.on && !this.silvester.gruss) { this.silvester.gruss = true; setTimeout(() => this.hud.toast(this.silvester.date.getMonth() === 0 ? '🎆 Frohes neues Jahr! Nachts steigt über dem Festival das große Feuerwerk' : '🎆 Silvester! Nachts steigt über dem Festival das große Feuerwerk – um Mitternacht das Finale', 'info'), 9000); }
    this.camYaw = this.car.yaw;
    if (!this.save.welcomed) {
      this.save.welcomed = true; this.saveGame();
      setTimeout(() => this.hud.banner('Willkommen beim Nova Festival!', 'Sonnenküste', null, 'Fahr zu den Lichtsäulen – dort warten Events.'), 600);
    }
  }

  // ---------------------------------------------------------------- Startauto wählen
  renderStarter() {
    const box = $('starter-cars'); box.innerHTML = '';
    for (const id of ['kestrel', 'tundra', 'velora']) {
      const s = this.carSpec(id), st = carStats(s, {}), r = rating(st), cl = carClass(r);
      const card = document.createElement('button');
      card.className = 'starter-card';
      card.innerHTML = `<div class="cls" style="background:${CLASS_COLORS[cl]}">${cl} ${r}</div><div class="mk"></div><div class="nm"></div><div class="ds"></div>`;
      card.querySelector('.mk').textContent = s.maker;
      card.querySelector('.nm').textContent = s.name;
      card.querySelector('.ds').textContent = { kestrel: 'Wendig & sparsam – der Allrounder', tundra: 'Allrad-Gelände-Monster – überall zu Hause', velora: 'Leichter Hecktriebler – zum Driften geboren' }[id];
      card.addEventListener('click', () => {
        this.audio.play('buy');
        this.save.owned[id] = { up: {}, color: s.colors[0] };
        this.save.current = id;
        this.saveGame();
        this.setPlayerCar(id);
        this.spawnAtFestival();
        this.startDriving();
      });
      box.appendChild(card);
    }
  }

  // ---------------------------------------------------------------- Garage
  openGarage() {
    this.state = 'garage';
    this.garageSel = this.save.current || CARS[0].id;
    this.garageCam = 0;
    this.renderGarage();
  }
  renderGarage() {
    const sel = this.garageSel, spec = this.carSpec(sel), own = this.save.owned[sel];
    // Liste
    const list = $('g-list'); list.innerHTML = '';
    for (const c of [...CARS].sort((a, b) => a.price - b.price)) {
      const o = this.save.owned[c.id];
      const r = rating(carStats(c, o ? o.up : {})), cl = carClass(r);
      const b = document.createElement('button');
      b.className = 'g-card' + (c.id === sel ? ' sel' : '') + (o ? ' owned' : '');
      b.innerHTML = `<span class="cls" style="background:${CLASS_COLORS[cl]}">${cl} ${r}</span><span class="mk"></span><span class="nm"></span><span class="pr"></span>`;
      b.querySelector('.mk').textContent = c.maker; b.querySelector('.nm').textContent = c.name;
      const lockLv = !o && carLevel(c) > this.level().level ? carLevel(c) : 0;
      b.querySelector('.pr').textContent = o ? (c.id === this.save.current ? '✓ Aktiv' : 'Im Besitz') : lockLv ? `🔒 ab Level ${lockLv}` : fmtNum(c.price) + ' CR';
      b.addEventListener('click', () => { this.audio.play('ui'); this.garageSel = c.id; this.previewCar(c.id); this.renderGarage(); });
      list.appendChild(b);
      if (c.id === sel) requestAnimationFrame(() => b.scrollIntoView({ block: 'nearest', inline: 'center' }));
    }
    // Werte
    const st = carStats(spec, own ? own.up : {}), r = rating(st), cl = carClass(r);
    $('g-name').textContent = `${spec.maker} ${spec.name}`;
    $('g-class').textContent = `${cl} ${r}`; $('g-class').style.background = CLASS_COLORS[cl];
    $('g-drive').textContent = { FWD: 'Frontantrieb', RWD: 'Heckantrieb', AWD: 'Allrad' }[spec.drive];
    const bars = [['Spitze', st.top / 360, Math.round(st.top) + ' km/h'], ['Beschl.', st.accel / 18, ''], ['Haftung', (st.grip - 0.8) / 0.65, ''], ['Lenkung', (st.handling - 0.8) / 0.55, ''], ['Gelände', st.offroad, '']];
    $('g-stats').innerHTML = bars.map(([n, v, t]) => `<div class="stat"><span>${n}</span><div class="bar"><i style="width:${clamp(v, 0.04, 1) * 100}%"></i></div><b>${t}</b></div>`).join('');
    // Upgrades / Kaufen
    const up = $('g-up'); up.innerHTML = '';
    if (own) {
      for (const u of UPGRADES) {
        const lv = own.up[u.key] || 0;
        const b = document.createElement('button');
        b.className = 'g-upg';
        const cost = lv >= 3 ? 0 : upgradeCost(spec, u, lv);
        b.innerHTML = `<span class="un">${u.name}</span><span class="dots">${[0, 1, 2].map(i => `<i class="${i < lv ? 'on' : ''}"></i>`).join('')}</span><span class="uc">${lv >= 3 ? 'MAX' : fmtNum(cost) + ' CR'}</span>`;
        b.disabled = lv >= 3 || this.save.credits < cost;
        b.title = u.desc;
        b.addEventListener('click', () => {
          if (lv >= 3 || this.save.credits < cost) return;
          this.save.credits -= cost; own.up[u.key] = lv + 1;
          this.audio.play('buy'); this.saveGame(); this.hud.money();
          if (sel === this.save.current) this.car.setStats(carStats(spec, own.up));
          this.renderGarage();
        });
        up.appendChild(b);
      }
    }
    const cols = $('g-colors'); cols.innerHTML = '';
    for (const col of spec.colors) {
      const b = document.createElement('button');
      b.className = 'swatch' + (own && own.color === col ? ' sel' : ''); b.style.background = col;
      b.addEventListener('click', () => {
        this.audio.play('ui');
        if (own) { own.color = col; this.saveGame(); }
        if (this.previewModel && this.previewModel.userData.paintMat) this.previewModel.userData.paintMat.color.set(col);
        this.renderGarage();
      });
      cols.appendChild(b);
    }
    // Lackiererei: eigene Farbe (Farbwähler) und Design – nur für eigene Autos, sofort in der Vorschau
    const paintTo = c => { if (this.previewModel && this.previewModel.userData.paintMat) this.previewModel.userData.paintMat.color.set(c); };
    if (own) {
      const cb = document.createElement('label'); cb.className = 'swatch custom' + (spec.colors.includes(own.color) ? '' : ' sel'); cb.title = 'Eigene Farbe';
      if (!spec.colors.includes(own.color)) cb.style.background = own.color;
      const ci = document.createElement('input'); ci.type = 'color'; ci.value = own.color || spec.colors[0];
      ci.addEventListener('input', () => { cb.style.background = ci.value; paintTo(ci.value); });
      ci.addEventListener('change', () => { own.color = ci.value; this.saveGame(); this.renderGarage(); });
      cb.appendChild(ci); cols.appendChild(cb);
    }
    $('g-paint').hidden = !own;
    if (own) {
      const L = own.livery || { p: 'none', c2: '#ffffff', n: Math.floor(Math.random() * 98) + 1 }, box = $('g-liv');
      box.innerHTML = '';
      const setL = (patch, save = true) => { own.livery = { ...L, ...patch }; Object.assign(L, patch); applyLivery(this.previewModel, own.livery); if (save) this.saveGame(); };
      for (const [k, name] of LIVERIES) {
        const b = document.createElement('button'); b.textContent = name; b.className = L.p === k ? 'sel' : '';
        b.onclick = () => { this.audio.play('ui'); setL({ p: k }); this.renderGarage(); };
        box.appendChild(b);
      }
      $('g-c2l').hidden = L.p === 'none' || L.p === 'nummer';
      $('g-numl').hidden = !(L.p === 'nummer' || L.p === 'rennen');
      const c2 = $('g-c2'); c2.value = L.c2 || '#ffffff';
      c2.oninput = () => setL({ c2: c2.value }, false); c2.onchange = () => setL({ c2: c2.value });
      const nu = $('g-num'); nu.value = L.n ?? 7;
      nu.oninput = () => { const v = Math.max(0, Math.min(99, parseInt(nu.value, 10) || 0)); setL({ n: v }); };
      // Felgen, Scheibentönung, Heckspoiler
      const M = own.mods || {}, setM = patch => { own.mods = { ...M, ...patch }; Object.assign(M, patch); applyMods(this.previewModel, own.mods); this.saveGame(); this.audio.play('ui'); this.renderGarage(); };
      const row = (id, list, key, dot) => {
        const box = $(id); box.innerHTML = '';
        for (const [k, name, col] of list) {
          const b = document.createElement('button'); b.className = (M[key] || list[0][0]) === k ? 'sel' : '';
          b.innerHTML = dot ? `<i class="dot" style="background:${col || '#c4c8d0'}"></i>` : '';
          b.append(name); b.onclick = () => setM({ [key]: k });
          box.appendChild(b);
        }
      };
      row('g-rims', RIMS, 'rim', true); row('g-tint', TINTS, 'tint'); row('g-wing', WINGS, 'wing');
    }
    const act = $('g-action');
    if (!own) {
      const need = carLevel(spec), lv = this.level().level;
      act.textContent = need > lv ? `🔒 Ab Festival-Level ${need} · ${fmtNum(spec.price)} CR (du: Level ${lv})` : `Kaufen · ${fmtNum(spec.price)} CR`;
      act.disabled = need > lv || this.save.credits < spec.price;
      act.onclick = () => {
        if (need > this.level().level || this.save.credits < spec.price) return;
        this.save.credits -= spec.price;
        this.save.owned[sel] = { up: {}, color: this.previewColor || spec.colors[0] };
        this.audio.play('buy'); this.saveGame(); this.hud.money();
        this.renderGarage();
      };
    } else if (sel !== this.save.current) {
      act.textContent = 'Dieses Auto fahren'; act.disabled = false;
      act.onclick = () => { this.save.current = sel; this.saveGame(); this.audio.play('ui'); this.renderGarage(); };
    } else { act.textContent = '✓ Dein aktuelles Auto'; act.disabled = true; act.onclick = null; }
    $('g-credits').textContent = fmtNum(this.save.credits) + ' CR';
    const sell = $('g-sell');
    sell.hidden = !own || sel === this.save.current;
    if (!sell.hidden) sell.textContent = `Verkaufen · ${fmtNum(this.eco.sellValue(sel))} CR`;
    if (!this.previewModel || this.previewId !== sel) this.previewCar(sel);
  }
  previewCar(id) {
    const spec = this.carSpec(id), own = this.save.owned[id];
    if (this.previewModel) { if (this.reflModel === this.previewModel) this.reflModel = null; disposeCar(this.previewModel); }
    this.previewColor = (own && own.color) || spec.colors[0];
    this.previewModel = buildCar(spec, this.previewColor);
    if (own && own.livery) applyLivery(this.previewModel, own.livery);
    if (own && own.mods) applyMods(this.previewModel, own.mods);
    this.applyReflections(this.previewModel);
    this.previewId = id;
    const p = this.garagePos();
    this.previewModel.position.set(p.x, p.y, p.z);
    this.scene.add(this.previewModel);
    this.carModel.visible = false;
  }
  garagePos() {
    const x = FESTIVAL.x - 30, z = FESTIVAL.z + 10;
    return { x, z, y: this.world.heightAt(x, z) };
  }
  closeGarage() {
    if (this.previewModel) { if (this.reflModel === this.previewModel) this.reflModel = null; disposeCar(this.previewModel); this.previewModel = null; this.previewId = null; }
    this.carModel.visible = true;
    const x = this.car.pos.x, z = this.car.pos.z, yaw = this.car.yaw, changed = this.carModel.userData.carId !== this.save.current;
    this.setPlayerCar(this.save.current);
    if (changed) this.car.reset(x, z, yaw);
  }

  // ---------------------------------------------------------------- Karte
  openMap() {
    if (this.state !== 'paused') { this.prevState = this.state === 'title' ? 'free' : this.state; }
    const cv = $('map-canvas');
    const draw = () => {
      const W = cv.clientWidth, H = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
      cv.width = W * dpr; cv.height = H * dpr;
      const g = cv.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = '#123a57'; g.fillRect(0, 0, W, H);
      const S = Math.min(W, H) * 1.18;
      const ox = (W - S) / 2, oy = (H - S) / 2;
      g.drawImage(this.mapImg, ox, oy, S, S);
      const P = (x, z) => [ox + (x + HALF) / (2 * HALF) * S, oy + (z + HALF) / (2 * HALF) * S];
      this.mapHits = [];
      for (const ev of this.events.list) {
        const [x, y] = P(ev.type === 'jump' ? ev.ax : ev.x, ev.type === 'jump' ? ev.az : ev.z);
        const r = ev.type === 'race' ? 11 : 8;
        g.fillStyle = EVENT_COLORS[ev.type]; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
        g.strokeStyle = '#fff'; g.lineWidth = 2.5; g.stroke();
        g.fillStyle = '#fff'; g.font = `${r}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText({ race: '🏁', trap: '📷', drift: '〰', jump: '⚠', speed: '⏱' }[ev.type], x, y + 1);
        const st = this.save.stars[ev.id] || 0;
        if (st) { g.fillStyle = '#ffd23f'; g.font = '700 10px sans-serif'; g.fillText('★'.repeat(st), x, y + r + 8); }
        this.mapHits.push({ ev, x, y });
      }
      // Aussichtspunkte: unentdeckt = hohles Auge, entdeckt = gefülltes
      for (const v of this.events.views || []) {
        const [x, y] = P(v.x, v.z);
        g.fillStyle = v.found ? '#f2f6ff' : 'rgba(20,24,40,.75)'; g.beginPath(); g.arc(x, y, 7, 0, 7); g.fill();
        g.strokeStyle = '#f2f6ff'; g.lineWidth = 2; g.stroke();
        g.fillStyle = v.found ? '#223' : '#f2f6ff'; g.font = '700 9px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('👁', x, y + 1);
      }
      // Scheunenfunde: gefunden = Scheune, gehört (Gerücht) = Fragezeichen
      for (const f of this.events.barns) {
        if (!f.found && !f.hinted) continue;
        const [x, y] = P(f.x, f.z);
        g.fillStyle = f.found ? '#8a5a3c' : 'rgba(255,210,63,.85)'; g.beginPath(); g.arc(x, y, 8, 0, 7); g.fill();
        g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke();
        g.fillStyle = '#fff'; g.font = '700 10px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(f.found ? '✓' : '?', x, y + 1);
      }
      if (this.nav) {
        g.strokeStyle = '#1fe0ff'; g.lineWidth = 4; g.lineJoin = 'round'; g.beginPath();
        this.nav.r.pts.forEach((p, i) => { const [x, y] = P(p.x, p.z); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke();
      }
      if (this.waypoint) { const [x, y] = P(this.waypoint.x, this.waypoint.z); g.strokeStyle = '#ffd23f'; g.lineWidth = 3; g.beginPath(); g.arc(x, y, 16, 0, 7); g.stroke(); }
      const [px, py] = P(this.car.pos.x, this.car.pos.z);
      g.save(); g.translate(px, py); g.rotate(-this.car.yaw + Math.PI);
      g.fillStyle = '#fff'; g.strokeStyle = '#7a6bff'; g.lineWidth = 3;
      g.beginPath(); g.moveTo(0, -12); g.lineTo(9, 10); g.lineTo(0, 5); g.lineTo(-9, 10); g.closePath(); g.fill(); g.stroke();
      g.restore();
      $('map-posters').textContent = `Plakate ${this.save.posters.length}/20 · Sterne ${Object.values(this.save.stars).reduce((a, b) => a + b, 0)}/${this.events.list.length * 3}`;
    };
    this.drawMap = draw;
    requestAnimationFrame(draw);
    $('map-info').hidden = true;
    if (!cv._bound) {
      cv._bound = true;
      cv.addEventListener('click', e => {
        const { x, y } = localPoint(e, cv);
        let best = null, bd = 30;
        for (const h of this.mapHits || []) { const d = Math.hypot(h.x - x, h.y - y); if (d < bd) { bd = d; best = h.ev; } }
        if (best) this.mapSelect(best); else $('map-info').hidden = true;
      });
    }
  }
  mapSelect(ev) {
    this.audio.play('ui');
    const box = $('map-info'); box.hidden = false;
    $('mi-type').textContent = TYPE_NAMES[ev.type]; $('mi-type').style.background = EVENT_COLORS[ev.type];
    $('mi-name').textContent = ev.name;
    const best = this.save.best[ev.id], st = this.save.stars[ev.id] || 0;
    let info = '';
    if (ev.type === 'race') info = `${ev.sprint ? 'Sprint' : ev.laps + ' Runden'} · ${((ev.sprint ? (ev.to - ev.at) : ev.laps) * ev.path.length / 1000).toFixed(1)} km${best ? ' · Bestzeit ' + fmtTime(best) : ''}`;
    if (ev.type === 'trap') info = `Ziel: ${ev.stars.join(' / ')} km/h${best ? ' · Rekord ' + best + ' km/h' : ''}`;
    if (ev.type === 'drift') info = `Ziel: ${ev.stars.map(fmtNum).join(' / ')} Punkte${best ? ' · Rekord ' + fmtNum(best) : ''}`;
    if (ev.type === 'jump') info = `Ziel: ${ev.stars.join(' / ')} m${best ? ' · Rekord ' + best + ' m' : ''}`;
    if (ev.type === 'chase') info = `Halte durch: ${ev.stars.join(' / ')} s${best ? ' · Rekord ' + best + ' s' : ''}`;
    if (ev.type === 'speed') info = `Schnitt: ${ev.stars.join(' / ')} km/h · ${((ev.to - ev.at) * ev.path.length / 1000).toFixed(1)} km${best ? ' · Rekord ' + best + ' km/h' : ''}`;
    $('mi-info').textContent = info;
    $('mi-stars').textContent = '★★★'.slice(0, st) + '☆☆☆'.slice(0, 3 - st);
    $('mi-travel').onclick = () => {
      this.audio.play('ui');
      if (!this.save.current) return;
      let x = ev.x, z = ev.z, yaw = ev.yaw;
      if (ev.type !== 'jump') {
        const back = ev.type === 'trap' ? 250 : ev.type === 'drift' || ev.type === 'speed' ? 60 : 20;
        const p = ev.path.at(ev.s - back, P); x = p.x; z = p.z; yaw = Math.atan2(p.tx, p.tz);
      }
      if (ev.type === 'jump') { x = ev.x - Math.sin(ev.yaw) * 110; z = ev.z - Math.cos(ev.yaw) * 110; }
      this.teleport(x, z, yaw);
      if (this.nav) this.clearNav();
      if (this.backTo === 'title') { this.backTo = 'game'; this.startDriving(); }
      else this.setState('free');
      this.last = performance.now();
    };
    $('mi-way').onclick = () => {
      this.audio.play('ui');
      this.setNav(ev.type === 'jump' ? ev.ax : ev.x, ev.type === 'jump' ? ev.az : ev.z, ev.name);
      this.drawMap();
    };
  }

  // ---------------------------------------------------------------- Einstellungen
  openSettings() {
    const s = this.settings;
    const seg = (id, val, fn) => {
      for (const b of $(id).querySelectorAll('button')) {
        b.classList.toggle('sel', b.dataset.v === String(val));
        b.onclick = () => { this.audio.play('ui'); fn(b.dataset.v); this.saveSettings(); this.openSettings(); };
      }
    };
    seg('s-quality', s.quality, v => { s.quality = v; if (v === 'auto') delete s.autoLevel; this.hud.toast('Grafik: wird beim nächsten Start aktiv', 'info'); });
    $('s-quality').querySelector('[data-v="auto"]').textContent = 'Auto' + (this.autoQ ? ` (${['Niedrig', 'Mittel', 'Hoch', 'Ultra', 'Hyper'][this.quality]})` : '');
    seg('s-control', s.control, async v => {
      s.control = v;
      if (v === 'tilt') { const ok = await this.input.enableTilt(); if (!ok) { s.control = 'buttons'; this.hud.toast('Neigungssensor nicht verfügbar', 'warn'); } }
      this.applyControlMode();
    });
    seg('s-autogas', s.autoGas ? '1' : '0', v => { s.autoGas = v === '1'; this.applyControlMode(); });
    seg('s-diff', s.difficulty, v => { s.difficulty = +v; });
    seg('s-time', s.time, v => { s.time = v; if (v !== 'dyn') this.scenery.setTime(TIME_FIXED[v]); });
    seg('s-voice', s.voice ? '1' : '0', v => { s.voice = v === '1'; if (s.voice) say('Navi-Stimme an'); });
    seg('s-weather', s.weather, v => { s.weather = v; this.weather.t = 0; });
    seg('s-season', s.season, v => { s.season = v; this.applySeason(); });
    $('s-seasonl').textContent = `Jahreszeit (Automatisch = ${SEASON_NAMES[seasonOfDate()]})`;
    seg('s-station', s.station, v => { s.station = +v; this.audio.setStation(s.station); });
    seg('s-tiltinv', s.tiltInvert ? '1' : '0', v => { s.tiltInvert = v === '1'; this.applyControlMode(); });
    seg('s-ctl', s.ctl, v => { s.ctl = +v; this.resize(); });
    seg('s-hd', s.hd, v => { s.hd = v; this.hud.toast('HD-Texturen: wird beim nächsten Start aktiv', 'info'); });
    seg('s-device', s.device, v => { s.device = v; this.applyControlMode(); this.resize(); this.hud.toast(this.pc ? 'PC-Modus: Tastatur, Maus & Gamepad' : 'Handy-Modus: Touch-Steuerung', 'info'); });
    seg('s-haptic', s.haptic ? '1' : '0', v => { s.haptic = v === '1'; this.applyControlMode(); });
    seg('s-wheelgain', s.wheelGain || 2, v => { s.wheelGain = +v; this.applyControlMode(); });
    seg('s-line', s.line || 'voll', v => { s.line = v; });
    seg('s-assist', s.brakeAssist || 'auto', v => { s.brakeAssist = v; });
    seg('s-fps', s.showFps ? '1' : '0', v => { s.showFps = v === '1'; $('fps').hidden = !s.showFps; });
    $('s-wheelcal').onclick = () => { this.audio.play('ui'); this.showScreen('wheelcal'); };
    const wp = this.findWheelPad();
    $('s-wheelinfo').textContent = s.wheel ? '✓ eingerichtet' + (wp && wp.id !== s.wheel.id ? ' (anderes Gerät angeschlossen)' : '') : wp ? 'erkannt – bitte einrichten' : 'nicht eingerichtet';
    $('s-calib').onclick = () => { this.input.calibrate(); this.audio.play('ui'); this.hud.toast(this.input.tiltOk ? 'Neigung: aktuelle Haltung ist jetzt geradeaus' : 'Erst „Lenkung: Neigen“ wählen', 'info'); };
    const sens = $('s-sens');
    sens.value = s.sens;
    sens.oninput = () => { s.sens = +sens.value; this.applyControlMode(); this.saveSettings(); };
    $('s-export').onclick = () => {
      const code = btoa(unescape(encodeURIComponent(JSON.stringify({ v: 1, save: this.save, settings: this.settings }))));
      $('s-codebox').hidden = false; $('s-code').value = code; $('s-apply').hidden = true; $('s-copy').hidden = false;
      $('s-codehint').textContent = 'Dein Spielstand als Code – kopieren und gut aufheben (z. B. in Notizen).';
    };
    $('s-import').onclick = () => {
      $('s-codebox').hidden = false; $('s-code').value = ''; $('s-apply').hidden = false; $('s-copy').hidden = true;
      $('s-codehint').textContent = 'Gesicherten Code hier einfügen und „Spielstand laden“ tippen.';
      $('s-code').focus();
    };
    $('s-copy').onclick = () => { const t = $('s-code'); t.select(); (navigator.clipboard ? navigator.clipboard.writeText(t.value) : Promise.reject()).then(() => this.hud.toast('Code kopiert', 'info'), () => document.execCommand && document.execCommand('copy')); };
    $('s-apply').onclick = () => {
      try {
        const d = JSON.parse(decodeURIComponent(escape(atob($('s-code').value.trim()))));
        if (!d || !d.save || typeof d.save.credits !== 'number') throw new Error('kaputt');
        store.set(SAVE_KEY, d.save); if (d.settings) store.set(SET_KEY, d.settings);
        location.reload();
      } catch { this.hud.toast('Der Code passt nicht – bitte vollständig einfügen', 'warn'); }
    };
    const sfx = $('s-sfx'), mus = $('s-music'), nm = $('s-name');
    sfx.value = s.sfx; mus.value = s.music; nm.value = s.name;
    sfx.oninput = () => { s.sfx = +sfx.value; this.audio.setVolumes(s.sfx, s.music); this.saveSettings(); };
    mus.oninput = () => { s.music = +mus.value; this.audio.setVolumes(s.sfx, s.music); this.saveSettings(); };
    nm.onchange = () => { s.name = nm.value.trim().slice(0, 16); this.saveSettings(); };
    $('s-reset').onclick = () => {
      if (!confirm('Wirklich alles löschen? Autos, Credits und Rekorde sind dann weg.')) return;
      try { for (const k of Object.keys(localStorage)) if (k.startsWith('novadrive-')) localStorage.removeItem(k); } catch {}
      location.reload();
    };
  }
  // Installieren-Knopf: am Handy immer (außer das Spiel läuft schon als App), am PC nur, wenn der Browser es anbietet
  updateInstallBtn() {
    const installed = matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches || navigator.standalone;
    const el = $('t-install'); if (!el) return;
    el.hidden = !!installed || globalThis.__NOVA_MODELS ? true : !(this.installEvt || this.mobile);
  }
  // PC-Modus: Tastatur/Maus/Gamepad, keine Touch-Tasten, Tastenhilfe. „Auto“ erkennt Maus vs. Touchscreen.
  get pc() {
    const d = this.settings.device;
    return d === 'pc' || (d === 'auto' && !this.mobile && !matchMedia('(pointer: coarse)').matches);
  }
  applyControlMode() {
    const s = this.settings;
    this.input.mode = s.control; this.input.autoGas = s.autoGas;
    this.input.sens = s.sens; this.input.tiltInvert = s.tiltInvert; this.input.haptic = s.haptic;
    this.input.wheelCfg = s.wheel; this.input.wheelGain = s.wheelGain || 2;
    if (this.car) this.car.sens = s.sens;
    document.body.dataset.control = s.control;
    document.body.dataset.autogas = s.autoGas ? '1' : '0';
    document.body.dataset.touch = this.pc ? '0' : (s.device === 'phone' || this.mobile || matchMedia('(pointer: coarse)').matches ? '1' : '0');
    document.body.dataset.pc = this.pc ? '1' : '0';
    this.renderKeyHelp();
  }
  renderKeyHelp() {
    const el = $('keys');
    if (!el) return;
    const pad = this.input.padUsed, wheel = pad && this.input.wheelUsed;
    const rows = wheel
      ? [['Lenkrad', 'Lenken'], ['Gaspedal', 'Gas'], ['Bremspedal', 'Bremse'], ['Wippe rechts', 'Nitro'], ['Wippe links', 'Handbremse'], ['Options', 'Pause'], ['Kreuz/A', 'Event starten'],
        ...(this.settings.wheel ? [] : [['Einstellungen', 'Pedale einrichten!']])]
      : pad
      ? [['RT', 'Gas'], ['LT', 'Bremse'], ['Stick', 'Lenken'], ['A', 'Handbremse'], ['B / RB', 'Nitro'], ['LB', 'Rückblick'], ['Y', 'Kamera'], ['Back', 'Karte'], ['X', 'Event starten'], ['↓ halten', 'Zurückspulen'], ['Start', 'Pause']]
      : [['W ↑', 'Gas'], ['S ↓', 'Bremse'], ['A D ← →', 'Lenken'], ['Leertaste', 'Handbremse'], ['Shift', 'Nitro'], ['X', 'Rückblick'], ['C', 'Kamera'],
        ['Maus ziehen', 'Umsehen'], ['Mausrad', 'Zoom'], ['Enter', 'Event starten'], ['M', 'Karte'], ['N', 'Navi zum Rennen'], ['G', 'Fotomodus'],
        ['Q / ⌫ halten', 'Zurückspulen'], ['R', 'Zurücksetzen'], ['T', 'Radio'], ['F', 'Vollbild'], ['Esc', 'Pause']];
    el.innerHTML = `<div class="k-head">${wheel ? '🏎 Lenkrad' : pad ? '🎮 Gamepad' : '⌨️ Tastatur'} <span>H blendet aus</span></div>` +
      rows.map(([k, t]) => `<div class="k-row"><kbd>${k}</kbd><span>${t}</span></div>`).join('');
    this._padShown = pad;
    el.classList.toggle('min', !this.settings.keyHelp);
  }
  // ---------------------------------------------------------------- Navigation
  setNav(x, z, label) {
    const c = this.car.pos, r = this.graph.route(c.x, c.z, x, z);
    if (!r) { this.hud.toast('Keine Route gefunden', 'warn'); return; }
    this.nav = { tx: x, tz: z, label, r, idx: 0, off: 0, said: {}, t: 0 };
    this.waypoint = { x, z };
    $('nav').hidden = false; document.body.classList.add('navon');
    this.hud.toast(`🧭 Route zu ${label}: ${fmtDist(r.length)}`, 'info');
    if (this.settings.voice) say(`Route zu ${label}. ${fmtDist(r.length).replace(',', ' Komma ')}.`);
    this.updateNav(0, true);
  }
  clearNav(manual) {
    this.nav = null; this.waypoint = null;
    $('nav').hidden = true; document.body.classList.remove('navon');
    this.ribbon.hide();
    if (manual) this.hud.toast('Navigation beendet', 'info');
  }
  navToNextRace() {
    const c = this.car.pos;
    const list = this.events.list.filter(e => e.type === 'race');
    list.sort((a, b) => ((this.save.stars[a.id] || 0) - (this.save.stars[b.id] || 0)) * 3000 + Math.hypot(a.x - c.x, a.z - c.z) - Math.hypot(b.x - c.x, b.z - c.z));
    const ev = list[0];
    if (ev) this.setNav(ev.x, ev.z, ev.name);
  }
  updateNav(dt, force) {
    const race = this.events.race, car = this.car;
    this.ribbon.tick(this.time, race ? 0.75 : 0.9);
    // Im Rennen: Spur zeigt die Strecke voraus
    if (race) {
      $('nav').hidden = true;
      // Ideallinie „Voll“ zeigt die Strecke schon → kein zweites Band; sonst Streckenband hellblau (gelb = „Gas weg“)
      if (this.settings.line === 'voll' || this.cineMode) { this.ribbon.hide(); return; }
      if ((this.navT = (this.navT || 0) + dt) > 0.15 || force) {
        this.navT = 0;
        const pts = [];
        for (let s = 2; s < 230 && race.prog + s < race.total + 5; s += 2.5) { const p = race.path.at(race.pS + s, {}); pts.push({ x: p.x, z: p.z }); }
        this.ribbon.set(pts, 0x7fd8ff);
      }
      return;
    }
    const n = this.nav;
    if (!n) { this.ribbon.hide(); return; }
    $('nav').hidden = false;
    n.t += dt;
    if (n.t < 0.12 && !force) return;
    n.t = 0;
    const pts = n.r.pts, cum = n.r.cum;
    // Position auf der Route (lokal suchen)
    let bi = n.idx, bd = 1e9;
    for (let i = Math.max(0, n.idx - 10); i < Math.min(pts.length, n.idx + 60); i++) {
      const d = Math.hypot(pts[i].x - car.pos.x, pts[i].z - car.pos.z);
      if (d < bd) { bd = d; bi = i; }
    }
    n.idx = bi;
    const along = cum[bi], remain = n.r.length - along;
    // vom Weg abgekommen → neu berechnen
    if (bd > 45) { n.off += 0.12; if (n.off > 2) { this.hud.toast('Route wird neu berechnet', 'info'); if (this.settings.voice) say('Route wird neu berechnet.'); this.setNav(n.tx, n.tz, n.label); return; } }
    else n.off = 0;
    if (remain < 30 || Math.hypot(n.tx - car.pos.x, n.tz - car.pos.z) < 30) {
      if (this.settings.voice) say('Sie haben Ihr Ziel erreicht.');
      this.hud.toast('🏁 Ziel erreicht: ' + n.label, 'info');
      this.clearNav(); return;
    }
    const k = n.r.steps.findIndex(st => st.at > along + 4);
    const st = n.r.steps[k] || n.r.steps[n.r.steps.length - 1];
    const dNext = Math.max(0, st.at - along);
    $('nav-icon').textContent = TURN_ICON[st.turn];
    $('nav-dist').textContent = fmtDist(dNext);
    $('nav-text').textContent = turnText(st);
    const eta = remain / Math.max(12, Math.abs(car.vf));
    $('nav-total').innerHTML = `${fmtDist(remain)}<br>${Math.floor(eta / 60)}:${String(Math.round(eta % 60)).padStart(2, '0')} min`;
    // Ansagen bei 400 m, 150 m und kurz davor
    if (this.settings.voice) {
      for (const [b, lim] of [['far', 400], ['mid', 150], ['now', 35]]) {
        const key = k + b;
        if (dNext < lim && dNext > lim - 120 && !n.said[key]) {
          n.said[key] = 1;
          const txt = st.turn === 'ziel' ? `In ${Math.round(dNext / 10) * 10} Metern ist das Ziel.` : b === 'now' ? turnText(st).replace(' – ', ' auf die ') : `In ${Math.round(dNext / 50) * 50} Metern ${turnText(st).replace(' – ', ' auf die ')}.`;
          say(txt);
          break;
        }
      }
    }
    // Pfeil-Spur: die nächsten ~260 m der Route
    const ahead = [];
    for (let i = bi; i < pts.length && cum[i] - along < 260; i++) ahead.push(pts[i]);
    this.ribbon.set(ahead, 0x1fe0ff);
  }

  // ---------------------------------------------------------------- Fotomodus
  openPhoto() {
    const car = this.car;
    this.photo = this.photo || { filter: 0 };
    Object.assign(this.photo, { yaw: car.yaw + Math.PI + 0.7, pitch: 0.22, dist: 7.5 });
    this.state = 'photo';
    this.showScreen('photo');
    this.audio.updateCar(car, { throttle: 0 }, false, this.carStyle);
    const z = $('ph-zoom'), h = $('ph-height'), t = $('ph-time');
    z.value = this.photo.dist; h.value = this.photo.pitch; t.value = this.scenery.time.toFixed(1);
    z.oninput = () => { this.photo.dist = +z.value; };
    h.oninput = () => { this.photo.pitch = +h.value; };
    t.oninput = () => { this.scenery.time = +t.value; if (this.settings.time === 'dyn') this.hud.toast('Tipp: In den Einstellungen „Tageszeit“ fest einstellen, sonst läuft die Zeit weiter', 'info'); };
    this.applyPhotoFilter();
    const sec = $('photo');
    if (!sec._bound) {
      sec._bound = true;
      const pts = new Map();
      let pinch0 = 0, dist0 = 0;
      sec.addEventListener('pointerdown', e => {
        if (e.target.closest('button, input, label')) return;
        pts.set(e.pointerId, logicalPoint(e));
        try { sec.setPointerCapture(e.pointerId); } catch {}
        if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); dist0 = this.photo.dist; }
      });
      sec.addEventListener('pointermove', e => {
        const p = pts.get(e.pointerId);
        if (!p) return;
        const q = logicalPoint(e);
        if (pts.size === 1) {
          this.photo.yaw -= (q.x - p.x) * 0.008;
          this.photo.pitch = clamp(this.photo.pitch + (q.y - p.y) * 0.005, -0.08, 1.25);
          $('ph-height').value = this.photo.pitch;
        }
        p.x = q.x; p.y = q.y;
        if (pts.size === 2 && pinch0) {
          const [a, b] = [...pts.values()];
          this.photo.dist = clamp(dist0 * pinch0 / Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), 2.8, 26);
          $('ph-zoom').value = this.photo.dist;
        }
      });
      const up = e => { pts.delete(e.pointerId); if (pts.size < 2) pinch0 = 0; };
      sec.addEventListener('pointerup', up); sec.addEventListener('pointercancel', up);
      sec.addEventListener('wheel', e => { this.photo.dist = clamp(this.photo.dist * (1 + e.deltaY * 0.001), 2.8, 26); $('ph-zoom').value = this.photo.dist; }, { passive: true });
    }
  }
  closePhoto() {
    $('c').style.filter = '';
    $('ph-vig').hidden = true;
    this.state = 'paused';
    this.showScreen('pause');
  }
  applyPhotoFilter() {
    const f = PHOTO_FILTERS[this.photo.filter];
    $('c').style.filter = f.css;
    $('ph-vig').hidden = !f.vig;
    $('ph-filter').textContent = 'Filter: ' + f.name;
  }
  updatePhotoCam() {
    const P = this.photo, c = this.car.pos, cam = this.camera;
    const tx = c.x, ty = c.y + 0.8, tz = c.z;
    let x = tx + Math.sin(P.yaw) * Math.cos(P.pitch) * P.dist, z = tz + Math.cos(P.yaw) * Math.cos(P.pitch) * P.dist;
    let y = ty + Math.sin(P.pitch) * P.dist;
    y = Math.max(y, this.world.heightAt(x, z) + 0.35);
    cam.position.set(x, y, z);
    cam.lookAt(tx, ty, tz);
    cam.fov = 50; cam.updateProjectionMatrix();
    this.syncCar(0.016);
  }
  takePhoto() {
    const f = PHOTO_FILTERS[this.photo.filter];
    this.draw();
    const src = this.renderer.domElement;
    const cv = document.createElement('canvas');
    cv.width = src.width; cv.height = src.height;
    const g = cv.getContext('2d');
    g.filter = f.css || 'none';
    g.drawImage(src, 0, 0);
    g.filter = 'none';
    if (f.vig) {
      const gr = g.createRadialGradient(cv.width / 2, cv.height / 2, Math.min(cv.width, cv.height) * 0.35, cv.width / 2, cv.height / 2, Math.max(cv.width, cv.height) * 0.7);
      gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.6)');
      g.fillStyle = gr; g.fillRect(0, 0, cv.width, cv.height);
    }
    const fs = Math.round(cv.height * 0.045);
    g.font = `italic 700 ${fs}px "Chakra Petch", system-ui, sans-serif`;
    g.textAlign = 'right'; g.shadowColor = 'rgba(0,0,0,.6)'; g.shadowBlur = fs * 0.3;
    g.fillStyle = '#ff3d7f'; g.fillText('NOVA', cv.width - fs * 0.6 - g.measureText(' DRIVE').width, cv.height - fs * 0.7);
    g.fillStyle = '#1fd1ff'; g.fillText(' DRIVE', cv.width - fs * 0.6, cv.height - fs * 0.7);
    this.audio.play('shutter');
    const fl = $('ph-flash'); fl.classList.remove('on'); void fl.offsetWidth; fl.classList.add('on');
    cv.toBlob(blob => {
      if (!blob) { this.hud.toast('Foto ging nicht', 'warn'); return; }
      const file = new File([blob], `nova-drive-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.jpg`, { type: 'image/jpeg' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: 'Nova Drive' }).catch(() => {});
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob); a.download = file.name;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        this.hud.toast('📸 Foto gespeichert', 'info');
      }
    }, 'image/jpeg', 0.92);
  }

  // Jahreszeit: im Mehrspieler-Rennen die des Startenden, sonst Einstellung bzw. Datum
  raceWx() { const r = this.events && this.events.race; return (r && r.mp && r.mp.wx) || (this.fangen && this.fangen.mp && this.fangen.mp.wx) || null; }
  wantSeason() {
    const wx = this.raceWx();
    if (wx && SEASONS.includes(wx.s)) return wx.s;
    return SEASONS.includes(this.settings.season) ? this.settings.season : seasonOfDate();
  }
  applySeason() {
    const s = this.wantSeason();
    if (s === this.season) return;
    this.season = s;
    this.scenery.setSeason(s);
    this.mapImg = seasonMap(this.mapBase, s);
    this.hud.setMap(this.mapImg);
    if (this.envKey) this.updateEnv(true);
    if (this.winter) this.winter.setSeason(s);
  }

  // Wetter: wechselnd (Sonne/Wolken/Regen mit Gewitter) oder fest; im Winter fällt statt Regen Schnee
  updateWeather(dt) {
    const w = this.weather, wx = this.raceWx(), set = wx ? 'rennen' : this.settings.weather;
    this.applySeason();
    const winter = this.season === 'winter';
    // Mehrspieler-Rennen: Wetter des Startenden, bleibt das ganze Rennen gleich (Nässe kostet Haftung → sonst unfair)
    if (wx) w.rain = w.target = clamp(+wx.r || 0, 0, 1);
    else if (set === 'sun') w.target = 0;
    else if (set === 'rain') w.target = 1;
    else if ((w.t -= dt) <= 0) {
      const r = Math.random();
      const nt = r < 0.55 ? 0 : r < 0.75 ? 0.35 : 1;
      if (nt === 1 && w.target < 1 && this.state === 'free') this.hud.toast(winter ? '❄ Es fängt an zu schneien – die Straßen werden rutschig' : '🌧 Regen zieht auf – die Straßen werden rutschig', 'warn');
      if (nt === 0 && w.target === 1 && this.state === 'free') this.hud.toast('☀ Es klart auf', 'info');
      w.target = nt; w.t = 160 + Math.random() * 220;
    }
    const speed = set === 'dyn' ? 0.022 : 0.2;
    w.rain += Math.max(-speed * dt, Math.min(speed * dt, w.target - w.rain));
    this.world.rain = w.rain;
    this.scenery.rain = w.rain;
    // Gewitter
    if (w.rain > 0.75 && !winter && this.state !== 'paused') {
      if ((w.thunder -= dt) <= 0) {
        w.thunder = 12 + Math.random() * 25;
        this.flashT = 0.6;
        const d = 0.4 + Math.random() * 2.2;
        setTimeout(() => this.audio.play('thunder', 0.5 + Math.random() * 0.5), d * 1000);
      }
    }
    if (this.flashT > 0) { this.flashT -= dt; this.scenery.flash = this.flashT > 0.45 ? 1 : this.flashT > 0.3 ? 0.2 : this.flashT > 0.18 ? 0.8 : Math.max(0, this.flashT * 2); }
    else this.scenery.flash = 0;
    const amt = smooth(0.4, 0.9, w.rain);
    this.rainFx.update(dt, this.camera.position, winter ? 0 : amt, this.car ? this.car.vel.x : 0, this.car ? this.car.vel.z : 0);
    this.audio.setRain(!winter && (this.state === 'free' || this.state === 'race' || this.state === 'title') ? amt : 0);
    // Winter: bei Schneefall dicht, sonst ab und zu ein paar Flocken; Herbst: einzelne Blätter in der Luft
    const light = 1 - this.scenery.night * 0.75, fx = this.state !== 'garage';
    this.winter.update(dt, this.car, (this.state === 'free' || this.state === 'race') && !this.replay && !this.rewinding && !this.flight.on);
    this.snowFx.update(dt, this.camera.position, winter && fx ? Math.max(amt, 0.05) : 0, light);
    this.leafFx.update(dt, this.camera.position, this.season === 'autumn' && fx && amt < 0.5 ? 1 : 0, light);
  }

  buzz(ms) {
    if (this.settings.haptic && navigator.vibrate) try { navigator.vibrate(ms); } catch {}
    // Controller mit Rüttelmotor (Lenkräder meist nicht – Force-Feedback lässt der Browser nicht zu)
    if (this.input.padUsed && navigator.getGamepads) for (const p of navigator.getGamepads()) {
      const v = p && p.vibrationActuator;
      if (v && v.playEffect) v.playEffect('dual-rumble', { duration: ms * 2, strongMagnitude: Math.min(1, ms / 100), weakMagnitude: 0.5 }).catch(() => {});
    }
  }
  cycleCam() { this.camMode = (this.camMode + 1) % 3; this.settings.cam = this.camMode; this.saveSettings(); this.hud.toast(['Kamera: Nah', 'Kamera: Weit', 'Kamera: Motorhaube'][this.camMode], 'info'); }
  nextStation() {
    this.settings.station = (this.settings.station + 1) % RADIO.length;
    this.audio.setStation(this.settings.station); this.saveSettings();
    this.hud.toast('📻 ' + RADIO[this.settings.station], 'radio');
  }

  // ---------------------------------------------------------------- Herausforderung per Link
  shareChallenge() {
    const res = this.hud.lastResult, r = this.events.race;
    if (!res || !r) return;
    const evIdx = EVENTS.findIndex(e => e.id === res.ev.id);
    const carIdx = CARS.findIndex(c => c.id === this.save.current);
    const own = this.save.owned[this.save.current] || {};
    const pts = r.ghostRec.filter((_, i) => i % 2 === 0);
    const name = (this.settings.name || 'Ein Freund').slice(0, 16);
    const code = encodeChallenge(evIdx, carIdx, own.color || '#ffffff', res.time, name, pts);
    const url = location.href.split('#')[0] + '#c=' + code;
    const text = `🏁 ${name} fordert dich bei Nova Drive heraus: ${res.ev.name} in ${fmtTime(res.time)}. Schaffst du das?`;
    if (navigator.share) navigator.share({ title: 'Nova Drive – Herausforderung', text, url }).catch(() => {});
    else if (navigator.clipboard) navigator.clipboard.writeText(text + '\n' + url).then(() => this.hud.toast('Link kopiert – schick ihn deinem Freund!', 'info'), () => prompt('Link kopieren:', url));
    else prompt('Link kopieren:', url);
  }
  showChallenge() {
    const c = this.challenge;
    const ev = EVENTS[c.ev];
    $('ch-text').textContent = `${c.name} fordert dich heraus!`;
    $('ch-info').textContent = `${ev ? ev.name : 'Rennen'} · ${fmtTime(c.time)} · ${CARS[c.car] ? CARS[c.car].maker + ' ' + CARS[c.car].name : ''}`;
    this.showScreen('challenge');
  }
  acceptChallenge() {
    const c = this.challenge; this.challenge = null;
    history.replaceState(null, '', location.href.split('#')[0]);
    const ev = this.events.byId(EVENTS[c.ev] && EVENTS[c.ev].id);
    if (!ev) { this.startDriving(); return; }
    this.setState('free');
    this.events.startRace(ev, { car: CARS[c.car] ? CARS[c.car].id : 'kestrel', color: c.color, time: c.time, pts: c.pts, rate: 5, name: c.name });
  }

  // ---------------------------------------------------------------- PC: Tastenkürzel, Gamepad im Menü, Maus-Kamera
  pcKeys() {
    const I = this.input, drive = this.state === 'free' || this.state === 'race';
    if (I.took('KeyH') || I.took('F1')) { this.settings.keyHelp = !this.settings.keyHelp; this.saveSettings(); this.renderKeyHelp(); }
    if (I.padUsed !== this._padShown) this.renderKeyHelp();
    const promptOpen = !$('prompt').hidden && drive && !this.events.race;
    // Enter nur verbrauchen, wenn es hier etwas auslöst (sonst z. B. Intro überspringen in updateDrive)
    if (promptOpen) { if (I.took('Enter') | I.took('NumpadEnter') | I.took('PadX')) $('prompt-go').click(); }
    else if (this.state === 'title' && this.screen === 'title') { if (I.took('Enter') | I.took('NumpadEnter')) $('t-drive').click(); }
    if (I.took('KeyN') && this.state === 'free') this.navToNextRace();
    if (I.took('KeyG') && drive && !this.events.race) { this.prevState = this.state; this.openPhoto(); }
    // Gamepad / Pfeiltasten im Menü
    if (!drive && this.screen && this.screen !== 'wheelcal') {
      const dir = I.took('PadUp') ? [0, -1] : I.took('PadDown') ? [0, 1] : I.took('PadLeft') ? [-1, 0] : I.took('PadRight') ? [1, 0] : null;
      if (dir) this.menuMove(dir);
      if (I.took('PadA')) { const f = document.activeElement; if (f && f.tagName === 'BUTTON' && f.offsetParent) f.click(); else this.menuMove([0, 1]); }
      if (I.took('PadB')) { const b = document.querySelector(`#${this.screen} [data-back], #${this.screen} .back`); if (b && b.offsetParent) b.click(); else if (this.screen === 'pause') this.resume(); }
    } else for (const k of ['PadUp', 'PadDown', 'PadLeft', 'PadRight', 'PadA', 'PadB']) I.took(k);
  }
  // nächsten sichtbaren Knopf in Richtung dir fokussieren (räumliche Navigation)
  menuMove([dx, dy]) {
    const root = $(this.screen);
    if (!root) return;
    const list = [...root.querySelectorAll('button, input[type=range]')].filter(b => b.offsetParent && !b.disabled);
    if (!list.length) return;
    const cur = document.activeElement && list.includes(document.activeElement) ? document.activeElement : null;
    if (!cur) { list[0].focus(); return; }
    const a = cur.getBoundingClientRect(), ax = a.left + a.width / 2, ay = a.top + a.height / 2;
    let best = null, bd = 1e9;
    for (const b of list) {
      if (b === cur) continue;
      const r = b.getBoundingClientRect(), x = r.left + r.width / 2 - ax, y = r.top + r.height / 2 - ay;
      const along = x * dx + y * dy, side = Math.abs(x * dy - y * dx);
      if (along <= 4) continue;
      const d = along + side * 2.2;
      if (d < bd) { bd = d; best = b; }
    }
    if (best) { best.focus(); best.scrollIntoView({ block: 'nearest', inline: 'nearest' }); this.audio.play('ui'); }
  }
  // Gedreht (Handy hochkant, Spiel quer): Chrome scrollt Menüs nur in Bildschirmrichtung – hier selbst scrollen,
  // in Spielrichtung, mit Nachlauf. Tippen bleibt Tippen; nach echtem Wischen wird der Klick verschluckt.
  bindTurnedScroll() {
    let st = null, swallow = false, fling = 0;
    const scrollable = (el, ax) => {
      const cs = getComputedStyle(el);
      return ax === 'y' ? el.scrollHeight > el.clientHeight + 2 && /auto|scroll/.test(cs.overflowY)
        : el.scrollWidth > el.clientWidth + 2 && /auto|scroll/.test(cs.overflowX);
    };
    const find = (el, horiz) => {
      for (const ax of horiz ? ['x', 'y'] : ['y', 'x']) for (let e = el; e && e !== document.body; e = e.parentElement) if (scrollable(e, ax)) return { el: e, ax };
      return null;
    };
    addEventListener('pointerdown', e => {
      if (!view.turned || e.pointerType === 'mouse' || !e.target.closest('.screen')) return;
      if (e.target.closest('input[type=range], textarea, #map-canvas, #photo')) return;
      cancelAnimationFrame(fling);
      const p = logicalPoint(e);
      st = { id: e.pointerId, x0: p.x, y0: p.y, x: p.x, y: p.y, t: performance.now(), v: 0, target: e.target, sc: null };
    }, true);
    addEventListener('pointermove', e => {
      if (!st || e.pointerId !== st.id) return;
      const p = logicalPoint(e);
      if (!st.sc && Math.hypot(p.x - st.x0, p.y - st.y0) > 8) st.sc = find(st.target, Math.abs(p.x - st.x0) > Math.abs(p.y - st.y0)) || { el: null };
      if (st.sc && st.sc.el) {
        const d = st.sc.ax === 'y' ? st.y - p.y : st.x - p.x, now = performance.now();
        if (st.sc.ax === 'y') st.sc.el.scrollTop += d; else st.sc.el.scrollLeft += d;
        st.v = d / Math.max(1, now - st.t) * 16; st.t = now;
      }
      st.x = p.x; st.y = p.y;
    }, true);
    const end = e => {
      if (!st || e.pointerId !== st.id) return;
      const s = st; st = null;
      if (!s.sc) return;
      swallow = true; setTimeout(() => { swallow = false; }, 350);
      if (!s.sc.el) return;
      let v = s.v;
      const step = () => { if (Math.abs(v) < 0.4) return; if (s.sc.ax === 'y') s.sc.el.scrollTop += v; else s.sc.el.scrollLeft += v; v *= 0.93; fling = requestAnimationFrame(step); };
      fling = requestAnimationFrame(step);
    };
    addEventListener('pointerup', end, true); addEventListener('pointercancel', end, true);
    addEventListener('click', e => { if (swallow) { e.stopPropagation(); e.preventDefault(); swallow = false; } }, true);
  }

  bindMouseCam() {
    const c = $('c'), o = this.orbit;
    let px = 0, py = 0;
    c.addEventListener('pointerdown', e => {
      if (e.pointerType !== 'mouse' || !(this.state === 'free' || this.state === 'race')) return;
      o.drag = true; px = e.clientX; py = e.clientY;
      try { c.setPointerCapture(e.pointerId); } catch {}
    });
    c.addEventListener('pointermove', e => {
      if (!o.drag) return;
      o.yaw -= (e.clientX - px) * 0.0065; o.pitch = clamp(o.pitch + (e.clientY - py) * 0.004, -0.25, 0.9);
      px = e.clientX; py = e.clientY; o.t = 0;
    });
    const up = () => { o.drag = false; o.t = 0; };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('contextmenu', e => e.preventDefault());
    c.addEventListener('wheel', e => {
      if (!(this.state === 'free' || this.state === 'race')) return;
      e.preventDefault();
      o.zoom = clamp(o.zoom * (1 + Math.sign(e.deltaY) * 0.09), 0.65, 1.9);
    }, { passive: false });
  }

  // ---------------------------------------------------------------- Schleife
  loop(now) {
    requestAnimationFrame(t => this.loop(t));
    let dt = (now - this.last) / 1000;
    this.last = now;
    if (!(dt > 0)) dt = 0.016;
    dt = Math.min(dt, 0.05);
    this.time += dt;
    this.perf(dt);
    const inp = this.input.poll();
    if (this.input.took('Escape') || this.input.took('KeyP')) {
      const drive = this.state === 'free' || this.state === 'race';
      if (this.state === 'paused' && this.screen === 'pause') this.resume();
      else if (this.state === 'photo') this.closePhoto();
      else if (!drive && this.screen) { const b = document.querySelector(`#${this.screen} [data-back]`); if (b && b.offsetParent) b.click(); }
      else this.pause();
    }
    if (this.input.took('KeyC')) this.cycleCam();
    if (this.input.took('KeyM') && this.state === 'free') { this.prevState = 'free'; this.state = 'paused'; this.backTo = 'game'; this.showScreen('map'); }
    if (this.input.took('KeyR') && (this.state === 'free' || this.state === 'race') && !this.flight.on) this.respawn();
    if (this.input.took('KeyL') && this.state === 'free') this.togglePlane();
    if (this.input.took('KeyT')) this.nextStation();
    if (this.input.took('KeyF')) this.toggleFull();
    this.pcKeys();
    // Tageszeit
    this.updateWeather(dt);
    this.scenery.setTime(this.scenery.time + (this.settings.time === 'dyn' && this.state !== 'paused' ? dt / 40 : 0));
    if (this.state === 'free' || this.state === 'race') this.updateDrive(dt, inp);
    else if (this.state === 'title' || this.state === 'garage') this.updateShowroom(dt);
    else if (this.state === 'photo') this.updatePhotoCam();
    // Mehrspieler-Rennen läuft in Pause und Menüs weiter (Rennuhr, Gegner des Rennleiters, Mitspieler)
    if (this.state !== 'free' && this.state !== 'race' && this.events.race && this.events.race.mp) this.events.updateRace(dt, true);
    if (this.screen === 'garage' && this.state !== 'garage') this.state = 'garage';
    if (this.screen !== 'garage' && this.previewModel) this.closeGarage();
    this.audio.tick(dt);
    this.net.update(dt);
    this.fangen.update(dt);
    if (this.state !== 'loading' && this.state !== 'title') this.ach.tick(dt);
    const cp = this.camera.position;
    this.scenery.update(dt, this.time, cp, this.audio.beat, this.car.pos);
    this.smoke.update(dt, view.h * this.pr * 0.9);
    this.sparks.update(dt, view.h * this.pr * 0.9);
    this.fireworks(dt);
    this.envT = (this.envT || 0) + dt;
    if (this.envT > 2.5) { this.envT = 0; this.updateEnv(); }
    this.draw();
  }

  // ---------------------------------------------------------------- Admin: Flugzeug
  // Admin-Modus: Adresse mit ?admin öffnen oder in den Einstellungen 7× schnell auf „Einstellungen“ tippen
  togglePlane() {
    if (!this.settings.admin || this.events.race || this.fangen.on || this.state !== 'free') return;
    this.audio.play('whoosh');
    if (this.flight.on) { this.flight.stop(); this.hud.toast('🚗 Gelandet – weiter mit dem Auto', 'info'); return; }
    this.events.near = null; this.hud.prompt(null); this.events.cancelSide();
    if (this.flight.start()) this.hud.toast(this.pc ? '✈ Fliegen: W/S hoch/runter · A/D Kurve · Shift Schub · Leertaste bremsen · L landen' : '✈ Fliegen: ▲/▼ hoch/runter · ◀ ▶ Kurve · N₂O Schub · HB bremsen · ✈ landen', 'info');
  }
  updateFlight(dt, raw) {
    const F = this.flight;
    F.update(dt, raw);
    F.camera(dt, this.camera);
    this.traffic.update(dt, this.car);
    this.hud.speedo(F.fake);
    this.hud.minimap(dt, F.fake, { events: this.events.list, ais: null, waypoint: this.waypoint, peers: this.net.room ? this.net.mapPeers() : null });
    this.audio.updateCar(F.fake, { throttle: 0.55 + Math.max(0, raw.throttle || 0) * 0.45 }, true, 'classic');
    this.raceLine.hide();
    // keine Events im Flug (Blitzer, Driftzonen, Scheunen, Aussichtspunkte zählen nur mit dem Auto)
  }
  adminUI() {
    const show = !!this.settings.admin && !this.events.race && !this.fangen.on && (this.state === 'free' || this.flight.on);
    if (this._planeBtn !== show) { this._planeBtn = show; $('h-plane').hidden = !show; }
    const lbl = this.flight.on ? '🚗' : '✈';
    if (this._planeLbl !== lbl) { this._planeLbl = lbl; $('h-plane').textContent = lbl; }
  }

  updateDrive(dt, raw) {
    const car = this.car, race = this.events.race;
    this.adminUI();
    if (this.flight.on) { this.updateFlight(dt, raw); return; }
    // Wiederholung nach dem Ziel
    if (this.replay) { this.tickReplay(dt); return; }
    if (race && race.finished && !race.replayDone && !race.replayStart && race.after > 1.2) this.startReplay(race);
    // Zurückspulen (Q / Rücktaste / Steuerkreuz ↓ / ⏪ halten)
    const canRewind = !this.fangen.on && !(race && (race.finished || !race.started || race.mp)) && this.tm.buf.length > 3;
    if (raw.rewind && canRewind) { this.rewindStep(dt); return; }
    if (this.rewinding) this.endRewind();
    // Kamerafahrt vor dem Start: Gas, Enter oder Tippen überspringt
    const intro = !!(race && race.t0 !== undefined && race.t < race.t0 + INTRO);
    if (intro && !race.mp && (raw.throttle > 0.5 || this.skipCine || this.input.took('Enter') || this.input.took('PadA'))) { race.t = race.t0 + INTRO; this.skipCine = false; }
    if (intro !== (this.cineMode === 'intro')) this.setCine(intro && race.t < race.t0 + INTRO ? 'intro' : null, race);
    let inp = raw;
    // vor dem Start: keine Bremse (bei Stillstand wäre das der Rückwärtsgang) – das Auto wird unten auf dem Startplatz gehalten
    if (race && !race.started) inp = { throttle: 0, brake: 0, steer: raw.steer, handbrake: true, nitro: false, rev: raw.throttle };
    if (this.fangen.hold) { inp = { throttle: 0, brake: 0, steer: raw.steer, handbrake: true, nitro: false }; car.vel.set(0, 0, 0); } // Fänger wartet den Vorsprung ab
    if (race && race.finished) inp = { throttle: 0.3, brake: 0, steer: 0, handbrake: false, nitro: false };
    // Bremshilfe (Rennen): zu schnell für die Kurve vor dir → automatisch bremsen (Profil = das der Ideallinie)
    this.assistBrake = 0;
    if (race && race.started && !race.finished && this.brakeAssistOn() && !inp.handbrake && !(inp.brake > 0.5)) {
      const path = race.path, at = d => race.prof[path.idx(Math.round(path.wrapS(race.pS + d) / path.ds))];
      const look = Math.max(12, car.vf * 0.55); // etwa eine halbe Sekunde voraus
      let vt = Infinity; for (let d = 4; d <= look; d += 4) vt = Math.min(vt, at(d));
      const over = car.vf - vt;
      if (over > 0.6) {
        this.assistBrake = clamp(over / 4, 0.3, 1);
        inp = { ...inp, throttle: 0, brake: Math.max(inp.brake || 0, this.assistBrake), nitro: false };
      }
    }
    // Physik in festen Schritten
    this.acc = (this.acc || 0) + dt;
    const h = 1 / 120;
    let n = 0;
    while (this.acc >= h && n < 8) { car.step(h, inp); this.acc -= h; n++; }
    if (n >= 8) this.acc = 0;
    if (race && !race.started && race.grid) {
      const G = race.grid; car.pos.x = G.x; car.pos.z = G.z; car.pos.y = this.world.heightAt(G.x, G.z);
      car.vel.set(0, 0, 0); car.yaw = G.yaw; car.yawRate = 0;
    }
    if (race && !race.started && raw.throttle) car.rpm = damp(car.rpm, 0.85, 6, dt);
    // Windschatten hinter Gegnern
    // Kollisionen mit anderen Autos
    this.carCollisions(dt);
    // Zerstörbares
    const hits = [];
    car.touchSmash(hits);
    for (const o of hits) {
      const spd = Math.hypot(car.vel.x, car.vel.z);
      this.scenery.smashObject(o, car.vel.x, car.vel.z, spd);
      this.audio.play(o.kind === 'cone' ? 'smash' : 'wood');
      if (o.kind === 'poster') this.collectPoster(o);
      else this.skills.add('Zerstörung', o.kind === 'hay' ? 150 : 90);
      this.eco.track('smash', 1);
      for (let i = 0; i < 8; i++) this.smoke.emit(o.x, o.y + 0.8, o.z, (Math.random() - 0.5) * 4, Math.random() * 3, (Math.random() - 0.5) * 4, 0.5, 0.85, 0.6, 1.2, 1.2, { drag: 2, grow: 2 });
    }
    // Aufpralle
    for (const im of car.impacts) {
      if (im.force > 2.5) {
        this.audio.play(im.force > 8 ? 'crash' : 'bump', clamp(im.force / 20, 0.2, 1));
        this.shake = Math.max(this.shake, clamp(im.force / 25, 0, 0.8));
        for (let i = 0; i < Math.min(30, im.force * 2); i++) this.sparks.emit(im.x, car.pos.y + 0.5, im.z, (Math.random() - 0.5) * 9, Math.random() * 6, (Math.random() - 0.5) * 9, 1, 0.75, 0.3, 0.35, 0.5, { grav: 12, drag: 1, grow: -0.5 });
        if (im.force > 7) { this.skills.crash(); if (race) race.crashes++; this.buzz(Math.min(120, 25 + im.force * 3)); }
      }
    }
    car.impacts.length = 0;
    if (car.landing > 7) { this.buzz(Math.min(80, car.landing * 3)); this.audio.play('land', car.landing); this.shake = Math.max(this.shake, clamp(car.landing / 40, 0, 0.6)); for (let i = 0; i < 12; i++) this.smoke.emit(car.pos.x, car.pos.y + 0.2, car.pos.z, (Math.random() - 0.5) * 8, Math.random() * 2, (Math.random() - 0.5) * 8, 0.6, 0.75, 0.55, 1.5, 1.4, { drag: 2.5, grow: 2.5 }); }
    car.landing = 0;
    // Wasser → zurücksetzen
    if (car.inWater > 0 && !this.splashed) { this.splashed = true; this.audio.play('splash'); for (let i = 0; i < 40; i++) this.sparks.emit(car.pos.x, 0.3, car.pos.z, (Math.random() - 0.5) * 8, 4 + Math.random() * 6, (Math.random() - 0.5) * 8, 0.6, 0.8, 1, 0.6, 1, { grav: 12, drag: 0.5, grow: 0 }); }
    if (car.inWater === 0) this.splashed = false;
    if (car.inWater > 1.3) { this.respawn(); this.skills.crash(); }
    this.skills.update(dt, car);
    this.events.update(dt);
    this.updateNav(dt);
    this.kmAcc = (this.kmAcc || 0) + Math.hypot(car.vel.x, car.vel.z) * dt;
    if (this.kmAcc >= 100) { this.kmAcc -= 100; this.eco.track('km', 0.1); }
    this.spdT = (this.spdT || 0) + dt;
    if (this.spdT > 0.5) { this.spdT = 0; if (car.speedKmh > 60) this.eco.track('speed', Math.round(car.speedKmh)); }
    this.traffic.update(dt, car);
    this.syncCar(dt, inp);
    this.updateCamera(dt, inp);
    this.carEffects(dt, inp);
    this.audio.updateCar(car, raw, true, this.carStyle);
    // HUD
    this.hud.speedo(car);
    const extra = { events: race || this.fangen.on ? null : this.events.list, ais: race ? (race.rival ? [...race.ais, race.rival] : race.ais) : this.fangen.cars, waypoint: race ? null : this.waypoint, peers: this.net.room ? this.net.mapPeers() : null, snow: this.winter.nearby(car.pos.x, car.pos.z) };
    if (!race && this.nav) extra.navPts = this.nav.r.pts.slice(this.nav.idx, this.nav.idx + 500);
    if (race) {
      extra.route = { path: race.path, from: race.pS, len: Math.min(900, race.startS + race.total - race.pS + (race.path.closed ? 0 : 0)) };
      if (race.path.closed) extra.route.len = Math.min(900, race.total - race.prog);
      const cpS = race.cps[race.next];
      if (cpS !== undefined) { const p = race.path.at(race.startS + cpS, P); extra.cp = { x: p.x, z: p.z }; }
    }

    this.hud.minimap(dt, car, extra);
    this.tutTick(dt, inp);
    // Ideallinie (nicht während Kamerafahrt/Wiederholung oder nach dem Ziel)
    if (race && !race.finished && this.settings.line !== 'aus' && !(race.t0 !== undefined && race.t < race.t0 + INTRO)) this.raceLine.update(race, car, this.settings.line, this.time);
    else this.raceLine.hide();
    if (!race || race.started) this.tm.record(this, dt);
    if (this.nitroWas !== car.nitroOn) { this.nitroWas = car.nitroOn; if (car.nitroOn) this.audio.play('nitro'); document.body.classList.toggle('nitro', car.nitroOn); }
  }

  // ---------------------------------------------------------------- Zeit & Kino
  rewindStep(dt) {
    if (!this.rewinding) {
      this.rewinding = true; document.body.classList.add('rewind'); this.audio.play('rewind');
      if (this.events.race) this.events.race.rewinds = (this.events.race.rewinds || 0) + 1;
      this.skids.cut();
    }
    this.tm.back(this, dt * 2.2);
    this.acc = 0;
    this.syncCar(dt, { steer: this.car.steer, throttle: 0, brake: 0 });
    this.updateCamera(dt, {});
    this.audio.updateCar(this.car, { throttle: 0 }, true, this.carStyle);
    this.hud.speedo(this.car);
  }
  endRewind() {
    this.rewinding = false; document.body.classList.remove('rewind');
    this.camYaw = this.car.yaw; this.acc = 0; this.skids.cut();
  }
  setCine(mode, race) {
    this.cineMode = mode;
    document.body.classList.toggle('cine', !!mode);
    document.body.dataset.cine = mode || '';
    if (mode === 'intro' && race) {
      const ev = race.ev;
      $('cine-type').textContent = ev.dirt ? 'Rallye · Schotter' : ev.sprint ? 'Sprint' : 'Rundstrecke';
      $('cine-name').textContent = ev.name;
      $('cine-info').textContent = `${ev.sprint ? Math.round(race.total / 100) / 10 + ' km' : race.laps + ' Runden'} · ${race.field || race.ais.length + 1} Fahrer${race.mp ? ' · 👥 Mehrspieler' : ''} · ${this.carSpec().maker} ${this.carSpec().name}`;
      $('cine-skip').hidden = !!race.mp; // alle sollen gleichzeitig losfahren
      this.audio.play('whoosh');
    }
  }
  startReplay(race) {
    race.replayStart = true;
    this.raceLine.hide();
    const frames = this.tm.buf.slice(-REPLAY_FRAMES);
    // im Mehrspieler keine Wiederholung: das Rennen läuft für die anderen weiter (Gegner, Ergebnisliste)
    if (frames.length < 60 || this.quality < 1 || race.mp) { race.replayDone = true; return; }
    this.replay = new Replay(this, frames);
    this.setCine('replay', race);
    this.audio.play('whoosh');
  }
  tickReplay(dt) {
    const R = this.replay, race = this.events.race;
    R.tick(dt, this.camera);
    this.syncCar(dt, { steer: this.car.steer, throttle: 0.6, brake: 0 });
    this.audio.updateCar(this.car, { throttle: 0.6 }, true, this.carStyle);
    const skip = this.skipCine || this.input.took('Enter') || this.input.took('PadA') || this.input.took('Space') || this.input.took('Escape');
    if (R.done || skip || !race) {
      R.finish();
      this.replay = null; this.skipCine = false;
      this.setCine(null);
      this.syncCar(dt);
      if (race) { race.replayDone = true; race.after = 3.5; }
      this.camYaw = undefined; this.camY = undefined;
    }
  }
  // Fehlzündungen beim Gaswegnehmen aus hoher Drehzahl, Turbo-Abblasen
  backfire(dt, inp) {
    const car = this.car, thr = inp.throttle || 0;
    if ((this.lastThr || 0) > 0.7 && thr < 0.2 && car.rpm > 0.55 && Math.abs(car.vf) > 8 && this.carStyle !== 'ev') {
      this.popT = 0.35 + Math.random() * 0.35;
      if (isTurbo(this.carStyle)) this.audio.play('blowoff', clamp(car.rpm, 0.4, 1));
    }
    this.lastThr = thr;
    if (!(this.popT > 0)) return;
    this.popT -= dt;
    this.popN = (this.popN || 0) - dt;
    if (this.popN > 0) return;
    this.popN = 0.05 + Math.random() * 0.09;
    if (Math.random() < 0.35) return;
    this.audio.play('pop', 0.6 + Math.random() * 0.5);
    const sy = Math.sin(this.car.yaw), cy = Math.cos(this.car.yaw);
    for (const e of this.carModel.userData.exhaust) {
      _v.copy(e).applyQuaternion(this.carModel.quaternion).add(car.pos);
      for (let i = 0; i < 5; i++) this.sparks.emit(_v.x, _v.y, _v.z, -sy * (6 + Math.random() * 6) + car.vel.x * 0.9, Math.random() * 0.8, -cy * (6 + Math.random() * 6) + car.vel.z * 0.9,
        1, 0.55 + Math.random() * 0.25, 0.15, 0.45, 0.09 + Math.random() * 0.06, { drag: 5, grow: 2.2 });
    }
  }

  carCollisions(dt) {
    const car = this.car, race = this.events.race;
    const pc = car.circles(), r = car.rad;
    const spd = Math.hypot(car.vel.x, car.vel.z);
    const others = [];
    // vor dem Start stehen alle fest auf ihren Startplätzen – kein gegenseitiges Wegschieben
    if (race && race.started) for (const a of race.ais) if (a.model.visible) others.push({ o: a, ai: true });
    for (const f of this.fangen.cars) others.push({ o: f, ai: true });
    for (const p of this.net.cars()) others.push({ o: p, ai: true, peer: true });
    if (this.traffic.active) for (const t of this.traffic.cars) if (t.road && t.model.visible) others.push({ o: t, ai: false });
    for (const { o, ai, peer } of others) {
      const dx = o.pos.x - car.pos.x, dz = o.pos.z - car.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 12) { this.nearMap.delete(o); continue; }
      const oc = ai ? o.circles() : this.traffic.circles(o);
      const hit = carContact(pc, oc, r, o.rad);
      let st = this.nearMap.get(o);
      if (!st) { st = { min: 99, contact: false, t: 0 }; this.nearMap.set(o, st); }
      if (hit) {
        st.contact = true;
        // Gegner mit echter Physik: beide werden geschoben, Schwung wird geteilt, seitliche Treffer drehen
        if (o.veh) {
          const vn = Math.abs((car.vel.x - o.vx) * hit.nx + (car.vel.z - o.vz) * hit.nz);
          pushPair(car, o.veh, hit, 0.5);
          if (o.hunt) this.fangen.bump(o, vn);
          continue;
        }
        const vx = car.vel.x - o.vx, vz = car.vel.z - o.vz;
        const vn = vx * hit.nx + vz * hit.nz;
        const share = peer ? 0.5 : ai ? 0.6 : 1; // Mitspieler: jeder schiebt sich selbst die Hälfte weg
        car.pos.x += hit.nx * hit.pen * share; car.pos.z += hit.nz * hit.pen * share;
        if (vn < 0) {
          car.vel.x -= hit.nx * vn * 1.2 * share; car.vel.z -= hit.nz * vn * 1.2 * share;
          const f = -vn;
          if (ai && !peer) {
            const fwd = Math.sin(o.yaw) * -hit.nx + Math.cos(o.yaw) * -hit.nz;
            o.speed = Math.max(0, o.speed + fwd * f * 0.4 - f * 0.15);
            o.lat += (-hit.nx * -Math.cos(o.yaw) + -hit.nz * Math.sin(o.yaw)) * hit.pen * 0.8;
          } else o.hit = 2;
          if (f > 2) {
            car.impacts.push({ force: f * (ai ? 0.7 : 1), x: car.pos.x + dx * 0.5, z: car.pos.z + dz * 0.5 });
          }
        }
      } else {
        // Knapp vorbei / Windschatten
        const relV = Math.hypot(car.vel.x - o.vx, car.vel.z - o.vz);
        if (d < 5.2 && spd > 16 && relV > 8) st.min = Math.min(st.min, d);
        if (st.min < 5.2 && d > 9) {
          if (!st.contact && performance.now() - st.t > 3000) { st.t = performance.now(); this.skills.add('Knapp vorbei', 350); this.eco.track('near', 1); }
          st.min = 99; st.contact = false;
        }
        if (ai) {
          const fx = Math.sin(car.yaw), fz = Math.cos(car.yaw);
          const ahead = dx * fx + dz * fz, side = Math.abs(-dx * fz + dz * fx);
          if (ahead > 3 && ahead < 22 && side < 2.2 && spd > 22) {
            const k = 1.6 * dt; car.vel.x += fx * k; car.vel.z += fz * k;
            st.draft = (st.draft || 0) + dt;
            if (st.draft > 1.5) { st.draft = -4; this.skills.add('Windschatten', 250); }
          }
        }
      }
    }
  }

  collectPoster(o) {
    if (!this.save.posters.includes(o.poster)) {
      this.save.posters.push(o.poster);
      const n = this.save.posters.length;
      this.hud.banner('Festival-Plakat', `${n} / 20`, n === 20 ? 3 : null, n === 20 ? 'Alle gefunden! +50.000 CR' : '+2.500 CR');
      this.reward(2500 + (n === 20 ? 50000 : 0), 400, true);
      this.skills.add('Plakat', 1000);
      this.eco.track('poster', 1);
      this.updatePosters();
    }
  }
  updatePosters() {
    // bereits gesammelte Plakate gar nicht erst anzeigen
    for (const o of this.world.posters) if (this.save.posters.includes(o.poster) && o.alive) {
      o.alive = false;
      _m.makeScale(0, 0, 0); o.im.setMatrixAt(o.inst, _m); o.ib.setMatrixAt(o.inst, _m);
      o.im.instanceMatrix.needsUpdate = o.ib.instanceMatrix.needsUpdate = true;
    }
    $('posters').textContent = `🎟 ${this.save.posters.length}/20`;
  }

  syncCar(dt, inp = { steer: 0, brake: 0, throttle: 0 }) {
    const car = this.car, m = this.carModel, ud = m.userData;
    m.position.copy(car.pos);
    const up = car.up;
    const f = _v.set(Math.sin(car.yaw), 0, Math.cos(car.yaw));
    f.addScaledVector(up, -f.dot(up)).normalize();
    const x = _v2.crossVectors(up, f).normalize();
    _m.makeBasis(x, up, f);
    m.quaternion.setFromRotationMatrix(_m);
    if (!car.grounded) m.rotateX(clamp(-car.vel.y * 0.02, -0.35, 0.3));
    // Karosserie neigt sich
    const lat = car.yawRate * Math.abs(car.vf);
    this.roll = damp(this.roll || 0, clamp(lat * 0.006, -0.08, 0.08), 6, dt || 0.016);
    const acc = (car.vf - (this.lastVf || 0)) / Math.max(dt, 0.001);
    this.lastVf = car.vf;
    this.pitchV = damp(this.pitchV || 0, clamp(-acc * 0.003, -0.05, 0.05), 5, dt || 0.016);
    ud.bodyG.rotation.set(this.pitchV, 0, -this.roll);
    for (const w of ud.wheels) {
      w.spin.rotation.x = car.wheelRot;
      if (w.front) w.pivot.rotation.y = -car.steer * 0.45;
    }
    setTailGlow(this.carModel, inp.brake > 0 && car.vf > 0.5, this.scenery.night);
    if (ud.headMat) ud.headMat.emissiveIntensity = 0.8 + this.scenery.night * (this.quality >= 3 ? 4.5 : 1.5);
    if (this.beamMat) this.beamMat.uniforms.op.value = Math.max(0, this.scenery.night - 0.25) * (this.camMode === 2 ? 0.05 : 0.12) * (1 + (this.scenery.rain || 0));
    this.headL.intensity = this.scenery.night > 0.3 ? 60 * this.scenery.night : 0;
    // Schatten-Fleck
    const gy = this.world.heightAt(car.pos.x, car.pos.z);
    const hgt = car.pos.y - gy;
    this.blob.position.set(car.pos.x, gy + 0.05, car.pos.z);
    this.blob.rotation.set(-Math.PI / 2, 0, car.yaw, 'YXZ');
    this.blob.rotation.set(-Math.PI / 2, 0, 0);
    this.blob.rotation.z = car.yaw;
    this.blob.material.opacity = clamp(1 - hgt / 6, 0, 1) * 0.9;
  }

  carEffects(dt, inp) {
    const car = this.car, ud = this.carModel.userData, S = this.smoke;
    const spd = Math.abs(car.vf);
    const sy = Math.sin(car.yaw), cy = Math.cos(car.yaw);
    const d = ud.dims;
    // Hinterräder in Weltkoordinaten
    const rear = [];
    for (const sx of [-1, 1]) rear.push(new THREE.Vector3(car.pos.x + sy * -d.wb / 2 + -cy * sx * (d.W / 2 - 0.15), car.pos.y, car.pos.z + cy * -d.wb / 2 + sy * sx * (d.W / 2 - 0.15)));
    const front = [];
    for (const sx of [-1, 1]) front.push(new THREE.Vector3(car.pos.x + sy * d.wb / 2 + -cy * sx * (d.W / 2 - 0.15), car.pos.y, car.pos.z + cy * d.wb / 2 + sy * sx * (d.W / 2 - 0.15)));
    const paved = car.surface === 1;
    const slip = car.grounded ? car.slipAmt : 0;
    const lit = 1 - this.scenery.night * 0.78; // Rauch/Staub nachts dunkler
    // Bremsspuren
    const skidK = paved ? clamp((slip - 0.3) * 1.6, 0, 1) : clamp((slip - 0.2) * 1.2, 0, 0.7);
    rear.forEach((p, i) => this.skids.add(i, p, sy, cy, car.grounded ? skidK : 0));
    front.forEach((p, i) => this.skids.add(i + 2, p, sy, cy, car.grounded && inp.brake && car.vf > 15 ? skidK * 0.7 : 0));
    // Reifenqualm / Staub
    this.smokeT = (this.smokeT || 0) + dt;
    if (this.smokeT > 1 / 40) {
      this.smokeT = 0;
      if (car.grounded && slip > 0.35 && spd > 2 && paved) {
        for (const p of rear) S.emit(p.x, p.y + 0.3, p.z, -car.vel.x * 0.15 + (Math.random() - 0.5), 0.6 + Math.random(), -car.vel.z * 0.15 + (Math.random() - 0.5), 0.55 * slip, 0.92 * lit, 0.92 * lit, 1.6, 1.6 + slip, { drag: 1.4, grow: 3 });
      }
      if (car.grounded && !paved && spd > 6 && car.surface !== 6) {
        const a = clamp(spd / 40, 0.15, 0.7) * (car.surface === 3 ? 1.3 : 1);
        const br = car.surface === 5 || (this.season === 'winter' && car.surface !== 3) ? [0.95, 0.98] : car.surface === 3 ? [0.85, 0.75] : [0.62, 0.45];
        for (const p of rear) S.emit(p.x, p.y + 0.3, p.z, -car.vel.x * 0.2 + (Math.random() - 0.5) * 2, 0.8 + Math.random() * 1.5, -car.vel.z * 0.2 + (Math.random() - 0.5) * 2, a, br[0] * lit, br[1] * lit, 1.4, 1.5, { drag: 1.6, grow: 2.6 });
      }
    }
    // Gischt bei nasser Straße
    const wetFx = smooth(0.45, 0.9, this.weather ? this.weather.rain : 0);
    if (wetFx > 0 && car.grounded && paved && spd > 7 && this.smokeT === 0) {
      for (const p of rear) S.emit(p.x, p.y + 0.25, p.z, -car.vel.x * 0.25 + (Math.random() - 0.5) * 1.5, 0.5 + Math.random(), -car.vel.z * 0.25 + (Math.random() - 0.5) * 1.5,
        0.1 * wetFx * Math.min(1, spd / 30), 0.85 * lit, 0.9 * lit, 0.7, 0.55, { drag: 2.6, grow: 2.2 });
    }
    this.backfire(dt, inp);
    // Schmutz auf dem Lack: Schotter/Wiese verschmutzt, Regen und Wasser waschen ab
    const pm = ud.paintMat;
    if (pm && pm.userData.dirt) {
      let dd = pm.userData.dirt.value;
      if (car.grounded && car.surface !== 1 && spd > 4) dd += dt * 0.035 * Math.min(2, spd / 18);
      dd -= dt * (0.02 * (this.weather ? this.weather.rain : 0) + (car.inWater > 0 ? 0.6 : 0));
      pm.userData.dirt.value = clamp(dd, 0, 1);
    }
    // Nitro-Flammen
    if (car.nitroOn) {
      const ex = ud.exhaust;
      for (const e of ex) {
        _v.copy(e).applyQuaternion(this.carModel.quaternion).add(car.pos);
        for (let i = 0; i < 2; i++) this.sparks.emit(_v.x, _v.y, _v.z, -sy * 14 + car.vel.x * 0.9, Math.random(), -cy * 14 + car.vel.z * 0.9, 0.3, 0.6, 1, 0.55, 0.16, { drag: 4, grow: 1.5 });
      }
    }
  }

  updateCamera(dt, inp) {
    const car = this.car, cam = this.camera;
    const race = this.events.race;
    if (race && race.t0 !== undefined && race.t < race.t0 + INTRO) { introCam(this, race, cam); this.camYaw = car.yaw; this.camY = undefined; return; }
    const spd = Math.abs(car.vf), topMs = car.stats.top / 3.6;
    if (this.camYaw === undefined) this.camYaw = car.yaw;
    const velYaw = Math.hypot(car.vel.x, car.vel.z) > 4 ? Math.atan2(car.vel.x, car.vel.z) : car.yaw;
    const target = car.vf < -2 ? car.yaw : car.yaw + wrapAngle(velYaw - car.yaw) * 0.35;
    this.camYaw += wrapAngle(target - this.camYaw) * (1 - Math.exp(-(this.camMode === 2 ? 12 : 5) * dt));
    // Maus-Umsehen federt nach 1,2 s zurück; Rückblick (X / LB) dreht die Kamera sofort nach hinten
    const o = this.orbit;
    if (!o.drag) { o.t += dt; if (o.t > 1.2) { o.yaw = damp(o.yaw, 0, 3, dt); o.pitch = damp(o.pitch, 0, 3, dt); } }
    const look = inp && inp.look;
    const yawC = this.camYaw + o.yaw + (look ? Math.PI : 0);
    const sy = Math.sin(yawC), cy = Math.cos(yawC);
    let fov = 60 + clamp(spd / topMs, 0, 1.1) * 16 + (car.nitroOn ? 7 : 0);
    if (this.camMode === 2) {
      const hy = car.yaw + o.yaw + (look ? Math.PI : 0);
      cam.position.set(car.pos.x + Math.sin(car.yaw) * 0.2, car.pos.y + car.dims.H * 0.92 + 0.12, car.pos.z + Math.cos(car.yaw) * 0.2);
      _v.set(car.pos.x + Math.sin(hy) * 30, car.pos.y + 1.0 + car.up.z * 0, car.pos.z + Math.cos(hy) * 30);
      _v.y = this.world.heightAt(_v.x, _v.z) + 1.2;
      _v.y = lerp(car.pos.y + 0.8, _v.y, 0.5);
      cam.lookAt(_v);
      fov += 6;
    } else {
      const far = this.camMode === 1;
      const dist = ((far ? 9.2 : 6.4) + clamp(spd / topMs, 0, 1) * (far ? 1.6 : 1.1) + car.dims.L * 0.2) * o.zoom;
      const hgt = (far ? 3.3 : 2.35) * Math.sqrt(o.zoom) + o.pitch * dist;
      const tx = car.pos.x - sy * dist, tz = car.pos.z - cy * dist;
      let ty = car.pos.y + hgt;
      const gy = this.world.heightAt(tx, tz) + 1.1;
      ty = Math.max(ty, gy);
      this.camY = this.camY === undefined ? ty : damp(this.camY, ty, car.grounded ? 8 : 3, dt);
      this.camY = Math.max(this.camY, gy);
      cam.position.set(tx, this.camY, tz);
      cam.lookAt(car.pos.x + sy * 4, car.pos.y + (far ? 0.9 : 0.75), car.pos.z + cy * 4);
    }
    if (this.shake > 0) {
      cam.position.x += (Math.random() - 0.5) * this.shake; cam.position.y += (Math.random() - 0.5) * this.shake;
      this.shake = Math.max(0, this.shake - dt * 1.8);
    }
    if (car.nitroOn || spd > topMs * 0.85) { cam.position.x += (Math.random() - 0.5) * 0.03; cam.position.y += (Math.random() - 0.5) * 0.03; }
    cam.fov = damp(cam.fov, fov, 4, dt);
    cam.updateProjectionMatrix();
  }

  updateShowroom(dt) {
    const cam = this.camera;
    this.titleT = (this.titleT || 0) + dt;
    let c, R = 7.5;
    if (this.state === 'garage' && this.previewModel) { c = this.previewModel.position; this.previewModel.rotation.y += dt * 0.35; R = 7; }
    else { c = this.car.pos; this.syncCar(dt); }
    const a = this.titleT * 0.18 + 0.6;
    const portrait = view.h > view.w;
    const off = this.state === 'garage' && !portrait ? 2.0 : 0;
    cam.position.set(c.x + Math.sin(a) * R, c.y + 2.0, c.z + Math.cos(a) * R);
    cam.lookAt(c.x + Math.cos(a) * off, c.y + 0.6, c.z - Math.sin(a) * off);
    cam.fov = portrait ? 75 : 52; cam.updateProjectionMatrix();
    this.audio.updateCar(this.car, { throttle: 0 }, false, this.carStyle);
  }

  confetti() {
    const p = this.car.pos;
    const cols = [[1, 0.24, 0.5], [1, 0.82, 0.25], [0.12, 0.82, 1], [0.48, 0.24, 1], [0.21, 0.89, 0.48]];
    for (let i = 0; i < 160; i++) { const c = cols[i % 5]; this.sparks.emit(p.x + (Math.random() - 0.5) * 6, p.y + 4 + Math.random() * 3, p.z + (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 10, 4 + Math.random() * 8, (Math.random() - 0.5) * 10, c[0], c[1], c[2], 0.5, 2.5, { grav: 6, drag: 1.2, grow: 0 }); }
  }

  fireworks(dt) {
    this.silvester.update(dt, view.h * this.pr * 0.9);
    if (this.silvester.on) return;
    const n = this.scenery.night;
    if (n < 0.5) return;
    const cp = this.camera.position;
    if (Math.hypot(cp.x - FESTIVAL.x, cp.z - FESTIVAL.z) > 1000) return;
    this.fwT = (this.fwT || 0) - dt;
    if (this.fwT > 0) return;
    this.fwT = 1.2 + Math.random() * 2.5;
    const x = FESTIVAL.x + (Math.random() - 0.5) * 200, z = FESTIVAL.z + 60 + Math.random() * 120, y = 90 + Math.random() * 60;
    const c = new THREE.Color().setHSL(Math.random(), 1, 0.6);
    for (let i = 0; i < 90; i++) {
      const th = Math.random() * Math.PI * 2, ph = Math.acos(Math.random() * 2 - 1), sp = 22 + Math.random() * 6;
      this.sparks.emit(x, y, z, Math.sin(ph) * Math.cos(th) * sp, Math.cos(ph) * sp, Math.sin(ph) * Math.sin(th) * sp, c.r, c.g, c.b, 3.2, 2.2, { grav: 6, drag: 1.4, grow: -0.6 });
    }
    const d = Math.hypot(cp.x - x, cp.z - z);
    if (d < 700) setTimeout(() => this.audio.play('firework', clamp(1 - d / 700, 0.1, 1)), d / 340 * 1000);
  }

  // dynamische Auflösung: hält die Bildrate auf schwachen Handys
  // Laufzeit-Regelung: erst Auflösung, dann teure Effekte abschalten; läuft es wieder flüssig, kommt alles zurück.
  // Bleibt es trotz allem langsam (Auto-Grafik), startet das Spiel beim nächsten Mal eine Stufe niedriger.
  perf(dt) {
    this.fpsAcc = (this.fpsAcc || 0) + dt; this.fpsN = (this.fpsN || 0) + 1;
    if (this.fpsAcc < 1) return;
    const fps = this.fpsN / this.fpsAcc;
    this.fpsAcc = 0; this.fpsN = 0;
    const el = $('fps'); if (el && !el.hidden) el.textContent = `${fps.toFixed(0)} fps · ${this.pr.toFixed(2)}x · Stufe ${this.quality}/${this.fx}`;
    if ((this.state !== 'free' && this.state !== 'race') || this.replay) { this.goodN = 0; return; }
    const minPR = this.mobile ? 0.6 : 0.55, midPR = Math.max(minPR, Math.min(this.maxPR, this.mobile ? 0.85 : 0.75));
    let pr = this.pr;
    this.goodN = fps > 57 ? (this.goodN || 0) + 1 : 0;
    if (fps < 45) {
      // stark daneben → große Schritte; Effekte erst, wenn die Auflösung schon reduziert ist
      if (pr > midPR) pr = Math.max(midPR, pr - (fps < 30 ? 0.3 : 0.15));
      else if (this.fx < 4 && this.composer) this.setFx(this.fx + 1);
      else if (pr > minPR) pr = Math.max(minPR, pr - 0.1);
    } else if (this.goodN >= 3) {
      this.goodN = 0;
      if (pr < midPR) pr = Math.min(midPR, pr + 0.1);
      else if (this.fx > 0) this.setFx(this.fx - 1);
      else if (pr < this.maxPR) pr = Math.min(this.maxPR, pr + 0.1);
    }
    if (pr !== this.pr) { this.pr = pr; this.renderer.setPixelRatio(pr); this.resize(); }
    // dauerhaft zu langsam auf kleinster Stufe → nächster Start eine Grafikstufe niedriger (nur bei „Auto“)
    this.slowN = fps < 30 && pr <= minPR + 0.01 && (this.fx >= 4 || !this.composer) ? (this.slowN || 0) + 1 : 0;
    if (this.slowN >= 8 && this.quality > 0 && !this.slowTipped) {
      this.slowTipped = true;
      if (this.autoQ) { this.settings.autoLevel = this.quality - 1; this.saveSettings(); this.hud.toast('Grafik passt sich an: ab dem nächsten Start eine Stufe flüssiger', 'info'); }
      else this.hud.toast('Tipp: Einstellungen → Grafik „Auto“ oder eine Stufe niedriger läuft hier flüssiger', 'info');
    }
  }
  // Effekt-Stufen: 1 Spiegelbild einfrieren · 2 Umgebungsverdeckung aus · 3 weichere/kleinere Schattenkarte · 4 Leuchten aus
  setFx(n) {
    this.fx = clamp(n, 0, 4);
    if (this.ao) this.ao.enabled = this.fx < 2;
    if (this.bloom) this.bloom.enabled = this.fx < 4;
    const sh = this.scenery.sun && this.scenery.sun.shadow;
    if (sh) {
      this.shadowFull ||= sh.mapSize.x;
      const want = this.fx >= 3 ? Math.max(1024, this.shadowFull / 2) : this.shadowFull;
      if (sh.mapSize.x !== want) { sh.mapSize.set(want, want); if (sh.map) { sh.map.dispose(); sh.map = null; } }
    }
  }

  resize() {
    this.allowTurn = this.mobile && this.settings.device !== 'pc';
    updateView(this.allowTurn);
    const w = view.w, h = view.h;
    this.renderer.setSize(w, h);
    if (this.composer) { this.composer.setPixelRatio(this.pr); this.composer.setSize(w, h); }
    this.camera.aspect = w / h; this.camera.updateProjectionMatrix();
    const s = Math.min(1.25, Math.max(0.75, Math.min(w, h) / 400));
    for (const id of ['minimap', 'speedo']) { const c = $(id); const sz = Math.round(c.clientWidth * Math.min(2, devicePixelRatio || 1)); if (sz > 0) { c.width = sz; c.height = sz; } }
    document.documentElement.style.setProperty('--ui', s.toFixed(3));
    document.documentElement.style.setProperty('--uic', (s * (this.settings.ctl || 1)).toFixed(3));
    if (this.screen === 'map' && this.drawMap) this.drawMap();
  }
}

// Grafikstufe für „Auto“ aus dem Grafikchip raten (0 Niedrig … 4 Hyper). Die Laufzeit-Regelung korrigiert den Rest.
function guessQuality(mobile) {
  let r = '';
  try {
    const c = document.createElement('canvas'), gl = c.getContext('webgl2') || c.getContext('webgl');
    const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
    r = gl ? String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : '';
    const lose = gl && gl.getExtension('WEBGL_lose_context'); if (lose) lose.loseContext();
  } catch { /* egal */ }
  if (/swiftshader|llvmpipe|softpipe|software/i.test(r)) return 1;
  if (mobile) {
    if (/adreno[^0-9]*(7[3-9]\d|8\d\d)|immortalis|mali-g(7[1-9]\d|9\d\d)|apple/i.test(r)) return 3;
    if (/adreno[^0-9]*([1-5]\d\d|6[0-3]\d)\b|mali-(t\d|g[3-5]\d\b|g6\d\b|g7[0-6]\b)|powervr rogue/i.test(r)) return 1;
    return 2;
  }
  if (/intel.*(uhd|hd graphics)|radeon\(tm\) (r\d|vega|graphics)|mali|adreno/i.test(r)) return 2;
  if (/iris/i.test(r)) return 3;
  return 4;
}

const TIME_FIXED = { day: 12.5, sunset: 19.3, night: 23 };
const PHOTO_FILTERS = [
  { name: 'Normal', css: '' },
  { name: 'Warm', css: 'sepia(0.28) saturate(1.25) brightness(1.03)' },
  { name: 'Kühl', css: 'hue-rotate(-12deg) saturate(0.85) brightness(1.05)' },
  { name: 'Kino', css: 'contrast(1.18) saturate(1.3)', vig: true },
  { name: 'Schwarzweiß', css: 'grayscale(1) contrast(1.2)', vig: true },
  { name: 'Retro', css: 'sepia(0.55) contrast(1.1) saturate(0.9) brightness(1.05)', vig: true },
];
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function frame() { return new Promise(r => requestAnimationFrame(() => r())); }

// ---------------------------------------------------------------- Geister-/Herausforderungs-Kodierung
function encodePts(pts) {
  const buf = new Uint8Array(pts.length * 5);
  const dv = new DataView(buf.buffer);
  pts.forEach((p, i) => {
    dv.setInt16(i * 5, Math.round(clamp(p[0], -1300, 1300) * 20), true);
    dv.setInt16(i * 5 + 2, Math.round(clamp(p[1], -1300, 1300) * 20), true);
    dv.setUint8(i * 5 + 4, Math.round(((p[2] % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2)) / (Math.PI * 2) * 255) & 255);
  });
  return b64(buf);
}
function decodePts(s) {
  const buf = unb64(s), dv = new DataView(buf.buffer), out = [];
  for (let i = 0; i + 5 <= buf.length; i += 5) out.push([dv.getInt16(i, true) / 20, dv.getInt16(i + 2, true) / 20, dv.getUint8(i + 4) / 255 * Math.PI * 2]);
  return out;
}
function encodeChallenge(ev, car, color, time, name, pts) {
  const nameB = new TextEncoder().encode(name);
  const head = new Uint8Array(10 + nameB.length);
  const dv = new DataView(head.buffer);
  head[0] = 1; head[1] = ev; head[2] = car;
  const c = new THREE.Color(color);
  head[3] = Math.round(c.r * 255); head[4] = Math.round(c.g * 255); head[5] = Math.round(c.b * 255);
  dv.setUint32(6, Math.round(time * 1000), true);
  const all = new Uint8Array(head.length + 1 + pts.length * 5);
  all.set(head, 0);
  all[10] = nameB.length; all.set(nameB, 11);
  all.set(unb64(encodePts(pts)), 11 + nameB.length);
  return b64(all.subarray(0, 11 + nameB.length + pts.length * 5));
}
function parseChallenge() {
  const m = location.hash.match(/#c=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  try {
    const b = unb64(m[1]), dv = new DataView(b.buffer);
    if (b[0] !== 1) return null;
    const nl = b[10];
    const name = new TextDecoder().decode(b.subarray(11, 11 + nl)).replace(/[<>]/g, '');
    const color = '#' + [b[3], b[4], b[5]].map(v => v.toString(16).padStart(2, '0')).join('');
    return { ev: b[1], car: b[2], color, time: dv.getUint32(6, true) / 1000, name: name || 'Ein Freund', pts: decodePts(b64(b.subarray(11 + nl))) };
  } catch { return null; }
}
function b64(u8) { let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function unb64(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }

// ---------------------------------------------------------------- los
const game = new Game();
window.__game = game;
game.boot().catch(e => {
  console.error(e);
  const m = $('load-msg'); if (m) m.textContent = 'Fehler: ' + e.message;
});
