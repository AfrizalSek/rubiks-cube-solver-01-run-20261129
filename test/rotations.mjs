// Rotation correctness tests for multi-orientation solving.
// Run: node test/rotations.mjs
// Checks: (1) rotating the solved cube stays solved; (2) rotating 4x
// returns the original facelets; (3) for random cubes, solving the rotated
// cube and mapping the moves back solves the original (same length);
// (4) the same through the inverse-cube path.
import {
  solvedCubie, applyMoves, isSolved, toFacelets, rotateCubie, mapMoves,
  solveCube, initTables, invertCubie, invertMoves, fromFacelets,
} from '../solver.ts';

initTables();
let failures = 0;
const check = (cond, msg) => {
  if (!cond) { failures++; console.log('FAIL:', msg); }
  else console.log('ok:', msg);
};

// deterministic PRNG (mulberry32)
const rng = (() => {
  let s = 0x12345678;
  return () => {
    s |= 0; s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
})();
const scramble = (n) => {
  const c = solvedCubie();
  let last = -1;
  const moves = [];
  for (let i = 0; i < n; i++) {
    let f = (rng() * 6) | 0;
    while (f === last) f = (rng() * 6) | 0;
    last = f;
    const m = f * 3 + ((rng() * 3) | 0);
    moves.push(m);
  }
  applyMoves(c, moves);
  return c;
};

// 1. solved stays solved under rotation
for (let r = 0; r < 3; r++) check(isSolved(rotateCubie(solvedCubie(), r)), `rotate solved rot=${r} stays solved`);

// 2. four rotations return the original
for (let r = 1; r < 3; r++) {
  const c = scramble(17);
  const s0 = toFacelets(c);
  let d = c;
  for (let k = 0; k < 4; k++) d = rotateCubie(d, r);
  check(toFacelets(d) === s0, `rot=${r} applied 4x returns original`);
}

// 3/4. solve rotated cube, map moves back, replay on original
for (let t = 0; t < 4; t++) {
  const c = scramble(16 + ((rng() * 3) | 0));
  for (let r = 1; r < 3; r++) {
    const cr = rotateCubie(c, r);
    const sol = solveCube(cr, 2000000);
    const mapped = mapMoves(sol.moves, r);
    check(mapped.length === sol.moves.length, `t${t} rot=${r} length preserved (${sol.moves.length})`);
    const back = fromFacelets(toFacelets(c));
    applyMoves(back, mapped);
    check(isSolved(back), `t${t} rot=${r} mapped solution solves original (${sol.moves.length} moves)`);
    // inverse path: solve the inverse rotated cube, invert, map back
    const inv = invertCubie(cr);
    const solInv = solveCube(inv, 2000000);
    const mappedInv = mapMoves(invertMoves(solInv.moves), r);
    const back2 = fromFacelets(toFacelets(c));
    applyMoves(back2, mappedInv);
    check(isSolved(back2), `t${t} rot=${r} inverse-path mapped solution solves original (${solInv.moves.length} moves)`);
  }
}
// sanity: solveCube on an unrotated random cube
{
  const c = scramble(17);
  const sol = solveCube(c, 2000000);
  const back = fromFacelets(toFacelets(c));
  applyMoves(back, sol.moves);
  check(isSolved(back), `solveCube direct solves random cube (${sol.moves.length} moves)`);
}
console.log(failures === 0 ? 'ALL ROTATION TESTS PASSED' : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
