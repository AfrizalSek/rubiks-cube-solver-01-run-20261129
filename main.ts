// Entry point: node /bot/main.ts (Node 22, TS erasable syntax only).
// Reads $MAKEFUN_INPUT_DIR/<id>/cube.txt, writes
// $MAKEFUN_OUTPUT_DIR/<id>/solution.txt. Deterministic: node budgets only,
// no clock, no randomness.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fromFacelets, initTables, moveName, solveCube } from './solver.ts';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const BUDGET = 20000000;

initTables();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const { moves } = solveCube(cube, BUDGET);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
