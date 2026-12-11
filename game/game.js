"use strict";

const $ = (id) => document.getElementById(id);
const canvas = $("board");
const ctx = canvas.getContext("2d");
const S = 560; // logical board size in px
const SAVE_KEY = "lumen-link.progress";
const MUTE_KEY = "lumen-link.muted";
const HINTS = 3;
const WRAP_FROM = 16;

// ?demo solves puzzles automatically without saving (used to record trailers).
// Optional: &levels=5,16,7 picks the campaign levels it plays in order.
const params = new URLSearchParams(location.search);
const DEMO = params.has("demo");
const DEMO_LEVELS = (params.get("levels") || "5,16,6").split(",").map(Number).filter((n) => n > 0);

// Connection bits: N=1, E=2, S=4, W=8. Rotating clockwise shifts each bit one step.
const DIRS = [
  { bit: 1, dx: 0, dy: -1, opp: 4 },
  { bit: 2, dx: 1, dy: 0, opp: 8 },
  { bit: 4, dx: 0, dy: 1, opp: 1 },
  { bit: 8, dx: -1, dy: 0, opp: 2 },
];
const rotCW = (m) => ((m << 1) | (m >> 3)) & 15;
const rotCCW = (m) => ((m >> 1) | (m << 3)) & 15;
const degreeOf = (m) => (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1);

function fitCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = S * dpr;
  canvas.height = S * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
fitCanvas();
addEventListener("resize", fitCanvas);

// Seeded RNG so a level number always produces the same puzzle.
function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- persistence ----------
function loadProgress() {
  try {
    const p = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (p && Number.isInteger(p.unlocked)) {
      return { unlocked: p.unlocked, stars: p.stars || {}, best: p.best || {}, daily: p.daily || {} };
    }
  } catch { /* ignore */ }
  return { unlocked: 1, stars: {}, best: {}, daily: {} };
}
function saveProgress() {
  if (DEMO) return;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(progress)); } catch { /* ignore */ }
}
function loadMuted() { try { return localStorage.getItem(MUTE_KEY) === "1"; } catch { return false; } }

const progress = loadProgress();

// ---------- audio ----------
let audio = null;
let muted = loadMuted();

function beep(freq, dur, type = "sine", vol = 0.08, slideTo = 0) {
  if (muted || DEMO) return;
  if (!audio) {
    try { audio = new AudioContext(); } catch { return; }
  }
  if (audio.state === "suspended") audio.resume();
  const t = audio.currentTime;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  gain.gain.setValueAtTime(vol, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(gain).connect(audio.destination);
  osc.start(t);
  osc.stop(t + dur);
}
function seq(notes, gap, type = "triangle", vol = 0.08, dur = 0.14) {
  notes.forEach((f, i) => setTimeout(() => beep(f, dur, type, vol), i * gap));
}

const sfx = {
  rotate: () => beep(420, 0.05, "square", 0.03),
  connect: (frac) => beep(440 + frac * 660, 0.16, "triangle", 0.07),
  lamp: () => beep(1320, 0.12, "sine", 0.05),
  lock: (on) => beep(on ? 300 : 220, 0.08, "square", 0.04),
  hint: () => seq([660, 990], 80, "sine", 0.06),
  undo: () => beep(360, 0.07, "triangle", 0.05, 260),
  solve: () => seq([523, 659, 784, 1047, 1319], 80, "triangle", 0.08, 0.2),
};

// ---------- state ----------
let mode = "campaign"; // campaign | daily
let level = progress.unlocked;
let size, wrap, src, solution, solDepth, tiles, locked, spin, glow, flash, powered, dist, parentDir;
let moves, par, solved, history, hintsLeft, hintUsed, timeStart, timeEnd, earned;
let lockMode = false;
let sparks = [];
let demoT = 0;
let demoIdx = 0;
let demoHeld = false;
let solvedAt = 0;

function gridSize(lv) { return Math.min(8, 4 + Math.floor((lv - 1) / 3)); }

// Levels 1-15 keep their original seeds; from level 16 the board wraps around its edges.
function levelConfig(lv) {
  if (lv < WRAP_FROM) return { size: gridSize(lv), wrap: false, seed: lv * 7919 + 17 };
  return { size: Math.min(8, 5 + Math.floor((lv - WRAP_FROM) / 3)), wrap: true, seed: lv * 7919 + 17 };
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function dailyConfig() {
  const seed = Number(todayKey().replaceAll("-", ""));
  return { size: 6, wrap: true, seed: seed * 31 + 7 };
}

function neighbor(i, d) {
  let x = (i % size) + d.dx;
  let y = ((i / size) | 0) + d.dy;
  if (wrap) {
    x = (x + size) % size;
    y = (y + size) % size;
  } else if (x < 0 || y < 0 || x >= size || y >= size) {
    return -1;
  }
  return y * size + x;
}

// Random-frontier spanning tree: every cell is reachable from the source through exactly one path,
// which guarantees the puzzle is solvable and that "all cells powered" means no loose ends.
function generate(cfg) {
  const rng = mulberry32(cfg.seed);
  size = cfg.size;
  wrap = cfg.wrap;
  const n = size * size;
  src = Math.floor(size / 2) * size + Math.floor(size / 2);
  solution = new Array(n).fill(0);
  solDepth = new Array(n).fill(0);
  const visited = new Array(n).fill(false);
  const frontier = [];
  const pushEdges = (i) => {
    for (const d of DIRS) {
      const j = neighbor(i, d);
      if (j >= 0) frontier.push([i, j, d]);
    }
  };
  visited[src] = true;
  pushEdges(src);
  while (frontier.length) {
    const k = (rng() * frontier.length) | 0;
    const [from, to, d] = frontier[k];
    frontier[k] = frontier[frontier.length - 1];
    frontier.pop();
    if (visited[to]) continue;
    visited[to] = true;
    solution[from] |= d.bit;
    solution[to] |= d.opp;
    solDepth[to] = solDepth[from] + 1;
    pushEdges(to);
  }

  tiles = solution.slice();
  par = 0;
  for (let i = 0; i < n; i++) {
    const turns = (rng() * 4) | 0;
    for (let t = 0; t < turns; t++) tiles[i] = rotCW(tiles[i]);
    par += minTurns(tiles[i], solution[i]);
  }
  // A scramble that happens to be solved would be a free level; twist one non-symmetric tile.
  if (par === 0) {
    const i = tiles.findIndex((m) => rotCW(m) !== m);
    tiles[i] = rotCW(tiles[i]);
    par = minTurns(tiles[i], solution[i]);
  }
  locked = new Array(n).fill(false);
  spin = new Array(n).fill(0);
  glow = new Array(n).fill(0);
  flash = new Array(n).fill(0);
  history = [];
  hintsLeft = HINTS;
  hintUsed = false;
  moves = 0;
  timeStart = 0;
  timeEnd = 0;
  earned = 0;
  solved = false;
  sparks = [];
  powered = new Array(n).fill(false);
  computePower();
}

// Clockwise single rotations from mask `m` to `target` (0-3), or -1 if unreachable.
function cwTurns(m, target) {
  for (let k = 0; k < 4; k++) {
    if (m === target) return k;
    m = rotCW(m);
  }
  return -1;
}
// Fewest single rotations (either direction) from mask `m` to `target`.
function minTurns(m, target) {
  const cw = cwTurns(m, target);
  return Math.min(cw, 4 - cw) % 4;
}

// BFS from the core; records each powered tile's depth and the arm that leads back to its parent.
function computePower() {
  const n = size * size;
  powered = new Array(n).fill(false);
  dist = new Array(n).fill(0);
  parentDir = new Array(n).fill(-1);
  const queue = [src];
  powered[src] = true;
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q];
    for (let k = 0; k < 4; k++) {
      const d = DIRS[k];
      if (!(tiles[i] & d.bit)) continue;
      const j = neighbor(i, d);
      if (j < 0 || powered[j] || !(tiles[j] & d.opp)) continue;
      powered[j] = true;
      dist[j] = dist[i] + 1;
      parentDir[j] = (k + 2) % 4;
      queue.push(j);
    }
  }
}

function starsFor(m) {
  const s = m <= par ? 3 : m <= Math.ceil(par * 1.5) ? 2 : 1;
  return hintUsed ? Math.min(2, s) : s;
}

function elapsedSec() {
  if (!timeStart) return 0;
  return ((solved ? timeEnd : performance.now()) - timeStart) / 1000;
}
function fmtTime(sec) {
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function tileCenter(i) {
  const cell = S / size;
  return [(i % size) * cell + cell / 2, ((i / size) | 0) * cell + cell / 2];
}

function burst(i, color, n, speed = 1) {
  const [x, y] = tileCenter(i);
  for (let k = 0; k < n; k++) {
    const a = Math.random() * Math.PI * 2;
    const v = (40 + Math.random() * 140) * speed;
    sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 0.5 + Math.random() * 0.5, color });
  }
}

// ---------- actions ----------
function turn(i, ccw) {
  tiles[i] = ccw ? rotCCW(tiles[i]) : rotCW(tiles[i]);
  spin[i] += ccw ? Math.PI / 2 : -Math.PI / 2;
}

function afterChange() {
  const before = powered;
  computePower();
  let newly = 0;
  for (let i = 0; i < powered.length; i++) {
    if (!powered[i] || before[i]) continue;
    newly++;
    flash[i] = 1;
    if (degreeOf(tiles[i]) === 1) {
      burst(i, "#ffe066", 8);
      sfx.lamp();
    }
  }
  if (newly) sfx.connect(powered.filter(Boolean).length / powered.length);
  if (powered.every(Boolean)) onSolved();
  updateUi();
}

function startClock() { if (!timeStart) timeStart = performance.now(); }

function rotate(i, ccw) {
  if (solved || locked[i] || tiles[i] === 15) return;
  turn(i, ccw);
  history.push({ i, ccw });
  moves++;
  startClock();
  sfx.rotate();
  afterChange();
}

function undo() {
  if (solved) return;
  // Tiles rotate independently, so entries for tiles that are now locked can simply be dropped.
  while (history.length) {
    const h = history.pop();
    if (locked[h.i]) continue;
    turn(h.i, !h.ccw);
    moves = Math.max(0, moves - 1);
    sfx.undo();
    afterChange();
    return;
  }
}

function toggleLock(i) {
  if (solved) return;
  locked[i] = !locked[i];
  sfx.lock(locked[i]);
}

// Turns the wrong tile closest to the core into its solved orientation and locks it.
function hint() {
  if (solved || hintsLeft <= 0) return;
  let pick = -1;
  for (let i = 0; i < tiles.length; i++) {
    if (tiles[i] === solution[i]) continue;
    if (pick < 0 || solDepth[i] < solDepth[pick]) pick = i;
  }
  if (pick < 0) return;
  const k = minTurns(tiles[pick], solution[pick]);
  moves += k;
  spin[pick] += (Math.PI / 2) * k;
  tiles[pick] = solution[pick];
  locked[pick] = true;
  flash[pick] = 1.5;
  hintsLeft--;
  hintUsed = true;
  history = history.filter((h) => h.i !== pick);
  burst(pick, "#ffb347", 12);
  startClock();
  sfx.hint();
  afterChange();
}

function onSolved() {
  solved = true;
  solvedAt = performance.now();
  timeEnd = performance.now();
  if (!timeStart) timeStart = timeEnd;
  earned = starsFor(moves);
  const t = elapsedSec();
  for (let i = 0; i < tiles.length; i++) if (degreeOf(tiles[i]) === 1) burst(i, i % 2 ? "#7df9ff" : "#ffe066", 10, 1.4);
  burst(src, "#ffb347", 30, 2);
  sfx.solve();

  if (DEMO) {
    setTimeout(() => {
      demoIdx = (demoIdx + 1) % DEMO_LEVELS.length;
      gotoLevel(DEMO_LEVELS[demoIdx]);
    }, 1700);
    return;
  }

  let bestText = "";
  if (mode === "campaign") {
    const prev = progress.best[level];
    progress.stars[level] = Math.max(progress.stars[level] || 0, earned);
    progress.unlocked = Math.max(progress.unlocked, level + 1);
    progress.best[level] = { m: Math.min(prev?.m ?? Infinity, moves), t: Math.min(prev?.t ?? Infinity, t) };
    bestText = prev ? `최고 기록 ${progress.best[level].m}번 · ${fmtTime(progress.best[level].t)}` : "첫 클리어!";
    $("next").textContent = "다음 레벨 →";
  } else {
    const key = todayKey();
    const prev = progress.daily[key];
    progress.daily[key] = {
      m: Math.min(prev?.m ?? Infinity, moves),
      t: Math.min(prev?.t ?? Infinity, t),
      s: Math.max(prev?.s ?? 0, earned),
    };
    bestText = `오늘의 최고 기록 ${progress.daily[key].m}번 · ${fmtTime(progress.daily[key].t)} · 내일 새 퍼즐`;
    $("next").textContent = "캠페인으로 →";
  }
  saveProgress();
  $("stars").innerHTML = [1, 2, 3].map((k) => `<span class="${k <= earned ? "" : "off"}">★</span>`).join("");
  $("result").textContent = `${moves}번 이동 · 기준 ${par} · ${fmtTime(t)}`;
  $("bestLine").textContent = bestText + (hintUsed ? " · 힌트 사용(최대 별 2개)" : "");
  setTimeout(() => { if (solved) $("clear").classList.add("show"); }, 600);
}

function gotoLevel(lv) {
  mode = "campaign";
  level = DEMO ? lv : Math.max(1, Math.min(lv, progress.unlocked));
  demoHeld = false;
  $("clear").classList.remove("show");
  generate(levelConfig(level));
  updateUi();
}

function gotoDaily() {
  mode = "daily";
  $("clear").classList.remove("show");
  generate(dailyConfig());
  updateUi();
}

function restart() {
  if (mode === "daily") gotoDaily();
  else gotoLevel(level);
}

function updateUi() {
  const daily = mode === "daily";
  $("modeCampaign").classList.toggle("on", !daily);
  $("modeDaily").classList.toggle("on", daily);
  if (daily) {
    const rec = progress.daily[todayKey()];
    $("levelLabel").innerHTML = `오늘 <b>${todayKey().slice(5).replace("-", "/")}</b>${rec ? ` <b>${"★".repeat(rec.s)}</b>` : ""}`;
  } else {
    $("levelLabel").innerHTML = `레벨 <b>${level}${progress.stars[level] ? ` ${"★".repeat(progress.stars[level])}` : ""}</b>`;
  }
  $("moves").textContent = moves;
  $("par").textContent = par;
  $("time").textContent = fmtTime(elapsedSec());
  $("wrapBadge").hidden = !wrap;
  $("hints").textContent = hintsLeft;
  $("hint").disabled = solved || hintsLeft <= 0;
  $("undo").disabled = solved || !history.length;
  $("lock").classList.toggle("active", lockMode);
  $("prev").disabled = daily || level <= 1;
  $("skip").disabled = daily || level >= progress.unlocked;
  $("prev").hidden = daily;
  $("skip").hidden = daily;
  $("mute").firstChild.textContent = muted ? "소리 꺼짐" : "소리 켜짐";
}

function showLevels() {
  const count = Math.max(20, Math.ceil((progress.unlocked + 2) / 5) * 5);
  const grid = $("levelGrid");
  grid.innerHTML = "";
  for (let lv = 1; lv <= count; lv++) {
    const b = document.createElement("button");
    const st = progress.stars[lv] || 0;
    const cfg = levelConfig(lv);
    b.innerHTML = `<span>${lv}</span><small>${st ? "★".repeat(st) : cfg.wrap ? '<span class="w">WRAP</span>' : `${cfg.size}×${cfg.size}`}</small>`;
    b.disabled = lv > progress.unlocked;
    b.addEventListener("click", () => { $("levels").classList.remove("show"); gotoLevel(lv); });
    grid.appendChild(b);
  }
  $("levels").classList.add("show");
}

// ---------- input ----------
let press = null;

function cellAt(e) {
  const rect = canvas.getBoundingClientRect();
  const x = Math.floor(((e.clientX - rect.left) / rect.width) * size);
  const y = Math.floor(((e.clientY - rect.top) / rect.height) * size);
  if (x < 0 || y < 0 || x >= size || y >= size) return -1;
  return y * size + x;
}

canvas.addEventListener("pointerdown", (e) => {
  if (DEMO) return;
  const i = cellAt(e);
  if (i < 0) return;
  if (e.button === 1) { e.preventDefault(); toggleLock(i); return; }
  if (e.button === 2 || e.shiftKey) { if (lockMode) toggleLock(i); else rotate(i, true); return; }
  // Left click / tap rotates on release so a long press can lock instead.
  press = { i, timer: setTimeout(() => { if (press) { toggleLock(press.i); press = null; } }, 450) };
});
addEventListener("pointerup", (e) => {
  if (!press) return;
  clearTimeout(press.timer);
  const i = press.i;
  press = null;
  if (cellAt(e) !== i) return;
  if (lockMode) toggleLock(i);
  else rotate(i, false);
});
canvas.addEventListener("pointerleave", () => { if (press) { clearTimeout(press.timer); press = null; } });
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

$("next").addEventListener("click", () => (mode === "daily" ? gotoLevel(progress.unlocked) : gotoLevel(level + 1)));
$("prev").addEventListener("click", () => gotoLevel(level - 1));
$("skip").addEventListener("click", () => gotoLevel(level + 1));
$("reset").addEventListener("click", restart);
$("undo").addEventListener("click", undo);
$("hint").addEventListener("click", hint);
$("lock").addEventListener("click", () => { lockMode = !lockMode; updateUi(); });
$("levelsBtn").addEventListener("click", showLevels);
$("closeLevels").addEventListener("click", () => $("levels").classList.remove("show"));
$("modeCampaign").addEventListener("click", () => { if (mode !== "campaign") gotoLevel(progress.unlocked); });
$("modeDaily").addEventListener("click", () => { if (mode !== "daily") gotoDaily(); });
$("mute").addEventListener("click", toggleMute);

function toggleMute() {
  muted = !muted;
  try { localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch { /* ignore */ }
  updateUi();
}

addEventListener("keydown", (e) => {
  if (DEMO) return;
  const k = e.key.toLowerCase();
  if (k === "escape") { $("levels").classList.remove("show"); return; }
  if (k === "r") restart();
  else if (k === "z") undo();
  else if (k === "h") hint();
  else if (k === "l") { lockMode = !lockMode; updateUi(); }
  else if (k === "m") toggleMute();
  else if (e.key === "Enter" && solved) $("next").click();
});

// ---------- demo autopilot ----------
// Rotates wrong tiles toward the solution, nearest to the core first, so the light visibly spreads.
function demoStep(dt) {
  if (solved) return;
  demoT -= dt;
  if (demoT > 0) return;
  demoT = 0.15;
  // Pause once at ~70% lit, like a player taking a look; it also gives the recorder a still frame.
  if (!demoHeld && powered.filter(Boolean).length / powered.length >= 0.7) {
    demoHeld = true;
    demoT = 0.9;
    return;
  }
  let pick = -1;
  for (let i = 0; i < tiles.length; i++) {
    if (tiles[i] === solution[i]) continue;
    if (pick < 0 || solDepth[i] < solDepth[pick]) pick = i;
  }
  if (pick < 0) return;
  rotate(pick, cwTurns(tiles[pick], solution[pick]) > 2);
}

// ---------- rendering ----------
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawTile(i, now, phase) {
  const cell = S / size;
  const x = (i % size) * cell;
  const y = ((i / size) | 0) * cell;
  const cx = x + cell / 2;
  const cy = y + cell / 2;
  const on = powered[i];
  const pad = cell * 0.05;

  ctx.fillStyle = on ? "#18203d" : "#151a2e";
  roundRect(x + pad, y + pad, cell - pad * 2, cell - pad * 2, cell * 0.12);
  ctx.fill();
  if (flash[i] > 0) {
    ctx.fillStyle = `rgba(255,255,255,${Math.min(0.35, flash[i] * 0.3)})`;
    ctx.fill();
  }
  if (locked[i]) {
    ctx.strokeStyle = "rgba(255,179,71,0.75)";
    ctx.lineWidth = 2;
    ctx.stroke();
    const c = cell * 0.16;
    ctx.beginPath();
    ctx.moveTo(x + pad + 4, y + pad + 4 + c); ctx.lineTo(x + pad + 4, y + pad + 4); ctx.lineTo(x + pad + 4 + c, y + pad + 4);
    ctx.moveTo(x + cell - pad - 4 - c, y + cell - pad - 4); ctx.lineTo(x + cell - pad - 4, y + cell - pad - 4); ctx.lineTo(x + cell - pad - 4, y + cell - pad - 4 - c);
    ctx.stroke();
  }

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(spin[i]);
  const len = cell / 2;
  const lw = Math.max(4, cell * 0.14);
  const color = on ? `rgba(125,249,255,${0.75 + 0.25 * glow[i]})` : "#3a4166";
  ctx.lineCap = "round";
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  if (on) { ctx.shadowColor = "#7df9ff"; ctx.shadowBlur = 10 + 10 * glow[i]; }
  ctx.beginPath();
  for (const d of DIRS) {
    if (!(tiles[i] & d.bit)) continue;
    ctx.moveTo(0, 0);
    ctx.lineTo(d.dx * len, d.dy * len);
  }
  ctx.stroke();

  const degree = degreeOf(tiles[i]);
  if (i === src) {
    const pulse = 1 + 0.06 * Math.sin(now / 250);
    ctx.shadowColor = "#ffb347";
    ctx.shadowBlur = 24;
    ctx.fillStyle = "#ffb347";
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
      ctx.lineTo(Math.cos(a) * cell * 0.24 * pulse, Math.sin(a) * cell * 0.24 * pulse);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#fff3d6";
    ctx.beginPath();
    ctx.arc(0, 0, cell * 0.09, 0, Math.PI * 2);
    ctx.fill();
  } else if (degree === 1) {
    ctx.shadowColor = on ? "#ffe066" : "transparent";
    ctx.shadowBlur = on ? 22 : 0;
    ctx.fillStyle = on ? "#ffe066" : "#2a2f4a";
    ctx.beginPath();
    ctx.arc(0, 0, cell * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.shadowBlur = 0;
    ctx.strokeStyle = on ? "#fff7c2" : "#4a5178";
    ctx.stroke();
  } else {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(0, 0, lw * 0.75, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Light pulses flowing outward from the core: in through the parent arm, out through child arms.
  if (on && spin[i] === 0) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.shadowColor = "#ffffff";
    ctx.shadowBlur = 8;
    for (const off of [0, 0.5]) {
      const p = (phase + off) % 1;
      for (let k = 0; k < 4; k++) {
        const d = DIRS[k];
        if (!(tiles[i] & d.bit)) continue;
        let f;
        if (k === parentDir[i]) {
          if (p >= 0.5) continue;
          f = 1 - p * 2; // edge -> center
        } else {
          const j = neighbor(i, d);
          if (j < 0 || parentDir[j] !== (k + 2) % 4 || !powered[j]) continue;
          if (p < 0.5) continue;
          f = (p - 0.5) * 2; // center -> edge
        }
        ctx.beginPath();
        ctx.arc(d.dx * len * f, d.dy * len * f, lw * 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
}

function drawWrapEdges(now) {
  if (!wrap) return;
  ctx.save();
  ctx.strokeStyle = `rgba(125,249,255,${0.35 + 0.15 * Math.sin(now / 400)})`;
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 8]);
  ctx.lineDashOffset = -now / 60;
  roundRect(2, 2, S - 4, S - 4, 12);
  ctx.stroke();
  ctx.restore();
}

function drawDemoClear(now) {
  if (!DEMO || !solved) return;
  const t = (now - solvedAt) / 1000;
  const a = Math.min(1, t * 3) * Math.min(1, Math.max(0, (1.6 - t) * 4));
  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = "rgba(8,10,22,0.55)";
  ctx.fillRect(0, 0, S, S);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.shadowColor = "rgba(255,224,102,0.7)";
  ctx.shadowBlur = 24;
  ctx.fillStyle = "#ffe066";
  const scale = 1 + 0.15 * Math.max(0, 1 - t * 4);
  ctx.font = `bold ${Math.round(56 * scale)}px system-ui, sans-serif`;
  ctx.fillText("CLEAR!", S / 2, S / 2 - 24);
  ctx.font = "bold 44px system-ui, sans-serif";
  ctx.fillText("★".repeat(earned) + "☆".repeat(3 - earned), S / 2, S / 2 + 36);
  ctx.restore();
}

let last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  if (DEMO) demoStep(dt);
  const n = size * size;
  for (let i = 0; i < n; i++) {
    spin[i] *= Math.pow(0.0005, dt); // ease the rotation animation toward 0
    if (Math.abs(spin[i]) < 0.002) spin[i] = 0;
    flash[i] = Math.max(0, flash[i] - dt * 2.5);
    glow[i] += ((powered[i] ? 1 : 0) - glow[i]) * Math.min(1, dt * 6);
    if (solved) glow[i] = 0.5 + 0.5 * Math.sin(now / 200 - ((i % size) + ((i / size) | 0)) * 0.6);
  }
  for (const p of sparks) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= 0.96;
    p.vy *= 0.96;
    p.life -= dt;
  }
  sparks = sparks.filter((p) => p.life > 0);

  ctx.clearRect(0, 0, S, S);
  const phase = (now / 700) % 1;
  for (let i = 0; i < n; i++) drawTile(i, now, phase);
  drawWrapEdges(now);
  for (const p of sparks) {
    ctx.globalAlpha = Math.min(1, p.life * 2);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  drawDemoClear(now);
  if (timeStart && !solved) $("time").textContent = fmtTime(elapsedSec());
  requestAnimationFrame(frame);
}

// Read-only hook for the trailer recorder (tools/capture).
window.lumen = {
  canvas,
  info: () => ({
    mode, level, size, wrap, moves, par, solved, earned,
    lit: powered.filter(Boolean).length,
    total: size * size,
    calm: spin.every((s) => Math.abs(s) < 0.01),
  }),
};

if (DEMO) gotoLevel(DEMO_LEVELS[0]);
else gotoLevel(level);
requestAnimationFrame(frame);
