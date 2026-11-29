import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Color, Fog, PlaneGeometry, BoxGeometry,
  IcosahedronGeometry, CircleGeometry, MeshBasicMaterial, MeshLambertMaterial, Mesh, InstancedMesh,
  Object3D, HemisphereLight, DirectionalLight, CanvasTexture, RepeatWrapping, DynamicDrawUsage,
  AdditiveBlending,
} from 'three';
import { Ads } from './ads.js';
import { sfx, unlockAudio, setMuted, isMuted } from './audio.js';
import { makeRng } from './rng.js';

// ---------- constants ----------
const W = 5;            // corridor width
const HH = 2;           // half corridor height (floor y=-2, ceiling y=+2)
const P = 0.7;          // player hitbox size
const PY = HH - P / 2;  // player center y when resting on a wall
const FLIP_TIME = 0.2;  // seconds for a full wall-to-wall flip
const VIEW = 110;       // how far ahead the course is built
const MAX_OBS = 64;
const MILESTONE = 250;
const NEAR_BONUS = 25;
const FORGIVE = 0.08;   // hitbox shrink for fairness

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const BOT = params.has('bot');
const todayUTC = () => new Date().toISOString().slice(0, 10);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const speedAt = (d) => 11 + 13 * (1 - Math.exp(-d / 1200)); // m/s, deterministic per distance

// ---------- renderer / scene ----------
const canvas = $('game');
const DPR = Math.min(window.devicePixelRatio || 1, 2);
const renderer = new WebGLRenderer({ canvas, antialias: DPR < 1.5, powerPreference: 'high-performance', preserveDrawingBuffer: BOT });
renderer.setPixelRatio(DPR);
const scene = new Scene();
const bg = new Color('#12081f');
scene.fog = new Fog(bg, 16, VIEW - 12);
renderer.setClearColor(bg);

const camera = new PerspectiveCamera(70, 1, 0.1, VIEW + 20);
const rig = new Group();
rig.add(camera);
scene.add(rig);
const CAM = { x: 0, y: -0.45, z: 4.2 };
camera.position.set(CAM.x, CAM.y, CAM.z);
camera.lookAt(0, -1.15, -12);

scene.add(new HemisphereLight(0xffffff, 0x6a5a9a, 1.1));
const sun = new DirectionalLight(0xffffff, 1.0);
sun.position.set(0.4, 0.6, 1);
scene.add(sun);

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 150));
if (window.visualViewport) window.visualViewport.addEventListener('resize', resize);
resize();

// ---------- corridor ----------
const L = VIEW + 20;
const gridCanvas = document.createElement('canvas');
gridCanvas.width = gridCanvas.height = 64;
{
  const g = gridCanvas.getContext('2d');
  g.fillStyle = '#262030'; g.fillRect(0, 0, 64, 64);
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, 64, 3); g.fillRect(0, 0, 3, 64);
}
const TILE = 2;
const wallTextures = [];
function wall(width, rotate) {
  const tex = new CanvasTexture(gridCanvas);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.repeat.set(width / 1.25, L / TILE);
  wallTextures.push(tex);
  const geo = new PlaneGeometry(width, L);
  geo.rotateX(-Math.PI / 2); // lie flat, +v runs toward -z
  rotate(geo);
  const m = new Mesh(geo, new MeshBasicMaterial({ map: tex, color: 0xffffff }));
  m.position.z = -L / 2 + 10;
  scene.add(m);
  return m;
}
const floor = wall(W, (g) => g.translate(0, -HH, 0));
const ceil = wall(W, (g) => { g.rotateZ(Math.PI); g.translate(0, HH, 0); });
const wallL = wall(HH * 2, (g) => { g.rotateZ(-Math.PI / 2); g.translate(-W / 2, 0, 0); });
const wallR = wall(HH * 2, (g) => { g.rotateZ(Math.PI / 2); g.translate(W / 2, 0, 0); });

// neon rails on the 4 corners
const railMat = new MeshBasicMaterial({ color: 0xffffff });
for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
  const r = new Mesh(new BoxGeometry(0.06, 0.06, L), railMat);
  r.position.set(x * (W / 2 - 0.03), y * (HH - 0.03), -L / 2 + 10);
  scene.add(r);
}

// ---------- obstacles (InstancedMesh + pool) ----------
const dummy = new Object3D();
const unitBox = new BoxGeometry(1, 1, 1);
const obsMesh = new InstancedMesh(unitBox, new MeshLambertMaterial({ color: 0xffffff }), MAX_OBS);
const capMesh = new InstancedMesh(unitBox, new MeshBasicMaterial({ color: 0xffffff }), MAX_OBS);
for (const m of [obsMesh, capMesh]) {
  m.instanceMatrix.setUsage(DynamicDrawUsage);
  m.setColorAt(0, new Color());
  m.count = 0;
  m.frustumCulled = false;
  scene.add(m);
}
const pool = Array.from({ length: MAX_OBS }, () => ({}));
let live = [];
function takeObstacle() { return pool.pop() || null; }
function releaseObstacle(o) { pool.push(o); }

// ---------- player ----------
const player = new Mesh(
  new IcosahedronGeometry(0.42, 0),
  new MeshLambertMaterial({ color: 0xffe14d, emissive: 0x7a4a00, flatShading: true })
);
scene.add(player);
const shadow = new Mesh(new CircleGeometry(0.42, 16), new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.45, depthWrite: false }));
scene.add(shadow);

// ---------- speed lines ----------
const LINES = 40;
const lineMesh = new InstancedMesh(new BoxGeometry(0.035, 0.035, 1),
  new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, blending: AdditiveBlending, depthWrite: false }), LINES);
lineMesh.instanceMatrix.setUsage(DynamicDrawUsage);
lineMesh.frustumCulled = false;
scene.add(lineMesh);
const lines = Array.from({ length: LINES }, () => placeLine({}, Math.random() * VIEW));
function placeLine(l, s) {
  l.s = s;
  if (Math.random() < 0.5) { l.x = (Math.random() < 0.5 ? -1 : 1) * (W / 2 - 0.25); l.y = (Math.random() * 2 - 1) * (HH - 0.3); }
  else { l.y = (Math.random() < 0.5 ? -1 : 1) * (HH - 0.25); l.x = (Math.random() * 2 - 1) * (W / 2 - 0.3); }
  return l;
}

// ---------- death particles ----------
const PARTS = 28;
const partMesh = new InstancedMesh(new BoxGeometry(0.16, 0.16, 0.16), new MeshBasicMaterial({ color: 0xffffff }), PARTS);
partMesh.instanceMatrix.setUsage(DynamicDrawUsage);
partMesh.setColorAt(0, new Color());
partMesh.count = 0;
partMesh.frustumCulled = false;
scene.add(partMesh);
const parts = Array.from({ length: PARTS }, () => ({ x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, r: 0 }));
let partLife = 0;
const partColors = [new Color(0xffe14d), new Color(0xff3fa4), new Color(0x35e0ff), new Color(0xffffff)];
for (let i = 0; i < PARTS; i++) partMesh.setColorAt(i, partColors[i % 4]);

// ---------- colors / theme ----------
const C = { floor: new Color(), ceil: new Color(), obsF: new Color(), obsC: new Color(), capF: new Color(), capC: new Color(), rail: new Color() };
let hue = 0.86, hueTarget = 0.86;
function applyTheme() {
  const h = ((hue % 1) + 1) % 1, h2 = (h + 0.5) % 1;
  bg.setHSL(h, 0.55, 0.07);
  renderer.setClearColor(bg);
  scene.fog.color.copy(bg);
  C.floor.setHSL(h, 0.9, 0.55); C.ceil.setHSL(h2, 0.9, 0.55);
  C.obsF.setHSL(h, 0.8, 0.32); C.obsC.setHSL(h2, 0.8, 0.32);
  C.capF.setHSL(h, 1, 0.85); C.capC.setHSL(h2, 1, 0.85);
  floor.material.color.copy(C.floor); ceil.material.color.copy(C.ceil);
  wallL.material.color.setHSL(h, 0.35, 0.4); wallR.material.color.setHSL(h2, 0.35, 0.4);
  railMat.color.setHSL(h, 0.4, 0.85);
}

// ---------- game state ----------
let state = 'menu'; // menu | play | dead | ad | paused
let mode = 'endless', seed = '', rng = Math.random;
let d = 0, speed = 8, gtime = 0;
let side = -1, playerY = -PY, flipStartY = -PY, flipT = 1, flipDur = FLIP_TIME, flipFrom = -1, flipStartTime = -9;
let flips = 0, nearMisses = 0, nextSpawn = 0, lastSide = -1, lastMilestone = 0;
let reviveUsed = false, invuln = 0, deadAt = 0;
let roll = 0, rollTarget = 0, shake = 0, fovKick = 0, squash = 0, slowmo = 0, timeScale = 1;

const score = () => Math.floor(d) + nearMisses * NEAR_BONUS;
const bestKey = () => (mode === 'daily' ? `gfr_best_daily_${seed}` : mode === 'challenge' ? `gfr_best_seed_${seed}` : 'gfr_best_endless');
const getBest = (k = bestKey()) => parseInt(localStorage.getItem(k) || '0', 10);

function startRun(newMode, newSeed) {
  mode = newMode;
  seed = newSeed ?? (mode === 'daily' ? `daily-${todayUTC()}` : Math.random().toString(36).slice(2, 8));
  rng = makeRng(seed);
  for (const o of live) releaseObstacle(o);
  live = [];
  d = 0; gtime = 0; flips = 0; nearMisses = 0; lastMilestone = 0;
  side = -1; playerY = -PY; flipT = 1; flipFrom = -1; flipStartTime = -9;
  nextSpawn = 38; lastSide = 1;
  reviveUsed = false; invuln = 0; partLife = 0; partMesh.count = 0;
  roll = rollTarget = 0; shake = 0; slowmo = 0; timeScale = 1; squash = 0;
  hue = hueTarget = 0.86;
  player.visible = true;
  show('menu', false); show('over', false); show('paused', false); show('hud', true);
  $('modeTag').textContent = mode === 'daily' ? `Daily · ${todayUTC()}` : mode === 'challenge' ? `Friend's run · ${seed}` : 'Endless';
  state = 'play';
  Ads.gameplayStart();
}

function spawnNext() {
  const o = takeObstacle();
  if (!o) { nextSpawn += 5; return; }
  const s = nextSpawn;
  const v = speedAt(s);
  const diff = Math.min(1, s / 2500);
  o.s = s;
  o.len = 1 + rng() * (2.2 + diff * 2.5);
  o.side = rng() < 0.58 + diff * 0.2 ? -lastSide : lastSide;
  o.h = 0.9 + rng() * 0.5;
  o.reached = false; o.passed = false; o.nm = false; o.minClear = 9;
  live.push(o);
  // gap must always allow a flip (+reaction margin) at the speed the player will have here
  const minGap = v * (FLIP_TIME + 0.24 - diff * 0.08) + P + 0.4;
  const gap = minGap * (1 + rng() * (1.7 - diff * 0.9));
  nextSpawn = s + o.len + gap;
  lastSide = o.side;
}

function flip() {
  flipFrom = side;
  side = -side;
  flipStartY = playerY;
  flipDur = FLIP_TIME * Math.max(0.25, Math.abs(side * PY - playerY) / (2 * PY));
  flipT = 0;
  flipStartTime = gtime;
  flips++;
  rollTarget += Math.PI;
  fovKick = 1;
  sfx.flip(side > 0);
}

function nearMiss() {
  nearMisses++;
  slowmo = 0.12;
  popup(`NEAR MISS +${NEAR_BONUS}`);
  sfx.nearMiss();
  if (navigator.vibrate) navigator.vibrate(12);
}

function die() {
  state = 'dead';
  deadAt = performance.now();
  shake = 0.7;
  player.visible = false;
  partLife = 1.4;
  partMesh.count = PARTS;
  for (const p of parts) {
    p.x = 0; p.y = playerY; p.z = 0;
    p.vx = (Math.random() - 0.5) * 8; p.vy = (Math.random() - 0.5) * 8 - side * 2; p.vz = (Math.random() - 0.2) * 9; p.r = Math.random() * 6;
  }
  $('flash').classList.remove('hit'); void $('flash').offsetWidth; $('flash').classList.add('hit');
  sfx.death();
  if (navigator.vibrate) navigator.vibrate(90);
  Ads.registerDeath();
  Ads.gameplayStop();
  const sc = score(), prev = getBest();
  const isNew = sc > prev;
  if (isNew) localStorage.setItem(bestKey(), String(sc));
  $('ovScore').textContent = sc;
  $('ovBest').innerHTML = isNew ? '<span class="newbest">★ NEW BEST ★</span>' : `Best ${prev}`;
  $('ovStats').textContent = `${flips} flips · ${Math.floor(d)}m · ${nearMisses} near misses`;
  $('btnRevive').classList.toggle('hidden', reviveUsed);
  setTimeout(() => { if (state === 'dead') { show('over', true); show('hud', false); } }, 380);
}

function revive() {
  reviveUsed = true;
  const clearTo = d + speed * 1.6 + 4;
  live = live.filter((o) => {
    const kill = o.s < clearTo && o.s + o.len > d - 3;
    if (kill) releaseObstacle(o);
    return !kill;
  });
  invuln = 1.6;
  flipT = 1; playerY = side * PY;
  partLife = 0; partMesh.count = 0;
  player.visible = true;
  show('over', false); show('hud', true);
  state = 'play';
  sfx.revive();
  Ads.gameplayStart();
}

async function retry() {
  state = 'ad';
  await Ads.beforeRestart();
  startRun(mode, mode === 'endless' ? undefined : seed);
}

function goMenu() {
  state = 'menu';
  for (const o of live) releaseObstacle(o);
  live = [];
  player.visible = true; side = -1; playerY = -PY; flipT = 1; roll = rollTarget = 0; partMesh.count = 0;
  show('over', false); show('hud', false); show('menu', true);
  refreshMenu();
}

// ---------- UI helpers ----------
function show(id, on) { $(id).classList.toggle('hidden', !on); }
function popup(text) { const el = $('popup'); el.textContent = text; el.classList.remove('show'); void el.offsetWidth; el.classList.add('show'); }
let toastT;
function toast(text) { const el = $('toast'); el.textContent = text; el.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('show'), 1800); }
const hudCache = {};
function setText(id, v) { if (hudCache[id] !== v) { hudCache[id] = v; $(id).textContent = v; } }

const seedParam = (params.get('seed') || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32);
function refreshMenu() {
  $('btnDaily').textContent = `📅 Daily Challenge · ${todayUTC()}`;
  const be = getBest('gfr_best_endless'), bd = getBest(`gfr_best_daily_daily-${todayUTC()}`);
  $('menuBest').textContent = `Best endless ${be} · Today's daily ${bd}`;
  show('challengeBox', !!seedParam);
}

async function share() {
  const url = `${location.origin}${location.pathname}?seed=${encodeURIComponent(seed)}`;
  const prefix = mode === 'daily' ? `Daily ${todayUTC()}: ` : '';
  const text = `${prefix}I flipped ${flips} times in Gravity Flip Runner 🌀 ${Math.floor(d)}m, score ${score()}. Same course — beat me:`;
  try {
    if (navigator.share) { await navigator.share({ title: 'Gravity Flip Runner', text, url }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const full = `${text} ${url}`;
  try { await navigator.clipboard.writeText(full); toast('Copied to clipboard!'); }
  catch {
    const ta = document.createElement('textarea'); ta.value = full; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('Copied to clipboard!'); } catch { toast('Copy failed'); }
    ta.remove();
  }
}

// ---------- input ----------
function onPress(e) {
  unlockAudio();
  const t = e.target;
  if (t && t.closest && t.closest('button, .ad-overlay, a')) return;
  if (e.cancelable) e.preventDefault();
  if (state === 'play') flip();
  else if (state === 'dead') { if (performance.now() - deadAt > 400) retry(); }
  else if (state === 'paused') { state = 'play'; show('paused', false); Ads.gameplayStart(); }
}
window.addEventListener('pointerdown', onPress, { passive: false });
window.addEventListener('keydown', (e) => {
  if (e.repeat) return;
  if (['Space', 'ArrowUp', 'ArrowDown', 'KeyW', 'Enter'].includes(e.code)) {
    e.preventDefault();
    unlockAudio();
    if (state === 'menu') startRun(seedParam ? (seedParam === `daily-${todayUTC()}` ? 'daily' : 'challenge') : 'endless', seedParam || undefined);
    else onPress(e);
  }
});
// block scroll / zoom / double-tap / long-press menus
const notButton = (e) => !(e.target.closest && e.target.closest('button'));
document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchend', (e) => { if (notButton(e)) e.preventDefault(); }, { passive: false });
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state === 'play') { state = 'paused'; show('paused', true); Ads.gameplayStop(); }
});

const click = (id, fn) => $(id).addEventListener('click', (e) => { e.stopPropagation(); unlockAudio(); sfx.click(); fn(); });
click('btnEndless', () => startRun('endless'));
click('btnDaily', () => startRun('daily'));
click('btnChallenge', () => startRun(seedParam === `daily-${todayUTC()}` ? 'daily' : 'challenge', seedParam));
click('btnShare', share);
click('btnMenu', goMenu);
click('btnRevive', async () => {
  if (reviveUsed || state !== 'dead') return;
  state = 'ad';
  const ok = await Ads.rewarded();
  if (ok) revive(); else { state = 'dead'; deadAt = 0; }
});
const muteBtn = $('mute');
const syncMute = () => (muteBtn.textContent = isMuted() ? '🔇' : '🔊');
muteBtn.addEventListener('click', (e) => { e.stopPropagation(); setMuted(!isMuted()); syncMute(); });
syncMute();

// ---------- simulation ----------
function stepPlay(dt) {
  speed = speedAt(d);
  d += speed * dt;
  gtime += dt;
  while (nextSpawn < d + VIEW) spawnNext();

  if (flipT < 1) {
    flipT = Math.min(1, flipT + dt / flipDur);
    playerY = flipStartY + (side * PY - flipStartY) * ease(flipT);
    if (flipT >= 1) { squash = 1; sfx.land(); }
  }
  if (invuln > 0) invuln -= dt;

  if (BOT && flipT >= 1) {
    for (const o of live) {
      if (o.s + o.len < d - P / 2) continue;
      if (o.side === side && o.s - d < speed * 0.32 + 1.2) { flip(); break; }
      if (o.s - d > speed * 0.6) break;
    }
  }

  const pz0 = d - P / 2 + FORGIVE, pz1 = d + P / 2 - FORGIVE;
  const py0 = playerY - P / 2 + FORGIVE, py1 = playerY + P / 2 - FORGIVE;
  for (const o of live) {
    if (o.s > pz1 + 1) break; // obstacles are sorted by s
    if (!o.reached && o.s <= d + P / 2) {
      o.reached = true;
      if (!o.nm && invuln <= 0 && o.side === flipFrom && gtime - flipStartTime < 0.28) { o.nm = true; nearMiss(); }
    }
    const oz0 = o.s, oz1 = o.s + o.len;
    if (pz1 > oz0 && pz0 < oz1) {
      const oy0 = o.side < 0 ? -HH : HH - o.h, oy1 = o.side < 0 ? -HH + o.h : HH;
      if (py1 > oy0 && py0 < oy1) { if (invuln <= 0) { die(); return; } }
      else o.minClear = Math.min(o.minClear, o.side < 0 ? py0 - oy1 : oy0 - py1);
    }
    if (!o.passed && oz1 < pz0) {
      o.passed = true;
      if (!o.nm && o.minClear < 0.45 && invuln <= 0) { o.nm = true; nearMiss(); }
    }
  }
  while (live.length && live[0].s + live[0].len < d - 8) releaseObstacle(live.shift());

  const m = Math.floor(d / MILESTONE);
  if (m > lastMilestone) { lastMilestone = m; hueTarget += 0.13; popup(`${m * MILESTONE}m!`); sfx.milestone(); }

  setText('score', String(score()));
  setText('flips', String(flips));
  setText('dist', String(Math.floor(d)));
}

let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const rdt = Math.min(0.05, (now - last) / 1000);
  last = now;

  if (slowmo > 0) { slowmo -= rdt; timeScale = 0.35; } else timeScale += (1 - timeScale) * Math.min(1, rdt * 10);
  const dt = rdt * timeScale;

  if (state === 'play') stepPlay(dt);
  else if (state === 'menu') { speed = 7; d += speed * rdt; playerY = -PY; }
  if (state === 'paused') { renderer.render(scene, camera); return; }

  // theme
  hue += (hueTarget - hue) * Math.min(1, rdt * 2);
  applyTheme();

  // scrolling grid
  const off = (d / TILE) % 1;
  for (const t of wallTextures) t.offset.y = off;

  // obstacles -> instances
  let n = 0;
  for (const o of live) {
    const zc = -(o.s + o.len / 2 - d);
    if (zc < -VIEW) break;
    dummy.rotation.set(0, 0, 0);
    dummy.position.set(0, o.side * (HH - o.h / 2), zc);
    dummy.scale.set(W * 0.96, o.h, o.len);
    dummy.updateMatrix();
    obsMesh.setMatrixAt(n, dummy.matrix);
    obsMesh.setColorAt(n, o.side < 0 ? C.obsF : C.obsC);
    // glowing strip along the leading inner edge (what you must clear)
    dummy.position.set(0, o.side * (HH - o.h), zc + o.len / 2);
    dummy.scale.set(W * 0.97, 0.12, 0.16);
    dummy.updateMatrix();
    capMesh.setMatrixAt(n, dummy.matrix);
    capMesh.setColorAt(n, o.side < 0 ? C.capF : C.capC);
    n++;
  }
  obsMesh.count = capMesh.count = n;
  for (const m of [obsMesh, capMesh]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }

  // speed lines
  const stretch = 0.4 + speed * 0.13;
  for (let i = 0; i < LINES; i++) {
    const l = lines[i];
    let z = -(l.s - d);
    if (z > 6) { placeLine(l, d + 25 + Math.random() * (VIEW - 25)); z = -(l.s - d); }
    dummy.rotation.set(0, 0, 0);
    dummy.position.set(l.x, l.y, z);
    dummy.scale.set(1, 1, stretch);
    dummy.updateMatrix();
    lineMesh.setMatrixAt(i, dummy.matrix);
  }
  lineMesh.instanceMatrix.needsUpdate = true;
  lineMesh.material.opacity = clamp((speed - 6) / 18, 0.12, 0.6);

  // player
  squash = Math.max(0, squash - rdt * 6);
  player.position.set(0, playerY, 0);
  player.rotation.x -= speed * rdt * 0.9 * -side;
  player.rotation.z = roll * 0.5;
  player.scale.set(1 + 0.3 * squash, 1 - 0.35 * squash, 1 + 0.3 * squash);
  if (invuln > 0 && state === 'play') player.visible = Math.floor(invuln * 14) % 2 === 0;
  else if (state === 'play') player.visible = true;
  const wallSide = playerY < 0 ? -1 : 1;
  shadow.visible = player.visible;
  shadow.position.set(0, wallSide * (HH - 0.015), 0);
  shadow.rotation.set(wallSide < 0 ? -Math.PI / 2 : Math.PI / 2, 0, 0);
  const sh = clamp(1 - Math.abs(playerY - wallSide * HH) / (2 * HH), 0.2, 1);
  shadow.scale.setScalar(sh);
  shadow.material.opacity = 0.5 * sh;

  // particles
  if (partLife > 0) {
    partLife -= rdt;
    const down = side; // gravity pulls toward the wall the player was on
    for (let i = 0; i < PARTS; i++) {
      const p = parts[i];
      p.vy += 18 * down * rdt;
      p.x += p.vx * rdt; p.y += p.vy * rdt; p.z += p.vz * rdt;
      if (Math.abs(p.y) > HH - 0.08) { p.y = Math.sign(p.y) * (HH - 0.08); p.vy *= -0.4; }
      if (Math.abs(p.x) > W / 2 - 0.08) { p.x = Math.sign(p.x) * (W / 2 - 0.08); p.vx *= -0.5; }
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.r * partLife, p.r, 0);
      dummy.scale.setScalar(clamp(partLife, 0, 1));
      dummy.updateMatrix();
      partMesh.setMatrixAt(i, dummy.matrix);
    }
    partMesh.instanceMatrix.needsUpdate = true;
    if (partLife <= 0) partMesh.count = 0;
  }

  // camera: roll follows gravity, shake, fov punch
  roll += (rollTarget - roll) * (1 - Math.exp(-rdt * 15));
  rig.rotation.z = roll;
  shake = Math.max(0, shake - rdt * 1.3);
  const s2 = shake * shake;
  camera.position.set(CAM.x + (Math.random() - 0.5) * s2, CAM.y + (Math.random() - 0.5) * s2, CAM.z);
  fovKick = Math.max(0, fovKick - rdt * 5);
  const baseFov = camera.aspect < 1 ? 80 : 66;
  camera.fov = baseFov + (speed - 11) * 0.55 + fovKick * 4;
  camera.updateProjectionMatrix();

  renderer.render(scene, camera);
}

// ---------- boot ----------
refreshMenu();
applyTheme();
Ads.init();
requestAnimationFrame(frame);
if (import.meta.env.PROD && 'serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}
if (BOT) startRun(seedParam ? 'challenge' : 'endless', seedParam || 'demo');

// debug/test hook
window.__gfr = { get state() { return state; }, get score() { return score(); }, get flips() { return flips; }, get d() { return d; }, startRun, flip };
