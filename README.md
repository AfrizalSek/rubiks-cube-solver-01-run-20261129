# Rubik's Cube solver — make.fun rubiks-cube-solver-01-run-20261129

Kociemba two-phase solver, written from first principles (no vendored solver
code, no shipped tables — all tables are generated at runtime).

## How it works

- Cubie model (corners + edges with orientations), Kociemba coordinates:
  twist, flip, FRtoBR (slice), URFtoDLF, URtoDF, URtoUL, UBtoDF, parity.
- Phase-1 pruning is the max of three pairwise-combined tables, all built by
  BFS at runtime: twist×flip (2187×2048), twist×slice, flip×slice. This is
  much stronger than the max of separate twist/flip tables, which is why
  stock two-phase saturates near 19 moves.
- Phase-2 pruning: (URFtoDLF × slice-arrangement × parity) and
  (URtoDF × slice-arrangement × parity), plus edge-part tables used as a
  visit-order heuristic.
- Search: phase-1 iterative deepening per d1; at every subgroup leaf, phase 2
  with the moves left; keeps the best total found. Four deterministic
  variants share a fixed node budget: original / inverse cube × two face-try
  orders. Phase-1 children are visited in ascending (phase-2 guess, phase-1
  bound) order up to depth 3, which finds short phase-2 leaves earlier.
- Deterministic: fixed node budgets only — no wall clock, no randomness.
  Two runs write byte-identical outputs.

## Measured (practice set, kit checker)

- Score **692,912 / 1,000,000** (mean 18.9 moves; per cube 16–21).
- All 10 instances answered, wall ~15 s on this VM (limit 60 s).
- House baseline (kit first-solution two-phase): 564,967 on the same set.

## Files

- `main.ts` — entry point (`node /bot/main.ts`), reads
  `$MAKEFUN_INPUT_DIR`, writes `$MAKEFUN_OUTPUT_DIR`.
- `solver.ts` — cube model, coordinates, tables, search.
- `test/verify.mjs` — runs main.ts on the practice set (or a fresh set drawn
  with the kit generator), scores with the kit scorer, checks determinism.

## Verify

```
node test/verify.mjs practice
node test/verify.mjs fresh <64-hex-seed>
```

## License

MIT — see LICENSE.
