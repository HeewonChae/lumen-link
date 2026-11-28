"use strict";

const canvas = document.getElementById("board");
const ctx = canvas.getContext("2d");
const S = 560; // logical board size in px
const SAVE_KEY = "lumen-link.progress";

const $ = (id) => document.getElementById(id);

// Connection bits: N=1, E=2, S=4, W=8. Rotating clockwise shifts each bit one step.
const DIRS = [
  { bit: 1, dx: 0, dy: -1, opp: 4 },
  { bit: 2, dx: 1, dy: 0, opp: 8 },
  { bit: 4, dx: 0, dy: 1, opp: 1 },
  { bit: 8, dx: -1, dy: 0, opp: 2 },
];
const rotCW = (m) => ((m << 1) | (m >> 3)) & 15;
const rotCCW = (m) => ((m >> 1) | (m << 3)) & 15;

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

function loadProgress() {
  try {
    const p = JSON.parse(localStorage.getItem(SAVE_KEY));
    if (p && Number.isInteger(p.unlocked)) return { unlocked: p.unlocked, stars: p.stars || {} };
  } catch { /* ignore */ }
  return { unlocked: 1, stars: {} };
}
function saveProgress() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(progress)); } catch { /* ignore */ }
}

const progress = loadProgress();
let level = progress.unlocked;
let size, src, solution, tiles, spin, powered, moves, par, solved, glow;

function gridSize(lv) { return Math.min(8, 4 + Math.floor((lv - 1) / 3)); }

// Random-frontier spanning tree: every cell is reachable from the source through exactly one path,
// which guarantees the puzzle is solvable and that "all cells powered" means no loose ends.
function generate(lv) {
  const rng = mulberry32(lv * 7919 + 17);
  size = gridSize(lv);
  const n = size * size;
  src = Math.floor(size / 2) * size + Math.floor(size / 2);
  solution = new Array(n).fill(0);
  const visited = new Array(n).fill(false);
  const frontier = [];
  const pushEdges = (i) => {
    const x = i % size, y = (i / size) | 0;
    for (const d of DIRS) {
      const nx = x + d.dx, ny = y + d.dy;
      if (nx >= 0 && ny >= 0 && nx < size && ny < size) frontier.push([i, ny * size + nx, d]);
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
  spin = new Array(n).fill(0);
  glow = new Array(n).fill(0);
  moves = 0;
  solved = false;
  computePower();
}

// Fewest single rotations (either direction) from mask `m` to `target`.
function minTurns(m, target) {
  let cw = 0, a = m;
  while (a !== target && cw < 4) { a = rotCW(a); cw++; }
  return Math.min(cw, 4 - cw);
}

function computePower() {
  powered = new Array(size * size).fill(false);
  const stack = [src];
  powered[src] = true;
  while (stack.length) {
    const i = stack.pop();
    const x = i % size, y = (i / size) | 0;
    for (const d of DIRS) {
      if (!(tiles[i] & d.bit)) continue;
      const nx = x + d.dx, ny = y + d.dy;
      if (nx < 0 || ny < 0 || nx >= size || ny >= size) continue;
      const j = ny * size + nx;
      if (!powered[j] && tiles[j] & d.opp) { powered[j] = true; stack.push(j); }
    }
  }
}

function starsFor(m) { return m <= par ? 3 : m <= Math.ceil(par * 1.5) ? 2 : 1; }

function rotate(i, ccw) {
  if (solved) return;
  if (tiles[i] === 15) return; // a 4-way tile looks the same in every rotation
  tiles[i] = ccw ? rotCCW(tiles[i]) : rotCW(tiles[i]);
  spin[i] += ccw ? Math.PI / 2 : -Math.PI / 2;
  moves++;
  computePower();
  if (powered.every(Boolean)) onSolved();
  updateUi();
}

function onSolved() {
  solved = true;
  const st = starsFor(moves);
  progress.stars[level] = Math.max(progress.stars[level] || 0, st);
  progress.unlocked = Math.max(progress.unlocked, level + 1);
  saveProgress();
  $("stars").innerHTML = [1, 2, 3].map((k) => `<span class="${k <= st ? "" : "off"}">★</span>`).join("");
  $("result").textContent = `${moves}번 이동 · 기준 ${par}`;
  setTimeout(() => $("clear").classList.add("show"), 450);
}

function goto(lv) {
  level = Math.max(1, Math.min(lv, progress.unlocked));
  $("clear").classList.remove("show");
  generate(level);
  updateUi();
}

function updateUi() {
  $("level").textContent = level + (progress.stars[level] ? ` ${"★".repeat(progress.stars[level])}` : "");
  $("moves").textContent = moves;
  $("par").textContent = par;
  $("prev").disabled = level <= 1;
  $("skip").disabled = level >= progress.unlocked;
}

canvas.addEventListener("pointerdown", (e) => {
  const rect = canvas.getBoundingClientRect();
  const x = Math.floor(((e.clientX - rect.left) / rect.width) * size);
  const y = Math.floor(((e.clientY - rect.top) / rect.height) * size);
  if (x < 0 || y < 0 || x >= size || y >= size) return;
  rotate(y * size + x, e.button === 2 || e.shiftKey);
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
$("next").addEventListener("click", () => goto(level + 1));
$("prev").addEventListener("click", () => goto(level - 1));
$("skip").addEventListener("click", () => goto(level + 1));
$("reset").addEventListener("click", () => goto(level));
addEventListener("keydown", (e) => {
  if (e.key === "r" || e.key === "R") goto(level);
  else if (e.key === "Enter" && solved) goto(level + 1);
});

// ---------- rendering ----------
function drawTile(i, now) {
  const cell = S / size;
  const x = (i % size) * cell;
  const y = ((i / size) | 0) * cell;
  const cx = x + cell / 2, cy = y + cell / 2;
  const on = powered[i];
  const pad = cell * 0.05;

  ctx.fillStyle = on ? "#18203d" : "#151a2e";
  roundRect(x + pad, y + pad, cell - pad * 2, cell - pad * 2, cell * 0.12);
  ctx.fill();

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

  const degree = DIRS.reduce((n, d) => n + (tiles[i] & d.bit ? 1 : 0), 0);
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
}

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

let last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  const n = size * size;
  for (let i = 0; i < n; i++) {
    spin[i] *= Math.pow(0.0005, dt); // ease the rotation animation toward 0
    if (Math.abs(spin[i]) < 0.002) spin[i] = 0;
    glow[i] += ((powered[i] ? 1 : 0) - glow[i]) * Math.min(1, dt * 6);
    if (solved) glow[i] = 0.5 + 0.5 * Math.sin(now / 200 - ((i % size) + ((i / size) | 0)) * 0.6);
  }
  ctx.clearRect(0, 0, S, S);
  for (let i = 0; i < n; i++) drawTile(i, now);
  requestAnimationFrame(frame);
}

generate(level);
updateUi();
requestAnimationFrame(frame);
