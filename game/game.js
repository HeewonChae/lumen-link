"use strict";

const $ = (id) => document.getElementById(id);
const canvas = $("board");
const ctx = canvas.getContext("2d");
const S = 560; // logical board size; layout() scales it to the real canvas
const SAVE_KEY = "lumen-link.progress";
const MUTE_KEY = "lumen-link.muted";
const HINTS = 3;
const LONG_PRESS_MS = 450;
const GUIDE_MOVES = 3; // the first level rings the tile to tap for this many moves
const SHORT = 2; // owner value of tiles where the two colours have joined

// A level is open when it starts a chapter, when the level before it is cleared,
// or when an older save had already unlocked it.
const CHAPTERS = [
  { name: "Classic", from: 1, to: 15, note: "One core, solid edges" },
  { name: "Wrap", from: 16, to: 27, note: "Edges join the opposite side" },
  { name: "Twin cores", from: 28, to: 39, note: "Two colours that must not touch" },
  { name: "Twin wrap", from: 40, to: Infinity, note: "Both at once, up to level 99,999" },
];

// One entry per core: the colour of its light, of the core itself and of the lamps it lights.
const LIGHTS = [
  { rgb: "125,249,255", hex: "#7df9ff", core: "#ffb347", coreDot: "#fff3d6", lamp: "#ffe066", lampEdge: "#fff7c2", tile: "#18203d" },
  { rgb: "255,122,217", hex: "#ff7ad9", core: "#c77dff", coreDot: "#f3e3ff", lamp: "#ffb3ec", lampEdge: "#ffe6f8", tile: "#2a1b3a" },
];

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

// Seeded RNG so a level number always produces the same puzzle.
function mulberry32(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- layout ----------
// The board is the largest square that fits the stage; the canvas keeps S logical units across.
function layout() {
  const stage = $("stage");
  const side = Math.max(120, Math.floor(Math.min(stage.clientWidth, stage.clientHeight)));
  $("boardBox").style.width = $("boardBox").style.height = `${side}px`;
  const px = Math.round(side * Math.min(window.devicePixelRatio || 1, 2));
  if (canvas.width !== px) canvas.width = canvas.height = px;
  ctx.setTransform(px / S, 0, 0, px / S, 0, 0);
}
addEventListener("resize", layout);
// The stage also changes size when the tip line appears or the stats wrap.
new ResizeObserver(layout).observe($("stage"));

// ---------- persistence ----------
const SAVE_VERSION = 1;
// The last level, so the level numbers an edited save can bring in stay bounded.
const MAX_LEVEL = 99999;
const isRecord = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const entriesOf = (v) => (isRecord(v) ? Object.entries(v) : []);
const isLevel = (n) => Number.isInteger(n) && n >= 1 && n <= MAX_LEVEL;
// Only the plain spelling of a level number, so "01" cannot stand beside "1".
const isLevelKey = (k) => isLevel(Number(k)) && String(Number(k)) === k;
const isStars = (s) => Number.isInteger(s) && s >= 1 && s <= 3;
const isScore = (r) => isRecord(r) && Number.isInteger(r.m) && r.m >= 0 && Number.isFinite(r.t) && r.t >= 0;
// Times are kept to a tenth of a second so the save stays small.
const tenths = (sec) => Math.round(sec * 10) / 10;

function freshProgress() {
  return { v: SAVE_VERSION, unlocked: 1, last: 1, stars: {}, best: {}, daily: {} };
}

// Players can edit their saves, so keep only what fits the game. A save in the game's own
// localStorage key may predate `v`; it has the same fields.
function readSave(raw) {
  const p = freshProgress();
  if (!isRecord(raw)) return p;
  if (isLevel(raw.unlocked)) p.unlocked = raw.unlocked;
  p.last = isLevel(raw.last) ? raw.last : p.unlocked;
  for (const [k, s] of entriesOf(raw.stars)) if (isLevelKey(k) && isStars(s)) p.stars[k] = s;
  for (const [k, r] of entriesOf(raw.best)) if (isLevelKey(k) && isScore(r)) p.best[k] = { m: r.m, t: tenths(r.t) };
  // Only today's daily result is ever read.
  const today = isRecord(raw.daily) ? raw.daily[todayKey()] : undefined;
  if (isScore(today) && isStars(today.s)) p.daily[todayKey()] = { m: today.m, t: tenths(today.t), s: today.s };
  return p;
}

// The Forkomos save script keeps the save on the player's account on the site, and in
// localStorage anywhere else. Without it, the game keeps its own.
async function loadProgress() {
  if (window.forkomos) return readSave(await window.forkomos.load());
  try {
    return readSave(JSON.parse(localStorage.getItem(SAVE_KEY)));
  } catch {
    return freshProgress();
  }
}
function saveProgress() {
  if (window.forkomos) {
    // Never throws. A save that is not kept leaves the game playable.
    window.forkomos.save(progress).then((result) => {
      if (!result.saved) console.warn(`Progress not saved: ${result.reason}`);
    });
    return;
  }
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(progress)); } catch { /* ignore */ }
}
function loadMuted() { try { return localStorage.getItem(MUTE_KEY) === "1"; } catch { return false; } }

let progress = freshProgress();

function isOpen(lv) {
  return isLevel(lv) && (lv <= progress.unlocked || progress.stars[lv - 1] > 0 || CHAPTERS.some((c) => c.from === lv));
}
function chapterOf(lv) { return CHAPTERS.find((c) => lv >= c.from && lv <= c.to); }
function totalStars() { return Object.values(progress.stars).reduce((a, b) => a + b, 0); }

// ---------- audio ----------
// The AudioContext is created by the first beep, which only ever follows a tap, click or key press.
let audio = null;
let muted = loadMuted();

function beep(freq, dur, type = "sine", vol = 0.08, slideTo = 0) {
  if (muted) return;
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

// Lamps climb a pentatonic scale, so the more lamps are lit the higher the next one rings.
const LAMP_SCALE = [0, 2, 4, 7, 9];
const LAMP_BASE_HZ = 523.25;
const LAMP_TOP_STEP = 14;
function lampNote(k) {
  const step = Math.min(k, LAMP_TOP_STEP);
  return LAMP_BASE_HZ * 2 ** ((LAMP_SCALE[step % 5] + 12 * Math.floor(step / 5)) / 12);
}

const sfx = {
  rotate: () => beep(420, 0.05, "square", 0.03),
  connect: (frac) => beep(330 + frac * 330, 0.14, "triangle", 0.05),
  lamp: (k) => beep(lampNote(k), 0.22, "sine", 0.07),
  lock: (on) => beep(on ? 300 : 220, 0.08, "square", 0.04),
  hint: () => seq([660, 990], 80, "sine", 0.06),
  undo: () => beep(360, 0.07, "triangle", 0.05, 260),
  short: () => beep(110, 0.3, "sawtooth", 0.07, 55),
  solve: () => seq([523, 659, 784, 1047, 1319], 80, "triangle", 0.08, 0.2),
};

// ---------- state ----------
let mode = "campaign"; // campaign | daily
let level = 1;
let size, wrap, twin, cores, lamps, solution, solDepth, tiles, locked, spin, glow, flash;
let owner, powered, dist, parentDir; // owner: -1 dark, 0 or 1 the core that lights the tile, SHORT
let moves, par, solved, history, hintsLeft, hintUsed, timeStart, timeEnd, earned;
let lockMode = false;
let sparks = [];
let ripples = [];
let shake = 0;
let cursor = -1; // keyboard cursor; drawn only while the keyboard is in use
let keyboardActive = false;

const sizeFor = (lv, from, start) => Math.min(8, start + Math.floor((lv - from) / 3));

// Levels below 28 keep the seeds and shapes they have always had, so old saves still match.
function levelConfig(lv) {
  const seed = lv * 7919 + 17;
  if (lv < 16) return { size: sizeFor(lv, 1, 4), wrap: false, twin: false, seed };
  if (lv < 28) return { size: sizeFor(lv, 16, 5), wrap: true, twin: false, seed };
  if (lv < 40) return { size: sizeFor(lv, 28, 5), wrap: false, twin: true, seed };
  return { size: sizeFor(lv, 40, 6), wrap: true, twin: true, seed };
}

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function dailyConfig() {
  const seed = Number(todayKey().replaceAll("-", ""));
  return { size: 6, wrap: true, twin: false, seed: seed * 31 + 7 };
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

// Random-frontier spanning tree: every cell is reachable from its core through exactly one path,
// which guarantees the puzzle is solvable. With two cores the same growth makes two trees that
// never touch, and every arm on the board is used, so there is no room for a stray link.
function generate(cfg) {
  const rng = mulberry32(cfg.seed);
  size = cfg.size;
  wrap = cfg.wrap;
  twin = cfg.twin;
  const n = size * size;
  const at = (x, y) => y * size + x;
  const mid = Math.floor(size / 2);
  cores = twin ? [at(1, 1), at(size - 2, size - 2)] : [at(mid, mid)];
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
  const link = (from, to, d) => {
    visited[to] = true;
    solution[from] |= d.bit;
    solution[to] |= d.opp;
    solDepth[to] = solDepth[from] + 1;
    pushEdges(to);
  };
  for (const c of cores) visited[c] = true;
  if (twin) {
    // Give each core one arm first, so the other tree cannot wall it in and leave it with none.
    for (const c of cores) {
      const d = DIRS[(rng() * 4) | 0];
      link(c, neighbor(c, d), d);
    }
  }
  for (const c of cores) pushEdges(c);
  while (frontier.length) {
    const k = (rng() * frontier.length) | 0;
    const [from, to, d] = frontier[k];
    frontier[k] = frontier[frontier.length - 1];
    frontier.pop();
    if (!visited[to]) link(from, to, d);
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
  lamps = [];
  for (let i = 0; i < n; i++) if (degreeOf(solution[i]) === 1 && !cores.includes(i)) lamps.push(i);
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
  ripples = [];
  shake = 0;
  cursor = cores[0];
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

// BFS from each core; records the powered tile's depth and the arm that leads back to its parent.
// If the first core's light reaches the second core, that whole network is a short circuit and
// counts as dark.
function computePower() {
  const n = size * size;
  owner = new Array(n).fill(-1);
  dist = new Array(n).fill(0);
  parentDir = new Array(n).fill(-1);
  cores.forEach((core, id) => {
    if (owner[core] !== -1) {
      for (let i = 0; i < n; i++) if (owner[i] === 0) owner[i] = SHORT;
      return;
    }
    const queue = [core];
    owner[core] = id;
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q];
      for (let k = 0; k < 4; k++) {
        const d = DIRS[k];
        if (!(tiles[i] & d.bit)) continue;
        const j = neighbor(i, d);
        if (j < 0 || owner[j] !== -1 || !(tiles[j] & d.opp)) continue;
        owner[j] = id;
        dist[j] = dist[i] + 1;
        parentDir[j] = (k + 2) % 4;
        queue.push(j);
      }
    }
  });
  powered = owner.map((o) => o === 0 || o === 1);
}
const isShorted = () => owner.includes(SHORT);
const litLamps = () => lamps.filter((i) => powered[i]).length;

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

// The wrong tile closest to its core: what a hint fixes and what the first level's ring points at.
function nextWrongTile() {
  let pick = -1;
  for (let i = 0; i < tiles.length; i++) {
    if (tiles[i] === solution[i]) continue;
    if (pick < 0 || solDepth[i] < solDepth[pick]) pick = i;
  }
  return pick;
}
function guiding() {
  return mode === "campaign" && level === 1 && !progress.stars[1] && !solved && moves < GUIDE_MOVES;
}

// ---------- actions ----------
function turn(i, ccw) {
  tiles[i] = ccw ? rotCCW(tiles[i]) : rotCW(tiles[i]);
  spin[i] += ccw ? Math.PI / 2 : -Math.PI / 2;
}

function afterChange() {
  const before = powered;
  const wasShorted = isShorted();
  const lampsBefore = litLamps();
  computePower();
  let newly = 0;
  let newLamps = 0;
  for (let i = 0; i < powered.length; i++) {
    if (!powered[i] || before[i]) continue;
    newly++;
    flash[i] = 1;
    if (lamps.includes(i)) {
      burst(i, LIGHTS[owner[i]].lamp, 8);
      const k = lampsBefore + newLamps++;
      setTimeout(() => sfx.lamp(k), (newLamps - 1) * 70);
    }
  }
  if (isShorted() && !wasShorted) {
    shake = 0.3;
    sfx.short();
  } else if (newly && !newLamps) {
    sfx.connect(powered.filter(Boolean).length / powered.length);
  }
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

// Turns the wrong tile closest to its core into its solved orientation and locks it.
function hint() {
  if (solved || hintsLeft <= 0) return;
  const pick = nextWrongTile();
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
  timeEnd = performance.now();
  if (!timeStart) timeStart = timeEnd;
  earned = starsFor(moves);
  const t = tenths(elapsedSec());
  for (const i of lamps) burst(i, LIGHTS[owner[i]].lamp, 10, 1.4);
  cores.forEach((c, id) => {
    burst(c, LIGHTS[id].core, 30, 2);
    const [x, y] = tileCenter(c);
    ripples.push({ x, y, t: 0, rgb: LIGHTS[id].rgb });
  });
  sfx.solve();

  const lines = [];
  if (mode === "campaign") {
    const prev = progress.best[level];
    progress.stars[level] = Math.max(progress.stars[level] || 0, earned);
    if (level === progress.unlocked && isLevel(level + 1)) progress.unlocked = level + 1;
    progress.best[level] = { m: Math.min(prev?.m ?? Infinity, moves), t: Math.min(prev?.t ?? Infinity, t) };
    const best = progress.best[level];
    if (!prev) lines.push("First clear!");
    else if (moves < prev.m || t < prev.t) lines.push(`New best! ${best.m} moves · ${fmtTime(best.t)}`);
    else lines.push(`Best ${best.m} moves · ${fmtTime(best.t)}`);
    const chapter = chapterOf(level);
    if (level === chapter.to) lines.push(`${chapter.name} chapter complete`);
    $("next").textContent = "Next level";
  } else {
    const key = todayKey();
    const prev = progress.daily[key];
    // Replacing the whole object drops the days before, which are never read.
    progress.daily = {
      [key]: {
        m: Math.min(prev?.m ?? Infinity, moves),
        t: Math.min(prev?.t ?? Infinity, t),
        s: Math.max(prev?.s ?? 0, earned),
      },
    };
    lines.push(`Today's best ${progress.daily[key].m} moves · ${fmtTime(progress.daily[key].t)}`, "New puzzle tomorrow");
    $("next").textContent = "Campaign";
  }
  if (hintUsed) lines.push("Hint used: two stars at most");
  saveProgress();
  $("stars").innerHTML = [1, 2, 3].map((k) => `<span class="${k <= earned ? "" : "off"}">★</span>`).join("");
  $("result").textContent = `${moves} moves · par ${par} · ${fmtTime(t)}`;
  $("bestLine").textContent = lines.join(" · ");
  setTimeout(() => {
    if (!solved) return;
    $("clear").classList.add("show");
    if (!topSheet()) $("next").focus();
  }, 600);
}

function gotoLevel(lv) {
  mode = "campaign";
  level = isOpen(lv) ? lv : 1;
  if (progress.last !== level) {
    progress.last = level;
    saveProgress();
  }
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

// One line above the board: a warning, the lock mode, or a lesson the first time a rule appears.
function tipText() {
  if (solved) return "";
  if (isShorted()) return "Short circuit! Cyan and pink have joined. Break that link.";
  if (lockMode) return "Lock mode: tap tiles to lock or unlock them.";
  if (mode !== "campaign" || progress.stars[level]) return "";
  if (level === 1) {
    return moves < GUIDE_MOVES
      ? "Tap the ringed tile to turn it. Join the lines to carry light from the core."
      : "Keep turning tiles until every one is lit.";
  }
  if (level === CHAPTERS[1].from) return "Wrap board: light that leaves one edge comes back in on the opposite edge.";
  if (level === CHAPTERS[2].from) return "Two cores. Light every tile, but never let cyan and pink join.";
  if (level === CHAPTERS[3].from) return "Two cores on a wrap board: watch the edges, the colours can meet there too.";
  return "";
}

function updateUi() {
  const daily = mode === "daily";
  const gold = (n) => (n ? ` <b class="gold">${"★".repeat(n)}</b>` : "");
  $("modeCampaign").classList.toggle("on", !daily);
  $("modeDaily").classList.toggle("on", daily);
  if (daily) {
    const rec = progress.daily[todayKey()];
    $("levelLabel").innerHTML = `Daily <b>${todayKey().slice(5).replace("-", "/")}</b>${gold(rec?.s)}`;
  } else {
    $("levelLabel").innerHTML = `Level <b>${level}</b>${gold(progress.stars[level])}`;
  }
  $("lamps").textContent = `${litLamps()}/${lamps.length}`;
  $("moves").textContent = moves;
  $("par").textContent = par;
  $("time").textContent = fmtTime(elapsedSec());
  $("wrapBadge").hidden = !wrap;
  $("twinBadge").hidden = !twin;
  $("hints").textContent = hintsLeft;
  $("hint").disabled = solved || hintsLeft <= 0;
  $("undo").disabled = solved || !history.length;
  $("lock").classList.toggle("active", lockMode);
  $("prev").disabled = daily || !isOpen(level - 1);
  $("skip").disabled = daily || !isOpen(level + 1);
  $("mute").textContent = muted ? "Sound off" : "Sound on";
  const tip = tipText();
  $("tip").hidden = !tip;
  $("tip").textContent = tip;
  $("tip").classList.toggle("warn", isShorted());
}

// ---------- sheets ----------
const SHEETS = ["help", "levels", "start"]; // topmost first
function topSheet() { return SHEETS.find((id) => $(id).classList.contains("show")); }
function openSheet(id, focusId) {
  $(id).classList.add("show");
  // Focus the main button for keyboard players, but keep a long sheet at its top.
  $(focusId).focus({ preventScroll: true });
  $(id).scrollTop = 0;
}
function closeSheet(id) {
  $(id).classList.remove("show");
  document.activeElement?.blur();
}

function showStart() {
  const stars = totalStars();
  const today = progress.daily[todayKey()];
  $("play").textContent = stars ? `Continue · Level ${level}` : "Play";
  $("startStats").textContent = stars ? `${stars} ★ collected` : "";
  $("playDaily").textContent = today ? `Daily puzzle ${"★".repeat(today.s)}` : "Daily puzzle";
  for (const id of ["play", "playDaily", "startHelp"]) $(id).hidden = false;
  // The start sheet is already open. A frame (the site's player) refuses focus() that does not
  // follow a tap or key press, so only a page of its own focuses Play.
  if (window.top === window) $("play").focus({ preventScroll: true });
}

function showLevels() {
  const list = $("levelList");
  list.innerHTML = "";
  for (const c of CHAPTERS) {
    // The last chapter has no end: show a little more of it each time its last shown level is cleared.
    let end = c.to;
    if (end === Infinity) {
      end = c.from + 9;
      while (progress.stars[end]) end += 5;
    }
    let got = 0;
    for (let lv = c.from; lv <= end; lv++) got += progress.stars[lv] || 0;
    const head = document.createElement("div");
    head.className = "chapter";
    head.innerHTML = `<span><b>${c.name}</b> ${c.note}</span><span>${got} ★</span>`;
    const grid = document.createElement("div");
    grid.className = "grid";
    for (let lv = c.from; lv <= end; lv++) {
      const b = document.createElement("button");
      const st = progress.stars[lv] || 0;
      const cfg = levelConfig(lv);
      b.innerHTML = `<span>${lv}</span><small class="${st ? "gold" : ""}">${st ? "★".repeat(st) : `${cfg.size}×${cfg.size}`}</small>`;
      b.disabled = !isOpen(lv);
      if (lv === level && mode === "campaign") b.classList.add("primary");
      b.addEventListener("click", () => { closeSheet("levels"); gotoLevel(lv); });
      grid.appendChild(b);
    }
    list.append(head, grid);
  }
  openSheet("levels", "closeLevels");
  list.querySelector(".grid .primary")?.scrollIntoView({ block: "center" });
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
function cancelPress() {
  if (!press) return;
  clearTimeout(press.timer);
  press = null;
}

canvas.addEventListener("pointerdown", (e) => {
  const i = cellAt(e);
  if (i < 0) return;
  keyboardActive = false;
  if (e.button === 1) { e.preventDefault(); toggleLock(i); return; }
  if (e.button === 2 || e.shiftKey) { if (lockMode) toggleLock(i); else rotate(i, true); return; }
  // Left click / tap rotates on release so a long press can lock instead.
  cancelPress();
  press = { i, timer: setTimeout(() => { if (press) { toggleLock(press.i); press = null; } }, LONG_PRESS_MS) };
});
addEventListener("pointerup", (e) => {
  if (!press) return;
  const i = press.i;
  cancelPress();
  if (cellAt(e) !== i) return;
  if (lockMode) toggleLock(i);
  else rotate(i, false);
});
addEventListener("pointercancel", cancelPress);
canvas.addEventListener("pointerleave", cancelPress);
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

function toggleLockMode() { lockMode = !lockMode; updateUi(); }
function toggleMute() {
  muted = !muted;
  try { localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch { /* ignore */ }
  updateUi();
}

$("next").addEventListener("click", () => gotoLevel(mode === "daily" ? level : level + 1));
$("retry").addEventListener("click", restart);
$("prev").addEventListener("click", () => gotoLevel(level - 1));
$("skip").addEventListener("click", () => gotoLevel(level + 1));
$("reset").addEventListener("click", restart);
$("undo").addEventListener("click", undo);
$("hint").addEventListener("click", hint);
$("lock").addEventListener("click", toggleLockMode);
$("mute").addEventListener("click", toggleMute);
$("levelsBtn").addEventListener("click", showLevels);
$("closeLevels").addEventListener("click", () => closeSheet("levels"));
$("helpBtn").addEventListener("click", () => openSheet("help", "closeHelp"));
$("startHelp").addEventListener("click", () => openSheet("help", "closeHelp"));
$("closeHelp").addEventListener("click", () => closeSheet("help"));
$("play").addEventListener("click", () => closeSheet("start"));
$("playDaily").addEventListener("click", () => { closeSheet("start"); gotoDaily(); });
$("modeCampaign").addEventListener("click", () => { if (mode !== "campaign") gotoLevel(level); });
$("modeDaily").addEventListener("click", () => { if (mode !== "daily") gotoDaily(); });

const KEY_MOVES = {
  arrowup: DIRS[0], w: DIRS[0], arrowright: DIRS[1], d: DIRS[1],
  arrowdown: DIRS[2], s: DIRS[2], arrowleft: DIRS[3], a: DIRS[3],
};

// The cursor stops at solid edges and crosses the edge of a wrap board, as the light does.
function moveCursor(d) {
  document.activeElement?.blur();
  if (keyboardActive) {
    const j = neighbor(cursor, d);
    if (j >= 0) cursor = j;
  }
  keyboardActive = true;
}

addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  const sheet = topSheet();
  if (k === "escape") { if (sheet && !$("app").inert) closeSheet(sheet); return; }
  if (sheet) return; // a sheet is driven by its own focused buttons
  const onButton = e.target instanceof HTMLButtonElement;
  if (KEY_MOVES[k]) {
    e.preventDefault();
    if (!solved) moveCursor(KEY_MOVES[k]);
  } else if ((k === " " || k === "enter") && !onButton) {
    e.preventDefault();
    if (solved) $("next").click();
    else if (!keyboardActive) keyboardActive = true;
    else if (lockMode) toggleLock(cursor);
    else rotate(cursor, e.shiftKey);
  } else if (k === "x") { if (keyboardActive) toggleLock(cursor); }
  else if (k === "r") restart();
  else if (k === "z") undo();
  else if (k === "h") hint();
  else if (k === "l") toggleLockMode();
  else if (k === "m") toggleMute();
});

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
  const light = on ? LIGHTS[owner[i]] : null;
  const pad = cell * 0.05;

  ctx.fillStyle = on ? light.tile : "#151a2e";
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
  let color = "#3a4166";
  if (on) color = `rgba(${light.rgb},${0.75 + 0.25 * glow[i]})`;
  else if (owner[i] === SHORT) color = `rgba(255,96,96,${0.55 + 0.35 * Math.sin(now / 45 + i)})`;
  ctx.lineCap = "round";
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  if (on) { ctx.shadowColor = light.hex; ctx.shadowBlur = 10 + 10 * glow[i]; }
  ctx.beginPath();
  for (const d of DIRS) {
    if (!(tiles[i] & d.bit)) continue;
    ctx.moveTo(0, 0);
    ctx.lineTo(d.dx * len, d.dy * len);
  }
  ctx.stroke();

  const coreId = cores.indexOf(i);
  if (coreId >= 0) {
    const pulse = 1 + 0.06 * Math.sin(now / 250);
    ctx.shadowColor = LIGHTS[coreId].core;
    ctx.shadowBlur = 24;
    ctx.fillStyle = LIGHTS[coreId].core;
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
      ctx.lineTo(Math.cos(a) * cell * 0.24 * pulse, Math.sin(a) * cell * 0.24 * pulse);
    }
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = LIGHTS[coreId].coreDot;
    ctx.beginPath();
    ctx.arc(0, 0, cell * 0.09, 0, Math.PI * 2);
    ctx.fill();
  } else if (degreeOf(tiles[i]) === 1) {
    ctx.shadowColor = on ? light.lamp : "transparent";
    ctx.shadowBlur = on ? 22 : 0;
    ctx.fillStyle = on ? light.lamp : "#2a2f4a";
    ctx.beginPath();
    ctx.arc(0, 0, cell * 0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.shadowBlur = 0;
    ctx.strokeStyle = on ? light.lampEdge : "#4a5178";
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

// A ring around one tile: gold and pulsing for the tutorial, white for the keyboard cursor.
function drawRing(i, now, tutorial) {
  const cell = S / size;
  const [cx, cy] = tileCenter(i);
  ctx.save();
  ctx.lineWidth = 3;
  if (tutorial) {
    const beat = (now / 900) % 1;
    ctx.strokeStyle = `rgba(255,224,102,${1 - beat})`;
    ctx.beginPath();
    ctx.arc(cx, cy, cell * (0.3 + 0.25 * beat), 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "#ffe066";
    ctx.beginPath();
    ctx.arc(cx, cy, cell * 0.44, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    const pad = cell * 0.05;
    ctx.strokeStyle = "#ffffff";
    roundRect(cx - cell / 2 + pad, cy - cell / 2 + pad, cell - pad * 2, cell - pad * 2, cell * 0.12);
    ctx.stroke();
  }
  ctx.restore();
}

let last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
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
  for (const r of ripples) r.t += dt;
  ripples = ripples.filter((r) => r.t < 1);
  shake = Math.max(0, shake - dt);

  ctx.clearRect(0, 0, S, S);
  ctx.save();
  if (shake > 0) ctx.translate((Math.random() - 0.5) * 30 * shake, (Math.random() - 0.5) * 30 * shake);
  const phase = (now / 700) % 1;
  for (let i = 0; i < n; i++) drawTile(i, now, phase);
  drawWrapEdges(now);
  if (guiding()) {
    const pick = nextWrongTile();
    if (pick >= 0) drawRing(pick, now, true);
  }
  if (keyboardActive && !solved) drawRing(cursor, now, false);
  for (const r of ripples) {
    ctx.strokeStyle = `rgba(${r.rgb},${(1 - r.t) * 0.8})`;
    ctx.lineWidth = 6 * (1 - r.t) + 1;
    ctx.beginPath();
    ctx.arc(r.x, r.y, r.t * S, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (const p of sparks) {
    ctx.globalAlpha = Math.min(1, p.life * 2);
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  if (timeStart && !solved) $("time").textContent = fmtTime(elapsedSec());
  requestAnimationFrame(frame);
}

// The start sheet covers the board and #app is inert until the save has loaded, so nothing can be
// played or saved over it before then. No timeout on the load: a game that starts over while it
// waits replaces the player's save.
async function start() {
  progress = await loadProgress();
  if (!isOpen(progress.last)) progress.last = 1;
  $("app").inert = false;
  gotoLevel(progress.last);
  showStart();
  requestAnimationFrame(frame);
}

layout();
start();
