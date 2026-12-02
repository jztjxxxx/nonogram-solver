// Nonogram solver: exact line solving by automaton dynamic programming,
// constraint propagation to a fixed point, and depth-first search that
// branches over every completion of the most constrained unfinished line.
//
// Each line clue forms a small automaton (gap states between blocks, block
// states inside a block). Solving a line exactly means running the
// automaton forward and backward over the line's cells: a cell can be
// filled exactly when some live path crosses it with a filled transition,
// and empty exactly when some live path crosses it empty. Cells that allow
// only one value are settled; a cell that allows neither is a
// contradiction. Propagation applies that to every line a change touches,
// and the search branches whole lines at a time, so each branch cascades.
//
// Deterministic: budgets are counted in search nodes, never in wall-clock
// time, and a second pass retries any instance the first pass could not
// finish, with the branch order reversed. Two runs write identical bytes.
//
// Input:  /input/<id>/puzzle.txt  ("<width> <height>", then the row clues,
//         then the column clues; an empty line's clue is "0")
// Output: /output/<id>/solution.txt (one line a row, '#' filled, '.' empty)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------------------
// The automaton tables for one line, built in shared scratch buffers
// (solveLine and lineCompletions never nest, so one set serves every call):
// fwd/bwd mark the (cell, state) pairs a completion can pass through.
// ---------------------------------------------------------------------------
const MAXL = 128;
const MAXS = 256;
const fwdTable = new Uint8Array((MAXL + 1) * MAXS);
const bwdTable = new Uint8Array((MAXL + 1) * MAXS);
const transEmpty = new Int32Array(MAXS);
const transFilled = new Int32Array(MAXS);
const blockBaseOf = new Int32Array(MAXL + 1);

function buildTables(line, clue) {
  const L = line.length;
  const k = clue.length;
  // State ids: gap j is state j (0..k). Block states follow: block j with r
  // cells placed (r = 1..clue[j]) gets id (k + 1) + (sum of clue[0..j-1]) + (r - 1).
  let S = k + 1;
  for (let j = 0; j < k; j++) {
    blockBaseOf[j] = S;
    S += clue[j];
  }
  blockBaseOf[k] = S;
  transEmpty.fill(-1, 0, S);
  transFilled.fill(-1, 0, S);
  for (let j = 0; j <= k; j++) {
    transEmpty[j] = j; // a gap absorbs any number of empty cells
    if (j < k) transFilled[j] = blockBaseOf[j]; // first cell of block j
  }
  for (let j = 0; j < k; j++) {
    for (let r = 1; r <= clue[j]; r++) {
      const id = blockBaseOf[j] + (r - 1);
      if (r < clue[j]) transFilled[id] = id + 1;
      else transEmpty[id] = j + 1; // block complete: next cell must be a gap
    }
  }
  fwdTable.fill(0, 0, (L + 1) * S);
  bwdTable.fill(0, 0, (L + 1) * S);
  fwdTable[0] = 1; // state G(0) at cell 0
  for (let c = 0; c < L; c++) {
    const cell = line[c];
    const rowBase = c * S;
    const nextBase = (c + 1) * S;
    for (let s = 0; s < S; s++) {
      if (fwdTable[rowBase + s] === 0) continue;
      if (cell !== FILLED && transEmpty[s] >= 0) fwdTable[nextBase + transEmpty[s]] = 1;
      if (cell !== EMPTY && transFilled[s] >= 0) fwdTable[nextBase + transFilled[s]] = 1;
    }
  }
  // Accepting states after the last cell: the trailing gap G(k), or the
  // last block ending flush with the line's end.
  const flush = k > 0 ? blockBaseOf[k - 1] + clue[k - 1] - 1 : -1;
  bwdTable[L * S + k] = 1;
  if (flush >= 0) bwdTable[L * S + flush] = 1;
  for (let c = L - 1; c >= 0; c--) {
    const cell = line[c];
    const rowBase = c * S;
    const nextBase = (c + 1) * S;
    for (let s = 0; s < S; s++) {
      let live = 0;
      if (cell !== FILLED && transEmpty[s] >= 0 && bwdTable[nextBase + transEmpty[s]] === 1) live = 1;
      else if (cell !== EMPTY && transFilled[s] >= 0 && bwdTable[nextBase + transFilled[s]] === 1) live = 1;
      if (live === 1) bwdTable[rowBase + s] = 1;
    }
  }
  return { L, k, S, flush };
}

// One line, solved exactly: writes into `out` every cell all completions
// agree on (UNKNOWN where they disagree); answers false on contradiction.
function solveLine(line, clue, out) {
  const L = line.length;
  // Fast path: a line with no unknown cells only needs its runs checked
  // against the clue — no DP tables at all.
  let hasUnknown = false;
  for (let c = 0; c < L; c++) {
    if (line[c] === UNKNOWN) {
      hasUnknown = true;
      break;
    }
  }
  if (!hasUnknown) {
    let j = 0;
    let run = 0;
    for (let c = 0; c < L; c++) {
      out[c] = line[c];
      if (line[c] === FILLED) run++;
      else if (run > 0) {
        if (clue[j] !== run) return false;
        j++;
        run = 0;
      }
    }
    if (run > 0) {
      if (clue[j] !== run) return false;
      j++;
    }
    return j === clue.length;
  }
  const { k, S, flush } = buildTables(line, clue);
  if (fwdTable[L * S + k] === 0 && (flush < 0 || fwdTable[L * S + flush] === 0)) return false;
  for (let c = 0; c < L; c++) {
    const cell = line[c];
    const rowBase = c * S;
    const nextBase = (c + 1) * S;
    let canFill = 0;
    let canEmpty = 0;
    for (let s = 0; s < S; s++) {
      if (fwdTable[rowBase + s] === 0) continue;
      if (cell !== EMPTY && transFilled[s] >= 0 && bwdTable[nextBase + transFilled[s]] === 1) canFill = 1;
      if (cell !== FILLED && transEmpty[s] >= 0 && bwdTable[nextBase + transEmpty[s]] === 1) canEmpty = 1;
      if (canFill === 1 && canEmpty === 1) break;
    }
    if (canFill === 0 && canEmpty === 0) return false;
    out[c] = canFill === 1 && canEmpty === 1 ? UNKNOWN : canFill === 1 ? FILLED : EMPTY;
  }
  return true;
}

// Every completion of one line (full FILLED/EMPTY patterns), enumerated
// over the automaton's live paths, up to a cap.
function lineCompletions(line, clue, cap) {
  const { L, k, flush } = buildTables(line, clue);
  const results = [];
  const acc = new Int8Array(L);
  const walk = (c, s) => {
    if (results.length >= cap) return;
    if (c === L) {
      if (s === k || s === flush) results.push(Int8Array.from(acc));
      return;
    }
    const cell = line[c];
    const nextBase = (c + 1) * (k + 1 + clue.reduce((a, b) => a + b, 0));
    if (cell !== FILLED && transEmpty[s] >= 0 && bwdTable[nextBase + transEmpty[s]] === 1) {
      acc[c] = EMPTY;
      walk(c + 1, transEmpty[s]);
    }
    if (cell !== EMPTY && transFilled[s] >= 0 && bwdTable[nextBase + transFilled[s]] === 1) {
      acc[c] = FILLED;
      walk(c + 1, transFilled[s]);
    }
  };
  walk(0, 0);
  return results;
}

// ---------------------------------------------------------------------------
// Whole-puzzle propagation: solve lines exactly, queueing every line a
// change touches, until a fixed point, a contradiction, or a full grid.
// A search child inherits its parent's fixed point, so it seeds the queue
// with only the lines through the cells it set.
// ---------------------------------------------------------------------------
class Puzzle {
  constructor(width, height, rowClues, colClues) {
    this.width = width;
    this.height = height;
    this.rowClues = rowClues;
    this.colClues = colClues;
    this.cells = new Int8Array(width * height);
    this.unknown = width * height;
    this.lineCells = new Int8Array(Math.max(width, height));
    this.lineOut = new Int8Array(Math.max(width, height));
  }

  clone() {
    const p = new Puzzle(this.width, this.height, this.rowClues, this.colClues);
    p.cells.set(this.cells);
    p.unknown = this.unknown;
    return p;
  }

  // Answers 'solved', 'stuck' or 'contradiction'.
  propagate(seedCells) {
    const { width, height } = this;
    const queue = [];
    const inQueue = new Uint8Array(width + height);
    const push = (li) => {
      if (inQueue[li] === 0) {
        queue.push(li);
        inQueue[li] = 1;
      }
    };
    if (seedCells.length === 0) {
      for (let i = 0; i < width + height; i++) push(i);
    } else {
      for (const pos of seedCells) {
        push(Math.floor(pos / width));
        push(height + (pos % width));
      }
    }
    let head = 0;
    while (head < queue.length) {
      const li = queue[head++];
      inQueue[li] = 0;
      const isRow = li < height;
      const idx = isRow ? li : li - height;
      const len = isRow ? width : height;
      const clue = isRow ? this.rowClues[idx] : this.colClues[idx];
      for (let c = 0; c < len; c++) {
        this.lineCells[c] = isRow ? this.cells[idx * width + c] : this.cells[c * width + idx];
      }
      if (!solveLine(this.lineCells.subarray(0, len), clue, this.lineOut)) return 'contradiction';
      for (let c = 0; c < len; c++) {
        const pos = isRow ? idx * width + c : c * width + idx;
        if (this.lineOut[c] !== UNKNOWN && this.cells[pos] === UNKNOWN) {
          this.cells[pos] = this.lineOut[c];
          this.unknown--;
          push(isRow ? height + c : c);
        }
      }
    }
    return this.unknown === 0 ? 'solved' : 'stuck';
  }
}

// ---------------------------------------------------------------------------
// Depth-first search: propagate, then branch over the completions of the
// line with the fewest unknown cells (capped; a line with more completions
// than the cap is branched on its first unknown cell instead). With
// `reverse` set, ties go to the last such line and completions are tried
// in reverse order — a different walk of the same tree for the retry pass.
// ---------------------------------------------------------------------------
const COMPLETION_CAP = 16;

function search(puzzle, seedCells, budget, reverse) {
  // Every call pays for its propagation up front, leaves included: the
  // budget therefore bounds the total work, not just the branching nodes.
  if (budget.nodes <= 0) return null;
  budget.nodes--;
  const state = puzzle.propagate(seedCells);
  if (state === 'contradiction') return null;
  if (state === 'solved') return puzzle;

  const { width, height } = puzzle;
  let branchLine = -1;
  let fewest = Infinity;
  for (let li = 0; li < width + height; li++) {
    const isRow = li < height;
    const idx = isRow ? li : li - height;
    const len = isRow ? width : height;
    let n = 0;
    for (let c = 0; c < len; c++) {
      if (puzzle.cells[isRow ? idx * width + c : c * width + idx] === UNKNOWN) n++;
    }
    if (n > 0 && (reverse ? n <= fewest : n < fewest)) {
      fewest = n;
      branchLine = li;
    }
  }
  if (branchLine < 0) return puzzle; // no unknowns: solved

  const isRow = branchLine < height;
  const idx = isRow ? branchLine : branchLine - height;
  const len = isRow ? width : height;
  const clue = isRow ? puzzle.rowClues[idx] : puzzle.colClues[idx];
  const line = new Int8Array(len);
  for (let c = 0; c < len; c++) {
    line[c] = isRow ? puzzle.cells[idx * width + c] : puzzle.cells[c * width + idx];
  }
  const completions = lineCompletions(line, clue, COMPLETION_CAP + 1);
  if (completions.length === 0) return null; // cannot happen: propagation ran
  if (reverse) completions.reverse();

  if (completions.length > COMPLETION_CAP) {
    let branchPos = -1;
    for (let c = 0; c < len; c++) {
      const pos = isRow ? idx * width + c : c * width + idx;
      if (puzzle.cells[pos] === UNKNOWN) {
        branchPos = pos;
        break;
      }
    }
    for (const value of reverse ? [EMPTY, FILLED] : [FILLED, EMPTY]) {
      const child = puzzle.clone();
      child.cells[branchPos] = value;
      child.unknown--;
      const solved = search(child, [branchPos], budget, reverse);
      if (solved !== null) return solved;
      if (budget.nodes <= 0) return null;
    }
    return null;
  }

  for (const pattern of completions) {
    const child = puzzle.clone();
    const changed = [];
    for (let c = 0; c < len; c++) {
      const pos = isRow ? idx * width + c : c * width + idx;
      if (child.cells[pos] === UNKNOWN) {
        child.cells[pos] = pattern[c];
        child.unknown--;
        changed.push(pos);
      }
    }
    const solved = search(child, changed, budget, reverse);
    if (solved !== null) return solved;
    if (budget.nodes <= 0) return null;
  }
  return null;
}

function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return {
    width,
    height,
    rowClues: lines.slice(1, 1 + height).map(clue),
    colClues: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

function gridText(puzzle) {
  const { width, height } = puzzle;
  const rows = [];
  for (let y = 0; y < height; y++) {
    let row = '';
    for (let x = 0; x < width; x++) {
      row += puzzle.cells[y * width + x] === FILLED ? '#' : '.';
    }
    rows.push(row);
  }
  return rows.join('\n') + '\n';
}

// Node budget for one instance, by grid area: typical instances finish
// in a few hundred calls; the budget only binds on the rare hard draw. A
// global budget across the set keeps the whole run inside its wall even
// if every instance is hard: pass 1 gives every instance a fair share so
// no early hard draw can starve the rest of the set, and pass 2 spends
// what is left on the failures.
function passBudget(area, globalLeft) {
  const byArea = area < 700 ? 1000 : area < 1600 ? 1500 : 2000;
  return Math.max(0, Math.min(byArea, globalLeft));
}

const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const ids = readdirSync(INPUT).sort();
const specs = ids.map((id) => readPuzzle(readFileSync(join(INPUT, id, 'puzzle.txt'), 'utf8')));
const answers = new Array(ids.length).fill(null);
let globalLeft = 9000;

// Pass 1: forward branch order.
for (let i = 0; i < ids.length; i++) {
  const spec = specs[i];
  const puzzle = new Puzzle(spec.width, spec.height, spec.rowClues, spec.colClues);
  const budget = { nodes: passBudget(spec.width * spec.height, globalLeft) };
  const before = budget.nodes;
  const solved = search(puzzle, [], budget, false);
  globalLeft -= before - budget.nodes;
  answers[i] = solved ?? puzzle; // a failed search still answers in format
  if (solved !== null) answers[i] = solved;
  else answers[i].failed = true;
}
// Pass 2: retry the failures with the reversed branch order and a
// larger share of whatever global budget remains.
for (let i = 0; i < ids.length; i++) {
  if (answers[i].failed !== true) continue;
  const spec = specs[i];
  const puzzle = new Puzzle(spec.width, spec.height, spec.rowClues, spec.colClues);
  const budget = { nodes: Math.min(2500, globalLeft) };
  if (budget.nodes <= 0) break;
  const before = budget.nodes;
  const solved = search(puzzle, [], budget, true);
  globalLeft -= before - budget.nodes;
  if (solved !== null) answers[i] = solved;
}
for (let i = 0; i < ids.length; i++) {
  mkdirSync(join(OUTPUT, ids[i]), { recursive: true });
  writeFileSync(join(OUTPUT, ids[i], 'solution.txt'), gridText(answers[i]));
}
