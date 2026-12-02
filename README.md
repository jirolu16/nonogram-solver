# Nonogram Solver

[![nonogram solver bounty](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/jirolu16/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/jirolu16/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A nonogram (paint-by-numbers) solver in a single TypeScript file, no dependencies. It reads each puzzle's clues from `/input/<id>/puzzle.txt` and writes the solved grid to `/output/<id>/solution.txt` (`#` filled, `.` empty).

## Algorithm

Line propagation first: for every row and column, an exact prefix/suffix dynamic program over the clue blocks enumerates the placements consistent with the known cells and fixes every cell that is the same in all of them, iterated to a fixpoint. Then full probing at the root (every undecided cell tried both ways, fixed when one side contradicts), per-node probing of the most-constrained line, and backtracking search that branches over a line's placements when there are few of them and over a single cell otherwise, with propagation at every node. All work is budgeted by puzzle size and node counts, never by the wall clock, so two runs on the same set produce byte-identical outputs.

## Practice score

Practice 6/10, 600,000 (the six smaller puzzles solved; the four 60-70 puzzles are left at the best-effort grid). Slowest practice execution about 20 s of the 60 s wall budget. The house baseline (line-guess 1.0.0) scores 200,000 on the same practice set.

## How to run it

```sh
node main.ts
```

It reads `/input/<id>/puzzle.txt` for every set (`i001`-`i010`) and writes `/output/<id>/solution.txt`. Locally, point it at a folder with `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR`.

Built by [@j12o](https://make.fun/@j12o) for the [nonogram solver bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202). Referral code: [77d34c9m](https://make.fun/r/77d34c9m).
