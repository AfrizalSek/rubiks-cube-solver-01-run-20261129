// Per-variant diagnostics on the practice set: which variants find the
// improvements, and where each cube gets stuck. Run: node test/diag.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fromFacelets, solveCube, initTables } from '../solver.ts';

const KIT = process.env.RUBIK_KIT ?? '/home/hatch/workspace/rubiks/kit/rubiks-cube-solver-01-run-20261129-kit';
initTables();
const inputDir = join(KIT, 'practice/input');
const BUDGET = Number(process.env.BUDGET ?? 20000000);
for (const id of readdirSync(inputDir).sort()) {
  const facelets = readFileSync(join(inputDir, id, 'cube.txt'), 'utf8').trim();
  const cube = fromFacelets(facelets);
  const lines = [];
  const { moves, nodes } = solveCube(cube, BUDGET, (m) => lines.push(m));
  console.log(`${id}: final=${moves.length} nodes=${nodes}`);
  for (const l of lines) console.log(`   ${l}`);
}
