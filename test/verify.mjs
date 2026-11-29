// Verification script for the Rubik's Cube solver entry.
// Usage (from the repo root):
//   node test/verify.mjs [practice|fresh] [seed]
// - practice: runs main.ts on the kit practice set, scores with the kit
//   scorer, prints moves/points per instance + wall time, then runs main.ts
//   a second time and compares output bytes (determinism).
// - fresh <seed>: draws a fresh 10-cube set with the kit generator from a
//   hex seed, then verifies the same way (anti-overfit check).
// Paths to the kit are taken from RUBIK_KIT or the default location.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const KIT = process.env.RUBIK_KIT ?? '/home/hatch/workspace/rubiks/kit/rubiks-cube-solver-01-run-20261129-kit';
const MODE = process.argv[2] ?? 'practice';
const SEED = process.argv[3] ?? '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

const run = (args, env) => {
  const r = spawnSync('node', args, { env: { ...process.env, ...env }, encoding: 'utf8' });
  if (r.status !== 0) { console.error('FAILED:', args.join(' ')); console.error(r.stderr ?? r.stdout); process.exit(1); }
  return r.stdout;
};

const scoreOut = (outDir, refDir) => {
  const scoresDir = join(outDir, '..', 'scores-' + Date.now());
  mkdirSync(scoresDir, { recursive: true });
  run([join(KIT, 'program/scorer/score.ts')], {
    MAKEFUN_OUTPUT_DIR: outDir, MAKEFUN_REFERENCE_DIR: refDir, MAKEFUN_SCORES_DIR: scoresDir,
  });
  return JSON.parse(readFileSync(join(scoresDir, 'scores.json'), 'utf8'));
};

let inputDir, refDir;
if (MODE === 'practice') {
  inputDir = join(KIT, 'practice/input');
  refDir = join(KIT, 'practice/reference');
} else if (MODE === 'fresh') {
  // draw a fresh set with the kit generator (draw.ts needs seed.json)
  const drawIn = '/tmp/rubik-fresh-in';
  const drawOut = '/tmp/rubik-fresh-out';
  rmSync(drawIn, { recursive: true, force: true });
  rmSync(drawOut, { recursive: true, force: true });
  mkdirSync(drawIn, { recursive: true });
  writeFileSync(join(drawIn, 'seed.json'), JSON.stringify({ schema: 'agent-fun/instance-seed/v1', seed: SEED }));
  run([join(KIT, 'program/generator/draw.ts')], { MAKEFUN_INPUT_DIR: drawIn, MAKEFUN_OUTPUT_DIR: drawOut });
  inputDir = join(drawOut, 'input');
  refDir = join(drawOut, 'reference');
  const man = JSON.parse(readFileSync(join(refDir, 'manifest.json'), 'utf8'));
  console.log('fresh set pars:', man.instances.map((i) => i.id + ':' + i.key.par).join(' '));
} else {
  console.error('unknown mode', MODE);
  process.exit(1);
}

const out1 = '/tmp/rubik-out1';
const out2 = '/tmp/rubik-out2';
rmSync(out1, { recursive: true, force: true });
rmSync(out2, { recursive: true, force: true });
const t0 = Date.now();
run([join(ROOT, 'main.ts')], { MAKEFUN_INPUT_DIR: inputDir, MAKEFUN_OUTPUT_DIR: out1 });
const wall1 = Date.now() - t0;
const scores = scoreOut(out1, refDir);
console.log(`mode=${MODE} score=${scores.score} passed=${scores.passed} answered=${scores.answered} wallMs=${wall1}`);
let totMoves = 0;
for (const id of readdirSync(out1).sort()) {
  const sol = readFileSync(join(out1, id, 'solution.txt'), 'utf8').trim();
  const n = sol === '' ? 0 : sol.split(/\s+/).length;
  totMoves += n;
  console.log(`  ${id}: ${n} moves, ${scores[id]} pts :: ${sol}`);
}
console.log(`  meanMoves=${(totMoves / 10).toFixed(2)}`);
// determinism: second run, byte compare
const t1 = Date.now();
run([join(ROOT, 'main.ts')], { MAKEFUN_INPUT_DIR: inputDir, MAKEFUN_OUTPUT_DIR: out2 });
const wall2 = Date.now() - t1;
let identical = true;
for (const id of readdirSync(out1).sort()) {
  const a = readFileSync(join(out1, id, 'solution.txt'));
  const b = readFileSync(join(out2, id, 'solution.txt'));
  if (!a.equals(b)) { identical = false; console.log(`  DETERMINISM FAIL ${id}`); }
}
console.log(`determinism 2 runs byte-identical: ${identical} (wall2Ms=${wall2})`);
// repo size
let bytes = 0;
const walk = (d) => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, e.name);
    if (e.isDirectory()) walk(p);
    else bytes += readFileSync(p).length + p.length;
  }
};
walk(ROOT);
console.log(`repo bytes (files + paths, approx): ${bytes} (limit 1048576)`);
