// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
//
// One program answers 10 puzzles in one run (node /bot/main.ts, Node 22).
// Method: exact line solving (forward/backward DP over block placements),
// fixed-point propagation over rows and columns, full probing, then
// depth-first search with a deterministic work budget (counted in line
// solves, never the wall clock, so two executions write identical bytes).
//
// Input:  /input/<id>/puzzle.txt  ("<width> <height>", then one clue line
//         per row, then one per column; an empty clue is "0").
// Output: /output/<id>/solution.txt, one line per row, '#' filled, '.' empty.
//
// Env overrides (local testing only, same as the kit starter):
//   MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR, default /input and /output.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// Work budget (line solves) for one puzzle, a pure function of its area.
// The whole set has 10 puzzles; the budgets below keep the total far under
// the 60 s wall on one CPU while giving the big 60-70 puzzles real search room.
function budgetFor(area) {
  if (area <= 700) return 8000;
  if (area <= 1200) return 20000;
  if (area <= 2600) return 150000;
  return 250000;
}

/** The clues of one line of cells (FILLED runs). */
function lineClue(cells) {
  const out = [];
  let run = 0;
  for (let i = 0; i < cells.length; i++) {
    if (cells[i] === FILLED) run++;
    else if (run > 0) {
      out.push(run);
      run = 0;
    }
  }
  if (run > 0) out.push(run);
  return out;
}

/** Whether a grid with no unknown cell satisfies every clue. */
function verify(puzzle, grid) {
  const { width: W, height: H, rows, cols } = puzzle;
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  for (let y = 0; y < H; y++) {
    if (!same(lineClue(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  }
  const col = new Int8Array(H);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) col[y] = grid[y * W + x];
    if (!same(lineClue(col), cols[x])) return false;
  }
  return true;
}

/**
 * Exact line solver. Scratch buffers are reused across calls (one LineSolver
 * per puzzle, sized to its longest line). solve() writes the cells every
 * placement agrees on into `out` and returns true, or false on contradiction.
 */
class LineSolver {
  constructor(maxLen) {
    this.maxLen = maxLen;
    this.emptyBefore = new Int32Array(maxLen + 1);
    this.filledBefore = new Int32Array(maxLen + 1);
    this.fwd = new Uint8Array((maxLen + 1) * (maxLen + 1));
    this.bwd = new Uint8Array((maxLen + 1) * (maxLen + 2));
    this.canEmpty = new Uint8Array(maxLen);
    this.fillMark = new Int32Array(maxLen + 1);
    // Line buffers, reused by lineSolve (calls are sequential, never nested).
    this.rowBuf = new Int8Array(maxLen);
    this.rowOut = new Int8Array(maxLen);
    this.colBuf = new Int8Array(maxLen);
    this.colOut = new Int8Array(maxLen);
  }

  solve(line, clue, out) {
    const L = line.length;
    const k = clue.length;
    const eb = this.emptyBefore;
    const fb = this.filledBefore;
    // The scratch buffers are reused across calls: every cell the DP reads
    // must be written below first. The boundaries the loops never touch
    // (eb[0]/fb[0], fwd[*][0] for j >= 1, bwd[*][L] for j < k) are zero in a
    // fresh array, so set them explicitly or stale values leak in.
    eb[0] = 0;
    fb[0] = 0;
    const W1 = L + 1;
    const fwd = this.fwd;
    for (let j = 1; j <= k; j++) fwd[j * W1] = 0;
    const W2 = L + 2;
    const bwd = this.bwd;
    for (let j = 0; j < k; j++) bwd[j * W2 + L] = 0;
    for (let i = 0; i < L; i++) {
      eb[i + 1] = eb[i] + (line[i] === EMPTY ? 1 : 0);
      fb[i + 1] = fb[i] + (line[i] === FILLED ? 1 : 0);
    }
    const noEmpty = (a, b) => eb[b] - eb[a] === 0;
    const noFilled = (a, b) => fb[b] - fb[a] === 0;
    // fwd[j * W1 + i]: blocks 0..j-1 fit in [0, i).
    for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * W1;
      const prev = (j - 1) * W1;
      for (let i = 1; i <= L; i++) {
        let ok = 0;
        if (fwd[base + i - 1] === 1 && line[i - 1] !== FILLED) ok = 1;
        else {
          const s = i - len;
          if (s >= 0 && noEmpty(s, i)) {
            if (j === 1) {
              if (fwd[s] === 1) ok = 1;
            } else if (s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1) {
              ok = 1;
            }
          }
        }
        fwd[base + i] = ok;
      }
    }
    if (fwd[k * W1 + L] !== 1) return false;
    // bwd[j * W2 + i]: blocks j..k-1 fit in [i, L).
    for (let i = 0; i <= L; i++) bwd[k * W2 + i] = noFilled(i, L) ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j];
      const base = j * W2;
      const next = (j + 1) * W2;
      for (let i = L - 1; i >= 0; i--) {
        let ok = 0;
        if (line[i] !== FILLED && bwd[base + i + 1] === 1) ok = 1;
        else {
          const e = i + len;
          if (e <= L && noEmpty(i, e)) {
            if (j === k - 1) {
              if (bwd[k * W2 + e] === 1) ok = 1;
            } else if (e < L && line[e] !== FILLED && bwd[next + e + 1] === 1) {
              ok = 1;
            }
          }
        }
        bwd[base + i] = ok;
      }
    }
    // A cell may be empty when some split leaves it out of every block.
    const canEmpty = this.canEmpty;
    canEmpty.fill(0, 0, L);
    for (let c = 0; c < L; c++) {
      if (line[c] === FILLED) continue;
      for (let j = 0; j <= k; j++) {
        if (fwd[j * W1 + c] === 1 && bwd[j * W2 + c + 1] === 1) {
          canEmpty[c] = 1;
          break;
        }
      }
    }
    // A cell must be filled when a block that covers it fits on both sides.
    const fillMark = this.fillMark;
    fillMark.fill(0, 0, L + 1);
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      for (let s = 0; s + len <= L; s++) {
        if (!noEmpty(s, s + len)) continue;
        let left;
        if (j === 0) left = fwd[s] === 1;
        else left = s >= 1 && line[s - 1] !== FILLED && fwd[j * W1 + s - 1] === 1;
        if (!left) continue;
        const e = s + len;
        let right;
        if (j === k - 1) right = bwd[k * W2 + e] === 1;
        else right = e < L && line[e] !== FILLED && bwd[(j + 1) * W2 + e + 1] === 1;
        if (!right) continue;
        fillMark[s]++;
        fillMark[e]--;
      }
    }
    let run = 0;
    for (let c = 0; c < L; c++) {
      run += fillMark[c];
      const f = run > 0;
      const e = canEmpty[c] === 1;
      if (!f && !e) return false;
      out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    }
    return true;
  }
}

/**
 * Line solving to a fixed point on `grid` (changed in place), from the dirty
 * lines given (all of them by default). {status: 'solved'|'stuck'|
 * 'contradiction', work}: work is the line solves spent; it stops at `budget`
 * with status 'stuck'.
 */
function lineSolve(puzzle, grid, ls, budget, dirtyRows, dirtyCols, trail) {
  const { width: W, height: H, rows, cols } = puzzle;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  const rowBuf = ls.rowBuf;
  const rowOut = ls.rowOut;
  const colBuf = ls.colBuf;
  const colOut = ls.colOut;
  let work = 0;
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unknown = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!ls.solve(rowBuf.subarray(0, W), rows[y], rowOut.subarray(0, W))) return { status: 'contradiction', work };
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          if (trail) trail.record(y * W + x, rowOut[x]);
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unknown = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unknown++;
      }
      if (unknown === 0) continue;
      if (++work > budget) return { status: 'stuck', work };
      if (!ls.solve(colBuf.subarray(0, H), cols[x], colOut.subarray(0, H))) return { status: 'contradiction', work };
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          if (trail) trail.record(y * W + x, colOut[y]);
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) {
    if (grid[i] === UNKNOWN) return { status: 'stuck', work };
  }
  return { status: verify(puzzle, grid) ? 'solved' : 'contradiction', work };
}

/**
 * Line solving with one cell set, in place, with a trail: the trial's
 * changes are recorded in `trail` (undo with undoTrail). {status, work}.
 */
function trial(puzzle, grid, ls, cell, value, budget, trail, dr, dc) {
  trail.begin();
  grid[cell] = value;
  trail.record(cell, value);
  const { width: W } = puzzle;
  dr.fill(0);
  dc.fill(0);
  dr[(cell / W) | 0] = 1;
  dc[cell % W] = 1;
  const r = lineSolve(puzzle, grid, ls, budget, dr, dc, trail);
  return { status: r.status, work: r.work };
}

/**
 * Probing on `grid` (changed in place): line solving, then each unknown cell
 * tried filled and empty; a value that contradicts is ruled out, the cells
 * both trials agree on are set, until a full pass moves nothing. Trials run
 * in place with trails (no whole-grid copies, no whole-grid scans), so a
 * probe costs only the cells it actually settles.
 */
function probe(puzzle, grid, ls, budget) {
  let work = 0;
  let r = lineSolve(puzzle, grid, ls, budget);
  work += r.work;
  if (r.status !== 'stuck' || work > budget) return { status: r.status, work };
  const trailA = new Trail(grid.length);
  const trailB = new Trail(grid.length);
  const dr = new Uint8Array(puzzle.height);
  const dc = new Uint8Array(puzzle.width);
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (work > budget) return { status: 'stuck', work };
      if (grid[cell] !== UNKNOWN) continue;
      const a = trial(puzzle, grid, ls, cell, FILLED, budget - work, trailA, dr, dc);
      work += a.work;
      if (a.status === 'solved') return { status: 'solved', work };
      undoTrail(grid, trailA);
      const b = trial(puzzle, grid, ls, cell, EMPTY, budget - work, trailB, dr, dc);
      work += b.work;
      if (b.status === 'solved') return { status: 'solved', work };
      if (work > budget) {
        undoTrail(grid, trailB);
        return { status: 'stuck', work };
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') {
        undoTrail(grid, trailB);
        return { status: 'contradiction', work };
      }
      let changed = false;
      if (a.status === 'contradiction') {
        // B's changes are already applied: the cell is EMPTY.
        changed = true;
      } else if (b.status === 'contradiction') {
        undoTrail(grid, trailB);
        for (let i = 0; i < trailA.n; i++) grid[trailA.idx[i]] = trailA.val[i];
        changed = true;
      } else {
        // Both stuck: keep the cells both trials agree on.
        undoTrail(grid, trailB);
        for (let i = 0; i < trailA.n; i++) {
          const c = trailA.idx[i];
          if (trailB.stamp[c] === trailB.mark && trailA.val[i] === trailB.valAt[c]) {
            grid[c] = trailA.val[i];
            changed = true;
          }
        }
        if (changed) {
          r = lineSolve(puzzle, grid, ls, budget - work);
          work += r.work;
          if (r.status !== 'stuck') return { status: r.status, work };
        }
      }
      if (changed) moved = true;
    }
  }
  return { status: 'stuck', work };
}

/**
 * All completions of one line consistent with its known cells, up to cap+1
 * (returns null when there are more than cap, or the enumeration work passes
 * work.limit). Each completion is an Int8Array of 0 (empty) / 1 (filled).
 * `work` counts recursive calls so the search budget bounds enumeration too.
 */
function enumerateLine(line, clue, cap, work) {
  const L = line.length;
  const k = clue.length;
  const out = [];
  const cur = new Int8Array(L);
  const rec = (j, pos) => {
    work.n++;
    if (out.length > cap || work.n > work.limit) return;
    if (j === k) {
      for (let i = pos; i < L; i++) if (line[i] === FILLED) return;
      out.push(cur.slice());
      return;
    }
    const len = clue[j];
    let rem = 0;
    for (let t = j; t < k; t++) rem += clue[t];
    rem += k - 1 - j;
    const maxStart = L - rem;
    for (let s = pos; s <= maxStart; s++) {
      let ok = true;
      for (let i = pos; i < s; i++) {
        if (line[i] === FILLED) {
          ok = false;
          break;
        }
      }
      if (!ok) break;
      for (let i = s; i < s + len; i++) {
        if (line[i] === EMPTY) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (s + len < L && line[s + len] === FILLED) continue;
      for (let i = s; i < s + len; i++) cur[i] = 1;
      rec(j + 1, s + len + 1);
      for (let i = s; i < s + len; i++) cur[i] = 0;
      if (out.length > cap || work.n > work.limit) return;
    }
  };
  rec(0, 0);
  return out.length > cap || work.n > work.limit ? null : out;
}

const LINE_BRANCH_CAP = 32;

/**
 * The line to branch on: lines ordered by fewest unknown cells, the first
 * (up to 5 tried) whose completions number 1..LINE_BRANCH_CAP. Returns null
 * when no such line shows up (caller falls back to branching on one cell).
 */
function chooseLineBranch(puzzle, grid, work) {
  const { width: W, height: H, rows, cols } = puzzle;
  const cands = [];
  for (let y = 0; y < H; y++) {
    let n = 0;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) n++;
    if (n > 0) cands.push({ isRow: true, idx: y, n });
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) n++;
    if (n > 0) cands.push({ isRow: false, idx: x, n });
  }
  cands.sort((a, b) => a.n - b.n || (a.isRow === b.isRow ? a.idx - b.idx : a.isRow ? -1 : 1));
  const lineBuf = new Int8Array(Math.max(W, H));
  let tried = 0;
  for (const c of cands) {
    if (tried >= 5) break;
    const L = c.isRow ? W : H;
    const clue = c.isRow ? rows[c.idx] : cols[c.idx];
    for (let i = 0; i < L; i++) {
      lineBuf[i] = c.isRow ? grid[c.idx * W + i] : grid[i * W + c.idx];
    }
    const comps = enumerateLine(lineBuf.subarray(0, L), clue, LINE_BRANCH_CAP, work);
    tried++;
    if (comps && comps.length >= 1) return { isRow: c.isRow, idx: c.idx, completions: comps };
  }
  return null;
}

/**
 * Depth-first search branching on whole lines: each node line-solves to a
 * fixed point, then assigns the line with the fewest completions one of its
 * completions, falling back to one cell when no line qualifies. Cheaper per
 * node than probing (no one-cell lookahead), so it explores far more nodes
 * per unit of budget. `start` is the grid to search from.
 */
function searchLine(puzzle, ls, budget, start) {
  let solution = null;
  let work = 0;
  let out = false;
  const visit = (grid) => {
    if (out || solution) return;
    const r = lineSolve(puzzle, grid, ls, budget - work);
    work += r.work;
    if (work > budget) {
      out = true;
      return;
    }
    if (r.status === 'contradiction') return;
    if (r.status === 'solved') {
      solution = grid;
      return;
    }
    const w = { n: 0, limit: 20000 };
    const br = chooseLineBranch(puzzle, grid, w);
    work += w.n;
    if (work > budget) {
      out = true;
      return;
    }
    if (br) {
      const { width: W, height: H } = puzzle;
      for (const comp of br.completions) {
        const g = grid.slice();
        if (br.isRow) {
          for (let x = 0; x < W; x++) g[br.idx * W + x] = comp[x] === 1 ? FILLED : EMPTY;
        } else {
          for (let y = 0; y < H; y++) g[y * W + br.idx] = comp[y] === 1 ? FILLED : EMPTY;
        }
        visit(g);
        if (out || solution) return;
      }
      return;
    }
    const cell = branchCell(puzzle, grid);
    if (cell < 0) return;
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[cell] = v;
      visit(g);
      if (out || solution) return;
    }
  };
  visit(start ? start.slice() : new Int8Array(puzzle.width * puzzle.height));
  return { solution, work, complete: !out };
}
function branchCell(puzzle, grid) {
  const { width: W, height: H } = puzzle;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

/** Change log for one trial: the cells line solving settled, with values. */
class Trail {
  constructor(size) {
    this.idx = new Int32Array(size);
    this.val = new Int8Array(size);
    this.valAt = new Int8Array(size);
    this.stamp = new Int32Array(size);
    this.mark = 0;
    this.n = 0;
  }
  begin() {
    this.n = 0;
    this.mark++;
  }
  record(cell, value) {
    if (this.stamp[cell] !== this.mark) {
      this.stamp[cell] = this.mark;
      this.idx[this.n] = cell;
      this.val[this.n] = value;
      this.n++;
    }
    this.valAt[cell] = value;
  }
}

/** Undo every change a trail recorded (cells go back to UNKNOWN). */
function undoTrail(grid, trail) {
  for (let i = 0; i < trail.n; i++) grid[trail.idx[i]] = UNKNOWN;
}

/**
 * Depth-first search for one solution, within `budget` line solves. At every
 * node below the root the grid is probed (one-cell lookahead on every unknown
 * cell); the root node only line-solves, since the caller already probed it.
 * Branches on the first unknown cell of the line with the fewest unknowns.
 * `start` is the grid to search from (already line-solved / probed).
 * {solution, work, complete}: complete when the whole tree was searched
 * within budget (or a solution was found).
 */
function search(puzzle, ls, budget, start) {
  let solution = null;
  let work = 0;
  let out = false;
  const visit = (grid, depth) => {
    if (out || solution) return;
    let status;
    if (depth === 0) {
      const r = lineSolve(puzzle, grid, ls, budget - work);
      work += r.work;
      status = r.status;
    } else {
      const r = probe(puzzle, grid, ls, budget - work);
      work += r.work;
      status = r.status;
    }
    if (work > budget) {
      out = true;
      return;
    }
    if (status === 'contradiction') return;
    if (status === 'solved') {
      solution = grid;
      return;
    }
    const cell = branchCell(puzzle, grid);
    if (cell < 0) return;
    for (const v of [FILLED, EMPTY]) {
      const g = grid.slice();
      g[cell] = v;
      visit(g, depth + 1);
      if (out || solution) return;
    }
  };
  visit(start ? start.slice() : new Int8Array(puzzle.width * puzzle.height), 0);
  return { solution, work, complete: !out };
}

/** Solve one puzzle; always returns a grid (unknowns left as EMPTY on fallback). */
function solvePuzzle(puzzle) {
  const budget = budgetFor(puzzle.width * puzzle.height);
  const ls = new LineSolver(Math.max(puzzle.width, puzzle.height));
  const grid = new Int8Array(puzzle.width * puzzle.height);
  let spent = 0;
  let r = lineSolve(puzzle, grid, ls, budget);
  spent += r.work;
  if (r.status === 'solved') return { grid, method: 'line', work: spent };
  if (r.status === 'stuck') {
    // Probing only at the root: it is the strongest single step, but a full
    // pass costs a lot, so it gets a bounded share of the budget.
    const probeBudget = Math.floor(budget * 0.5);
    r = probe(puzzle, grid, ls, probeBudget);
    spent += r.work;
    if (r.status === 'solved') return { grid, method: 'probe', work: spent };
  }
  if (r.status === 'stuck') {
    const s = search(puzzle, ls, budget - spent, grid);
    spent += s.work;
    if (s.solution) return { grid: s.solution, method: 'search', work: spent };
  }
  // Fallback: best partial grid, unknowns written empty (valid format, 0 points).
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) grid[i] = EMPTY;
  return { grid, method: 'fallback', work: spent };
}

/** Read one puzzle.txt into {width, height, rows, cols}. */
function readPuzzle(text) {
  const lines = text.split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (s) => (s === '0' || s === '' ? [] : s.split(' ').map(Number));
  const rows = [];
  const cols = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y].trim()));
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x].trim()));
  return { width, height, rows, cols };
}

for (const id of readdirSync(INPUT_DIR).sort()) {
  const puzzle = readPuzzle(readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8'));
  const { grid } = solvePuzzle(puzzle);
  const rows = [];
  for (let y = 0; y < puzzle.height; y++) {
    let s = '';
    for (let x = 0; x < puzzle.width; x++) s += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    rows.push(s);
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), rows.join('\n') + '\n');
}
