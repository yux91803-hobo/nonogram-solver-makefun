# Nonogram Solver (`make.fun` entry)

[![Bounty](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/yux91803-hobo/nonogram-solver-makefun/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/yux91803-hobo/nonogram-solver-makefun/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

Deterministic, zero-dependency Node 22 nonogram solver built from scratch for the [nonogram-solver-01-run-20261202](https://make.fun/bounty/nonogram-solver-01-run-20261202) competition.

## Overview

- **Bounded-DP Line Propagator**: Exact `O(k * slack)` offset-coordinate forward/backward DP tracking per-block offset bounds `[minD, maxD]` to fixed point.
- **Order SAT Encoding (`ge(j, d)`)**: Pure 2/3-clause encoding over cell variables and monotone block-offset inequalities without auxiliary block-placement variables.
- **Bidirectional Probing & Level-0 Simplification**: Syncs DP block bounds with SAT unit propagation, probes block endpoints, midpoints, and frontier cells for failed literals and common deductions, and compacts the clause pool at level 0.
- **VMTF CDCL Search**: 1-UIP learning with recursive and binary-clause minimization, 3-tier LBD clause reduction, tight-region initial variable ordering, stall-triggered spatial patch hopping, and a two-phase schedule (backbone harvesting with Glucose EMA restarts + trail reuse, followed by Luby + target-phase deep dive) governed strictly by deterministic conflict and propagation budgets.
