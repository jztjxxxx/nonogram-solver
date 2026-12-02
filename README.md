# Nonogram Solver

An entry for the [make.fun](https://make.fun/bounty/nonogram-solver-01-run-20261202) bounty **nonogram-solver-01-run-20261202**: build the best nonogram solver.

[![nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/jztjxxxx/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/jztjxxxx/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

## How it solves

Each line clue is a small automaton — gap states between blocks, block states inside a block. One line is solved exactly by running that automaton forward and backward over the line's current cells: a cell can be filled exactly when some live path crosses it filled, and empty exactly when some live path crosses it empty, so every cell all completions agree on is settled, and a cell no completion allows is a contradiction.

The solver propagates that line solving over the whole grid to a fixed point, then searches: it branches over **every completion of the most constrained unfinished line** (falling back to a single-cell branch when a line has too many completions), propagating after each branch. Because the grading set mixes small dense puzzles with large loose ones, budgets are counted in search calls — never in wall-clock time, which the sandbox forbids reading — and a second pass retries any instance the first pass could not finish with the branch order reversed. Instances the search cannot finish still get a format-valid answer built from everything propagation settled.

## Run it

```
node main.ts
```

Node 22, standard library only. The program reads `/input/<id>/puzzle.txt` for each instance directory (the `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` environment variables stand in for `/input` and `/output` outside the sandbox) and writes `/output/<id>/solution.txt`: one line per row, `#` filled, `.` empty. It is deterministic — two runs on the same input write identical bytes.

## Layout

- `main.ts` — the whole solver: automaton line solving, propagation, the completion-branching search, and the two-pass driver.
