// Nonogram solver: line propagation (exact DP over clue blocks), probing and
// backtracking search. Node 22, erasable TypeScript only, no dependencies.
// Reads /input/<id>/puzzle.txt, writes /output/<id>/solution.txt.
// Deterministic: fixed iteration order, no clock, no randomness; all work is
// budgeted by puzzle size and node counts, never by wall time.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = -1;
const EMPTY = 0;
const FILLED = 1;

interface Puzzle {
  w: number;
  h: number;
  rows: number[][];
  cols: number[][];
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n');
  const [w, h] = lines[0]!.trim().split(/\s+/).map(Number);
  const clue = (l: string): number[] => {
    const t = l.trim();
    return t === '0' || t === '' ? [] : t.split(/\s+/).map(Number);
  };
  const rows: number[][] = [];
  const cols: number[][] = [];
  for (let y = 0; y < h!; y++) rows.push(clue(lines[1 + y]!));
  for (let x = 0; x < w!; x++) cols.push(clue(lines[1 + h! + x]!));
  return { w: w!, h: h!, rows, cols };
}

// Reused scratch buffers for the line DP, allocated once per puzzle.
interface Scratch {
  pref: Uint8Array[];
  suff: Uint8Array[];
  emp: Int32Array;
  canEmpty: Uint8Array;
  diff: Int32Array;
  cntA: Float64Array;
  cntB: Float64Array;
  buf: Int8Array;
  dirty: Uint8Array;
  queue: number[];
}

function makeScratch(maxN: number, maxK: number, totalLines: number): Scratch {
  const pref: Uint8Array[] = [];
  const suff: Uint8Array[] = [];
  for (let j = 0; j <= maxK; j++) {
    pref.push(new Uint8Array(maxN + 1));
    suff.push(new Uint8Array(maxN + 1));
  }
  return {
    pref,
    suff,
    emp: new Int32Array(maxN + 1),
    canEmpty: new Uint8Array(maxN),
    diff: new Int32Array(maxN + 1),
    cntA: new Float64Array(maxN + 1),
    cntB: new Float64Array(maxN + 1),
    buf: new Int8Array(maxN),
    dirty: new Uint8Array(totalLines),
    queue: [],
  };
}

// Consistency-only check for a fully decided line: prefix DP only, no
// forced-cell work. Returns false when no placement fits the known cells.
function lineConsistent(vals: Int8Array, clues: number[], sc: Scratch): boolean {
  const n = vals.length;
  const k = clues.length;
  const { pref, emp } = sc;
  for (let i = 0; i < n; i++) emp[i + 1] = emp[i]! + (vals[i] === EMPTY ? 1 : 0);
  pref[0]![0] = 1;
  for (let i = 1; i <= n; i++) pref[0]![i] = pref[0]![i - 1]! && vals[i - 1] !== FILLED ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clues[j - 1]!;
    const pj = pref[j]!;
    const pjm = pref[j - 1]!;
    pj[0] = 0;
    for (let i = 1; i <= n; i++) {
      let ok = 0;
      if (vals[i - 1] !== FILLED && pj[i - 1]) ok = 1;
      if (!ok) {
        const s = i - len;
        if (s >= 0 && emp[i]! - emp[s]! === 0) {
          if (s === 0) {
            if (j === 1) ok = 1;
          } else if (vals[s - 1] !== FILLED && pjm[s - 1]) {
            ok = 1;
          }
        }
      }
      pj[i] = ok;
    }
  }
  return pref[k]![n] === 1;
}

// ---------------------------------------------------------------------------
// Line solver. vals: length n, -1/0/1. Returns null on contradiction, else the
// list of forced [index, value] assignments (cells fixed in every placement).
// Uses prefix/suffix DP over clue blocks, plus a difference array over the
// valid starts of each block to find every cell some placement fills.
// ---------------------------------------------------------------------------
function solveLine(vals: Int8Array, clues: number[], sc: Scratch): Array<[number, number]> | null {
  const n = vals.length;
  const k = clues.length;
  const { pref, suff, emp, canEmpty, diff } = sc;
  for (let i = 0; i < n; i++) emp[i + 1] = emp[i]! + (vals[i] === EMPTY ? 1 : 0);
  const noEmpty = (a: number, b: number): boolean => emp[b]! - emp[a]! === 0;

  pref[0]![0] = 1;
  for (let i = 1; i <= n; i++) pref[0]![i] = pref[0]![i - 1]! && vals[i - 1] !== FILLED ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    pref[j]![0] = 0;
    const len = clues[j - 1]!;
    const pj = pref[j]!;
    const pjm = pref[j - 1]!;
    for (let i = 1; i <= n; i++) {
      let ok = 0;
      if (vals[i - 1] !== FILLED && pj[i - 1]) ok = 1;
      if (!ok) {
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          if (s === 0) {
            if (j === 1) ok = 1;
          } else if (vals[s - 1] !== FILLED && pjm[s - 1]) {
            ok = 1;
          }
        }
      }
      pj[i] = ok;
    }
  }
  if (!pref[k]![n]) return null;

  suff[k]![n] = 1;
  for (let i = n - 1; i >= 0; i--) suff[k]![i] = suff[k]![i + 1]! && vals[i] !== FILLED ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    suff[j]![n] = 0;
    const len = clues[j]!;
    const sj = suff[j]!;
    const sjp = suff[j + 1]!;
    for (let i = n - 1; i >= 0; i--) {
      let ok = 0;
      if (vals[i] !== FILLED && sj[i + 1]) ok = 1;
      if (!ok) {
        const e = i + len;
        if (e <= n && noEmpty(i, e)) {
          if (e === n) {
            if (j === k - 1) ok = 1;
          } else if (vals[e] !== FILLED && sjp[e + 1]) {
            ok = 1;
          }
        }
      }
      sj[i] = ok;
    }
  }

  for (let i = 0; i < n; i++) canEmpty[i] = 0;
  for (let i = 0; i < n; i++) {
    if (vals[i] === FILLED) continue;
    for (let b = 0; b <= k; b++) {
      if (pref[b]![i] && suff[b]![i + 1]) {
        canEmpty[i] = 1;
        break;
      }
    }
  }
  for (let i = 0; i <= n; i++) diff[i] = 0;
  for (let b = 0; b < k; b++) {
    const len = clues[b]!;
    for (let s = 0; s + len <= n; s++) {
      const startOk = s === 0 ? b === 0 : vals[s - 1] !== FILLED && pref[b]![s - 1] === 1;
      if (!startOk || !noEmpty(s, s + len)) continue;
      const e = s + len;
      const endOk = e === n ? b === k - 1 : vals[e] !== FILLED && suff[b + 1]![e + 1] === 1;
      if (!endOk) continue;
      diff[s] = diff[s]! + 1;
      diff[e] = diff[e]! - 1;
    }
  }
  const forced: Array<[number, number]> = [];
  let run = 0;
  for (let i = 0; i < n; i++) {
    run += diff[i]!;
    const canF = vals[i] === EMPTY ? 0 : run > 0 ? 1 : 0;
    const canE = canEmpty[i]!;
    if (!canF && !canE) return null;
    if (vals[i] === UNKNOWN) {
      if (canF && !canE) forced.push([i, FILLED]);
      else if (canE && !canF) forced.push([i, EMPTY]);
    }
  }
  return forced;
}

// Count placements of a line (capped), for the most-constrained heuristic.
function countPlacements(vals: Int8Array, clues: number[], cap: number, sc: Scratch): number {
  const n = vals.length;
  const k = clues.length;
  const { emp, cntA, cntB } = sc;
  for (let i = 0; i < n; i++) emp[i + 1] = emp[i]! + (vals[i] === EMPTY ? 1 : 0);
  const noEmpty = (a: number, b: number): boolean => emp[b]! - emp[a]! === 0;
  let prev = cntA;
  let cur = cntB;
  prev[0] = 1;
  for (let i = 1; i <= n; i++) prev[i] = prev[i - 1]! && vals[i - 1] !== FILLED ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clues[j - 1]!;
    cur[0] = 0;
    for (let i = 1; i <= n; i++) {
      let v = vals[i - 1] !== FILLED ? cur[i - 1]! : 0;
      const s = i - len;
      if (s >= 0 && noEmpty(s, i)) {
        if (s === 0) {
          if (j === 1) v += 1;
        } else if (vals[s - 1] !== FILLED) {
          v += prev[s - 1]!;
        }
      }
      cur[i] = v > cap ? cap : v;
    }
    const tmp = prev;
    prev = cur;
    cur = tmp;
  }
  return prev[n]!;
}

// Enumerate every placement of a line consistent with its known cells, up to
// cap placements; returns null when there are more than cap.
function enumeratePlacements(vals: Int8Array, clues: number[], cap: number): Int8Array[] | null {
  const n = vals.length;
  const k = clues.length;
  const out: Int8Array[] = [];
  const cur = new Int8Array(n).fill(EMPTY);
  const rec = (b: number, pos: number): boolean => {
    if (out.length > cap) return false;
    if (b === k) {
      for (let i = pos; i < n; i++) if (vals[i] === FILLED) return true;
      out.push(cur.slice());
      return true;
    }
    const len = clues[b]!;
    // Latest start so the remaining blocks still fit.
    let rem = 0;
    for (let j = b + 1; j < k; j++) rem += clues[j]! + 1;
    const lastStart = n - len - rem;
    for (let s = pos; s <= lastStart; s++) {
      let ok = true;
      for (let i = pos; i < s; i++) if (vals[i] === FILLED) { ok = false; break; }
      if (!ok) break;
      for (let i = s; i < s + len; i++) if (vals[i] === EMPTY) { ok = false; break; }
      if (!ok) continue;
      for (let i = s; i < s + len; i++) cur[i] = FILLED;
      if (!rec(b + 1, s + len + 1)) return false;
      for (let i = s; i < s + len; i++) cur[i] = EMPTY;
    }
    return true;
  };
  rec(0, 0);
  return out.length > cap ? null : out;
}

// ---------------------------------------------------------------------------
// Whole-grid propagation with a dirty-line queue. Returns 'solved',
// 'contradiction', 'budget' or 'stuck'. st.lineSolves counts work for the
// budget. seedLines: lines to start dirty; null means every line (fresh grid).
// ---------------------------------------------------------------------------
interface State {
  lineSolves: number;
  nodes: number;
  maxLineSolves: number;
  maxNodes: number;
  fixedIdx: number;
  // Per-trial propagation allowance for probing: a probe trial that would
  // spend more than this is cut off ('softbudget') and counts as
  // inconclusive, never as a contradiction. Equals maxLineSolves outside
  // probe trials, so ordinary propagation only sees the hard budget.
  softLimit: number;
}

function gridLine(grid: Int8Array, p: Puzzle, line: number, out: Int8Array): void {
  if (line < p.h) {
    const r = line;
    for (let x = 0; x < p.w; x++) out[x] = grid[r * p.w + x]!;
  } else {
    const c = line - p.h;
    for (let y = 0; y < p.h; y++) out[y] = grid[y * p.w + c]!;
  }
}

function lineClues(p: Puzzle, line: number): number[] {
  return line < p.h ? p.rows[line]! : p.cols[line - p.h]!;
}

function propagate(grid: Int8Array, p: Puzzle, st: State, sc: Scratch, seedLines: number[] | null = null): string {
  const total = p.h + p.w;
  const dirty = sc.dirty;
  const queue = sc.queue;
  queue.length = 0;
  for (let l = 0; l < total; l++) dirty[l] = 0;
  const seeds = seedLines ?? Array.from({ length: total }, (_, i) => i);
  for (const l of seeds) {
    dirty[l] = 1;
    queue.push(l);
  }
  const buf = sc.buf;
  let head = 0;
  while (head < queue.length) {
    const line = queue[head++]!;
    dirty[line] = 0;
    gridLine(grid, p, line, buf);
    const n = line < p.h ? p.w : p.h;
    const vals = buf.subarray(0, n);
    st.lineSolves++;
    if (st.lineSolves > st.maxLineSolves) return 'budget';
    if (st.lineSolves > st.softLimit) return 'softbudget';
    let undecided = false;
    for (let i = 0; i < n; i++) if (vals[i] === UNKNOWN) { undecided = true; break; }
    if (!undecided) {
      if (!lineConsistent(vals, lineClues(p, line), sc)) return 'contradiction';
      continue;
    }
    const forced = solveLine(vals, lineClues(p, line), sc);
    if (forced === null) return 'contradiction';
    for (const [i, v] of forced) {
      let idx: number;
      let other: number;
      if (line < p.h) {
        idx = line * p.w + i;
        other = p.h + i;
      } else {
        idx = i * p.w + (line - p.h);
        other = i;
      }
      grid[idx] = v;
      if (!dirty[other]) {
        dirty[other] = 1;
        queue.push(other);
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return 'solved';
}

function isSolved(grid: Int8Array): boolean {
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return false;
  return true;
}

// Most-constrained undecided line: among the lines with the fewest undecided
// cells, the one with the fewest placements (> 1). Ties by line order.
function mostConstrainedLine(grid: Int8Array, p: Puzzle, sc: Scratch): { line: number; count: number } {
  const total = p.h + p.w;
  const buf = sc.buf;
  let minUndecided = Infinity;
  const counts = new Int32Array(total);
  for (let line = 0; line < total; line++) {
    gridLine(grid, p, line, buf);
    const n = line < p.h ? p.w : p.h;
    let u = 0;
    for (let i = 0; i < n; i++) if (buf[i] === UNKNOWN) u++;
    counts[line] = u;
    if (u > 0 && u < minUndecided) minUndecided = u;
  }
  if (minUndecided === Infinity) return { line: -1, count: 0 };
  let best = -1;
  let bestCount = Infinity;
  let tried = 0;
  for (let line = 0; line < total && tried < 5; line++) {
    if (counts[line] !== minUndecided) continue;
    tried++;
    gridLine(grid, p, line, buf);
    const n = line < p.h ? p.w : p.h;
    const vals = buf.subarray(0, n);
    const c = countPlacements(vals, lineClues(p, line), 100000, sc);
    if (c > 1 && c < bestCount) {
      bestCount = c;
      best = line;
      if (c === 2) break;
    }
  }
  return { line: best, count: bestCount };
}

// Probe undecided cells of one line: try both values with propagation; fix
// the cell when one side contradicts. Tries at most 16 cells per call.
// Returns 'solved' when a trial solved the grid, true when a cell was fixed,
// 'budget' on budget exhaustion, false when no cell could be fixed.
function probe(grid: Int8Array, p: Puzzle, st: State, sc: Scratch, line: number): boolean | string {
  if (line < 0) return false;
  const n = line < p.h ? p.w : p.h;
  const buf = new Int8Array(n);
  gridLine(grid, p, line, buf);
  let tried = 0;
  for (let i = 0; i < n; i++) {
    if (buf[i] !== UNKNOWN) continue;
    if (tried >= 16) break;
    tried++;
    const idx = line < p.h ? line * p.w + i : i * p.w + (line - p.h);
    let fixed = -1;
    for (const v of [FILLED, EMPTY]) {
      const trial = grid.slice();
      trial[idx] = v;
      const seed = line < p.h ? [line, p.h + i] : [i, line];
      st.softLimit = st.lineSolves + 6 * (p.w + p.h);
      const r = propagate(trial, p, st, sc, seed);
      st.softLimit = st.maxLineSolves;
      if (r === 'contradiction') {
        fixed = v === FILLED ? EMPTY : FILLED;
        break;
      }
      if (r === 'budget') return 'budget';
      if (r === 'softbudget') continue;
      if (r === 'solved') {
        grid.set(trial);
        return 'solved';
      }
    }
    if (fixed >= 0) {
      grid[idx] = fixed;
      st.fixedIdx = idx;
      return true;
    }
  }
  return false;
}

// Full probing at the root: try every undecided cell both ways with
// propagation; fix the cell when one side contradicts. Repeats until a full
// pass fixes nothing. Returns 'solved' when a trial solved the grid,
// 'budget' / 'contradiction' on those, else 'stuck'.
function fullProbe(grid: Int8Array, p: Puzzle, st: State, sc: Scratch): string {
  const cells = p.w * p.h;
  for (;;) {
    let fixed = 0;
    for (let idx = 0; idx < cells; idx++) {
      if (grid[idx] !== UNKNOWN) continue;
      const y = Math.floor(idx / p.w);
      const x = idx % p.w;
      let fix = -1;
      let solved: Int8Array | null = null;
      for (const v of [FILLED, EMPTY]) {
        const trial = grid.slice();
        trial[idx] = v;
        st.softLimit = st.lineSolves + 6 * (p.w + p.h);
        const r = propagate(trial, p, st, sc, [y, p.h + x]);
        st.softLimit = st.maxLineSolves;
        if (r === 'contradiction') {
          fix = v === FILLED ? EMPTY : FILLED;
          break;
        }
        if (r === 'budget') return 'budget';
        if (r === 'softbudget') continue;
        if (r === 'solved') {
          solved = trial;
          break;
        }
      }
      if (solved !== null) {
        grid.set(solved);
        return 'solved';
      }
      if (fix >= 0) {
        grid[idx] = fix;
        fixed++;
        const r = propagate(grid, p, st, sc, [y, p.h + x]);
        if (r === 'solved') return 'solved';
        if (r === 'budget') return 'budget';
        if (r === 'contradiction') return 'contradiction';
      }
    }
    if (fixed === 0) return 'stuck';
  }
}

function search(grid: Int8Array, p: Puzzle, st: State, sc: Scratch, seedLines: number[] | null = null): Int8Array | null {
  st.nodes++;
  if (st.nodes > st.maxNodes) return null;
  const r = propagate(grid, p, st, sc, seedLines);
  if (r === 'solved') return grid;
  if (r !== 'stuck') return null;
  // At the root only, probe every undecided cell: on the medium puzzles this
  // settles nearly the whole grid before any branching. On the largest
  // puzzles it is skipped: measured on the practice set, a full root probe
  // there spends most of the puzzle's budget and fixes almost no cells (a
  // single guessed cell on a near-empty 60+ grid rarely contradicts), while
  // the same budget spent on search nodes at least bounds the work.
  if (st.nodes === 1 && p.w * p.h <= 2500) {
    const fp = fullProbe(grid, p, st, sc);
    if (fp === 'solved') return grid;
    if (fp === 'contradiction' || fp === 'budget') return null;
    if (isSolved(grid)) return grid;
  }
  // Probe until it stops fixing cells, reusing the same most-constrained line
  // while it still has undecided cells.
  let mc = mostConstrainedLine(grid, p, sc);
  for (;;) {
    const pr = probe(grid, p, st, sc, mc.line);
    if (pr === 'solved') return grid;
    if (pr !== true) break;
    const fx = st.fixedIdx;
    const r2 = propagate(grid, p, st, sc, [Math.floor(fx / p.w), p.h + (fx % p.w)]);
    if (r2 === 'solved') return grid;
    if (r2 !== 'stuck') return null;
    const n = mc.line < p.h ? p.w : p.h;
    const buf = sc.buf;
    gridLine(grid, p, mc.line, buf);
    let stillOpen = false;
    for (let i = 0; i < n; i++) if (buf[i] === UNKNOWN) { stillOpen = true; break; }
    if (!stillOpen) mc = mostConstrainedLine(grid, p, sc);
  }
  if (isSolved(grid)) return grid;
  // Branch on the most-constrained line: over its placements when few, else
  // over a single cell of it.
  if (mc.line < 0) mc = mostConstrainedLine(grid, p, sc);
  if (mc.line < 0) return isSolved(grid) ? grid : null;
  const line = mc.line;
  const n = line < p.h ? p.w : p.h;
  const buf = new Int8Array(n);
  gridLine(grid, p, line, buf);
  if (mc.count <= 48) {
    const placements = enumeratePlacements(buf, lineClues(p, line), 48);
    if (placements !== null && placements.length > 1) {
      const seeds: number[] = [line];
      for (let i = 0; i < n; i++) seeds.push(line < p.h ? p.h + i : i);
      for (const pl of placements) {
        const trial = grid.slice();
        for (let i = 0; i < n; i++) {
          trial[line < p.h ? line * p.w + i : i * p.w + (line - p.h)] = pl[i]!;
        }
        const out = search(trial, p, st, sc, seeds);
        if (out !== null) return out;
        if (st.nodes > st.maxNodes || st.lineSolves > st.maxLineSolves) return null;
      }
      return null;
    }
  }
  let bi = -1;
  for (let i = 0; i < n; i++) if (buf[i] === UNKNOWN) { bi = i; break; }
  if (bi < 0) return null;
  const idx = line < p.h ? line * p.w + bi : bi * p.w + (line - p.h);
  const seed = line < p.h ? [line, p.h + bi] : [bi, line];
  for (const v of [FILLED, EMPTY]) {
    const trial = grid.slice();
    trial[idx] = v;
    const out = search(trial, p, st, sc, seed);
    if (out !== null) return out;
    if (st.nodes > st.maxNodes || st.lineSolves > st.maxLineSolves) return null;
  }
  return null;
}

// First placement of a line consistent with its known cells, or null when
// none is found within a small deterministic step budget. Used only to
// complete the best-effort grid of an unsolved puzzle.
function firstPlacement(vals: Int8Array, clues: number[]): Int8Array | null {
  const n = vals.length;
  const k = clues.length;
  const out = new Int8Array(n).fill(EMPTY);
  let steps = 0;
  const rec = (b: number, pos: number): boolean => {
    if (++steps > 20000) return false;
    if (b === k) {
      for (let i = pos; i < n; i++) if (vals[i] === FILLED) return false;
      return true;
    }
    const len = clues[b]!;
    let rem = 0;
    for (let j = b + 1; j < k; j++) rem += clues[j]! + 1;
    const lastStart = n - len - rem;
    for (let s = pos; s <= lastStart; s++) {
      let ok = true;
      for (let i = pos; i < s; i++) if (vals[i] === FILLED) { ok = false; break; }
      if (!ok) break;
      for (let i = s; i < s + len; i++) if (vals[i] === EMPTY) { ok = false; break; }
      if (!ok) continue;
      for (let i = s; i < s + len; i++) out[i] = FILLED;
      if (rec(b + 1, s + len + 1)) return true;
      for (let i = s; i < s + len; i++) out[i] = EMPTY;
      if (steps > 20000) return false;
    }
    return false;
  };
  return rec(0, 0) ? out : null;
}

function solvePuzzle(p: Puzzle): Int8Array {
  const cells = p.w * p.h;
  let maxK = 0;
  for (const c of [...p.rows, ...p.cols]) if (c.length > maxK) maxK = c.length;
  const sc = makeScratch(Math.max(p.w, p.h), maxK, p.w + p.h);
  const st: State = {
    lineSolves: 0,
    nodes: 0,
    // Work budgets scale with puzzle size only, never with the clock. The
    // four largest puzzles get a much smaller line-solve budget than the
    // rest: on the practice set none of them comes close to solving, and at
    // the old budget each one burned ~5 s of the run on this machine (the
    // server sandbox is slower still, which is what timed the first entry
    // out). Capped near 54k line solves each, the whole set's worst case
    // stays a small fraction of the 60 s wall on any machine.
    maxLineSolves: cells <= 2500 ? 60000 + 30 * cells : 45000 + 2 * cells,
    maxNodes: 400 + 2 * cells,
    fixedIdx: -1,
    softLimit: 0,
  };
  st.softLimit = st.maxLineSolves;
  const grid = new Int8Array(cells).fill(UNKNOWN);
  const out = search(grid, p, st, sc);
  if (out !== null) return out;
  // Budget exhausted or unsolved: answer the best grid we have. Complete
  // each row that still has undecided cells with the first placement
  // consistent with its known cells (the propagated cells are sound, so
  // one always exists), then empty whatever is left, so the instance
  // stays answered in the stated format.
  const buf = new Int8Array(p.w);
  for (let y = 0; y < p.h; y++) {
    let open = false;
    for (let x = 0; x < p.w; x++) {
      buf[x] = grid[y * p.w + x]!;
      if (buf[x] === UNKNOWN) open = true;
    }
    if (!open) continue;
    const placement = firstPlacement(buf, p.rows[y]!);
    if (placement !== null) {
      for (let x = 0; x < p.w; x++) grid[y * p.w + x] = placement[x]!;
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) grid[i] = EMPTY;
  return grid;
}

function main(): void {
  const input = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const output = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  // Solve smallest first: the cheap puzzles are banked before any large
  // one starts, so a slow machine can never starve them of the wall.
  const jobs = readdirSync(input)
    .sort()
    .map((id) => ({ id, p: parsePuzzle(readFileSync(join(input, id, 'puzzle.txt'), 'utf8')) }))
    .sort((a, b) => a.p.w * a.p.h - b.p.w * b.p.h);
  for (const { id, p } of jobs) {
    const grid = solvePuzzle(p);
    const lines: string[] = [];
    for (let y = 0; y < p.h; y++) {
      let s = '';
      for (let x = 0; x < p.w; x++) s += grid[y * p.w + x] === FILLED ? '#' : '.';
      lines.push(s);
    }
    mkdirSync(join(output, id), { recursive: true });
    writeFileSync(join(output, id, 'solution.txt'), lines.join('\n') + '\n');
  }
}

main();
