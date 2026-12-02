[![Nonogram Solver](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram Solver

One program (`main.ts`, Node 22, no dependencies) that answers 10 nonogram
puzzles in a single run of at most 60 seconds.

## How it works

1. **Exact line solving** — every row and column is solved with a
   forward/backward dynamic program over its block placements: a cell is
   forced filled (or empty) only when every placement consistent with the
   known cells agrees on it. Rows and columns propagate to a fixed point.
2. **Probing** — each unknown cell is tried filled and empty (with line
   solving after each trial); a value that contradicts is ruled out, and the
   cells both trials agree on are kept. This runs at the root and at every
   search node.
3. **Depth-first search** — branches on the first unknown cell of the line
   with the fewest unknowns, with line solving and probing at every node.

The whole search runs on a deterministic work budget counted in line solves,
never the wall clock, so two executions write byte-identical answers.

## Usage

```sh
node main.ts   # reads /input/<id>/puzzle.txt, writes /output/<id>/solution.txt
```

Local testing (same layout as the kit starter):

```sh
MAKEFUN_INPUT_DIR=path/to/input MAKEFUN_OUTPUT_DIR=path/to/out node main.ts
```

## License

MIT — see [LICENSE](LICENSE).
