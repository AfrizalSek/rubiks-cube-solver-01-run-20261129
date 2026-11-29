// Rubik's Cube solver — Kociemba two-phase, written from first principles.
// Own work: cubie model + coordinates + tables generated at runtime from the
// geometry of the cube (no vendored solver code, no shipped tables).
// Key ideas over stock two-phase:
//  - combined twist x flip pruning table (2187 x 2048) for phase 1, instead of
//    the max of two separate twist/flip tables;
//  - total-bounded iterative deepening (total length 16 -> 20): the search
//    looks for a solution of at most T moves total, instead of taking the
//    first phase-1 solution and hoping phase 2 is short;
//  - inverse split: the inverse cube is searched too when it can still win;
//  - fixed node budgets (never the wall clock) so two runs are byte-identical.
//
// Coordinates (all standard Kociemba):
//   twist 0..2186  base-3 of corner orientations co[0..6]
//   flip  0..2047  base-2 of edge orientations eo[0..10]
//   FRtoBR 0..11879  slice edges FR,FL,BL,BR among the 12 edge positions
//   URFtoDLF 0..20159  corners URF..DLF among the 8 corner positions
//   URtoUL / UBtoDF 0..1319  edges UR..UL / UB..DF among the 12 positions
//   URtoDF 0..20159  edges UR..DF, only meaningful inside subgroup H
//   slice = FRtoBR / 24 (0..494), parity = corner parity (0/1)
// Subgroup H = <U,D,R2,F2,L2,B2>: a cube is in H iff twist=flip=slice=0.

export const FACES = 'URFDLB';
export const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
export const moveFace = (m: number): number => (m / 3) | 0;

// ---------------------------------------------------------------- cube geometry
// Corner slots: URF UFL ULB UBR DFR DLF DBL DRB (0..7).
// Edge slots:   UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// A quarter turn is stored "to <- from": cp[to] = slot whose cubie moves to
// `to`, co[to] = orientation delta added at `to`. Derived from the geometry
// (a clockwise turn seen looking straight at the face); verified against the
// kit checker by replay (see test/).
const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet indices (Kociemba order, faces U,R,F,D,L,B, 9 facelets each).
const F = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [F('U', 9), F('R', 1), F('F', 3)],
  [F('U', 7), F('F', 1), F('L', 3)],
  [F('U', 1), F('L', 1), F('B', 3)],
  [F('U', 3), F('B', 1), F('R', 3)],
  [F('D', 3), F('F', 9), F('R', 7)],
  [F('D', 1), F('L', 9), F('F', 7)],
  [F('D', 7), F('B', 9), F('L', 7)],
  [F('D', 9), F('R', 9), F('B', 7)],
];
const EDGE_FACELET = [
  [F('U', 6), F('R', 2)],
  [F('U', 8), F('F', 2)],
  [F('U', 4), F('L', 2)],
  [F('U', 2), F('B', 2)],
  [F('D', 6), F('R', 8)],
  [F('D', 2), F('F', 8)],
  [F('D', 4), F('L', 8)],
  [F('D', 8), F('B', 8)],
  [F('F', 6), F('R', 4)],
  [F('F', 4), F('L', 6)],
  [F('B', 6), F('L', 4)],
  [F('B', 4), F('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
export const solvedCubie = (): Cubie => ({
  cp: [0, 1, 2, 3, 4, 5, 6, 7],
  co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
});
export function applyMove(c: Cubie, m: number): void {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) {
    const cp = c.cp, co = c.co, ep = c.ep, eo = c.eo;
    const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
    for (let to = 0; to < 8; to++) { const from = CP[f][to]; ncp[to] = cp[from]; nco[to] = (co[from] + CO[f][to]) % 3; }
    for (let to = 0; to < 12; to++) { const from = EP[f][to]; nep[to] = ep[from]; neo[to] = (eo[from] + EO[f][to]) % 2; }
    c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
  }
}
export function applyMoves(c: Cubie, moves: number[]): void { for (const m of moves) applyMove(c, m); }
export function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
export function toFacelets(c: Cubie): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}
export function fromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}
export function invertCubie(c: Cubie): Cubie {
  const r = solvedCubie();
  for (let i = 0; i < 8; i++) { r.cp[c.cp[i]] = i; r.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { r.ep[c.ep[i]] = i; r.eo[c.ep[i]] = c.eo[i]; }
  return r;
}
export function invertMoves(moves: number[]): number[] {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    out[i] = (m % 3 === 1) ? m : (m + (m % 3 === 0 ? 2 : -2));
  }
  return out;
}

// ---------------------------------------------------------------- combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) s = (s * (n - i)) / (i + 1);
  return s;
}
// Permutation coordinate for the pieces lo..hi among n slots: colex rank for
// the position set, Lehmer rank for their order. coord = comb * k! + perm.
// fromEnd: rank the position set from the far end (position n-1 down), so
// rank 0 is the LAST k positions. Only FRtoBR uses it: its rank 0 must be
// the slice edges sitting in the slice (positions 8..11), i.e. the solved
// cube has FRtoBR 0 and slice = FRtoBR / 24 is 0 exactly in subgroup H.
function permGet(perm: ArrayLike<number>, lo: number, hi: number, n: number, fromEnd = false): number {
  const k = hi - lo + 1;
  let a = 0, x = 0;
  const vals = new Array(k);
  if (fromEnd) {
    // combination rank from the far end (rank 0 = the last k positions),
    // but the permutation order is always by ascending position.
    for (let j = n - 1; j >= 0; j--) {
      const p = perm[j];
      if (p >= lo && p <= hi) { a += cnk(n - 1 - j, x + 1); x++; }
    }
    let y = 0;
    for (let j = 0; j < n; j++) {
      const p = perm[j];
      if (p >= lo && p <= hi) vals[y++] = p;
    }
  } else {
    for (let j = 0; j < n; j++) {
      const p = perm[j];
      if (p >= lo && p <= hi) { a += cnk(j, x + 1); vals[x] = p; x++; }
    }
  }
  let b = 0;
  for (let t = 0; t < k; t++) {
    let smaller = 0;
    for (let u = t + 1; u < k; u++) if (vals[u] < vals[t]) smaller++;
    b += smaller * FACT[k - 1 - t];
  }
  return a * FACT[k] + b;
}
function permSet(perm: number[], idx: number, lo: number, hi: number, n: number, fromEnd = false): void {
  const k = hi - lo + 1;
  let b = idx % FACT[k];
  let a = (idx / FACT[k]) | 0;
  for (let j = 0; j < n; j++) perm[j] = -1;
  const r = new Array(k);
  for (let t = k - 1; t >= 0; t--) {
    let q = t;
    while (cnk(q + 1, t + 1) <= a) q++;
    a -= cnk(q, t + 1);
    r[t] = q;
  }
  // ascending positions holding the pieces; fromEnd mirrors them to the far end
  const pos = new Array(k);
  if (fromEnd) { for (let s = 0; s < k; s++) pos[s] = n - 1 - r[k - 1 - s]; }
  else { for (let s = 0; s < k; s++) pos[s] = r[s]; }
  const rem = new Array(k);
  for (let t = 0; t < k; t++) rem[t] = lo + t;
  for (let t = 0; t < k; t++) {
    const f = FACT[k - 1 - t];
    const d = (b / f) | 0;
    b %= f;
    perm[pos[t]] = rem.splice(d, 1)[0];
  }
}
const twistGet = (c: Cubie): number => { let v = 0; for (let i = 0; i < 7; i++) v = 3 * v + c.co[i]; return v; };
const twistSet = (c: Cubie, v: number): void => { let p = 0; for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; v = (v / 3) | 0; p += c.co[i]; } c.co[7] = (3 - (p % 3)) % 3; };
const flipGet = (c: Cubie): number => { let v = 0; for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i]; return v; };
const flipSet = (c: Cubie, v: number): void => { let p = 0; for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; v = (v / 2) | 0; p += c.eo[i]; } c.eo[11] = (2 - (p % 2)) % 2; };
const cornerParity = (c: Cubie): number => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
};
// (exported for tests / verification scripts)
export { permGet, permSet };
export const twistGetPub = twistGet;
export const flipGetPub = flipGet;
export const cornerParityPub = cornerParity;

// ---------------------------------------------------------------- tables
const N_TWIST = 2187, N_FLIP = 2048, N_FR = 11880, N_UD = 20160, N_UU = 1320, N_UB = 1320;
const N_SLICE = 495, N_ARR = 24, N_PAR = 2;
// Phase-2 moves: U U2 U' R2 F2 D D2 D' L2 B2
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN2 = new Uint8Array(18);
for (const m of MOVES2) IN2[m] = 1;
// Allowed faces after face `last` (6 = none): not the same face, and not the
// opposite face in the "backwards" order (D after U is skipped: U/D commute,
// so one order suffices). Same rule the generator uses for scrambles.
// The combined twist-flip BFS needs all 18 moves: U/D permute the twist and
// flip digits among the U/D slots, so they do change these coordinates.
const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];

type Tables = {
  tw: Int32Array; fl: Int32Array; fr: Int32Array; ud: Int32Array;
  udf: Int32Array; uu: Int32Array; ub: Int32Array;
  tf: Uint8Array; slice: Uint8Array; sliceTwist: Uint8Array; sliceFlip: Uint8Array;
  p2a: Uint8Array; p2b: Uint8Array; p2uu: Uint8Array; p2ub: Uint8Array;
  merge: Int32Array;
};
let TBL: Tables | null = null;

function moveTable(kind: string, size: number): Int32Array {
  const tab = new Int32Array(size * 18);
  const c = solvedCubie();
  for (let i = 0; i < size; i++) {
    if (kind === 'twist') twistSet(c, i);
    else if (kind === 'flip') flipSet(c, i);
    else if (kind === 'fr') permSet(c.ep, i, 8, 11, 12, true);
    else if (kind === 'ud') permSet(c.cp, i, 0, 5, 8);
    else if (kind === 'udf') permSet(c.ep, i, 0, 5, 12);
    else if (kind === 'uu') permSet(c.ep, i, 0, 2, 12);
    else if (kind === 'ub') permSet(c.ep, i, 3, 5, 12);
    // reset the untouched half so stale -1s / orientations cannot leak in
    if (kind === 'twist' || kind === 'flip') { c.cp = [0, 1, 2, 3, 4, 5, 6, 7]; c.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; }
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) {
        applyMove(c, f * 3);
        tab[i * 18 + f * 3 + p] = kind === 'twist' ? twistGet(c)
          : kind === 'flip' ? flipGet(c)
          : kind === 'fr' ? permGet(c.ep, 8, 11, 12, true)
          : kind === 'ud' ? permGet(c.cp, 0, 5, 8)
          : kind === 'udf' ? permGet(c.ep, 0, 5, 12)
          : kind === 'uu' ? permGet(c.ep, 0, 2, 12)
          : permGet(c.ep, 3, 5, 12);
      }
      applyMove(c, f * 3); // fourth quarter turn restores the face
    }
  }
  return tab;
}

function bfsPrune(size: number, moves: ArrayLike<number>, next: (i: number, m: number) => number, start = 0): Uint8Array {
  const tab = new Uint8Array(size).fill(255);
  tab[start] = 0;
  const q = new Int32Array(size);
  let head = 0, tail = 0, done = 1;
  q[tail++] = start;
  for (let depth = 0; done < size; depth++) {
    const levelEnd = tail;
    while (head < levelEnd) {
      const i = q[head++];
      for (let k = 0; k < moves.length; k++) {
        const j = next(i, moves[k]);
        if (tab[j] === 255) { tab[j] = depth + 1; q[tail++] = j; done++; }
      }
    }
    if (tail === head) break; // unreachable states (should not happen)
  }
  return tab;
}

export function initTables(): Tables {
  if (TBL) return TBL;
  const tw = moveTable('twist', N_TWIST);
  const fl = moveTable('flip', N_FLIP);
  const fr = moveTable('fr', N_FR);
  const ud = moveTable('ud', N_UD);
  const udf = moveTable('udf', N_UD);
  const uu = moveTable('uu', N_UU);
  const ub = moveTable('ub', N_UB);
  // merge: URtoUL x UBtoDF -> URtoDF (only the 336x336 in-H block is used)
  const merge = new Int32Array(336 * 336).fill(-1);
  const a = solvedCubie(), b = solvedCubie();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      permSet(a.ep, x, 0, 2, 12);
      permSet(b.ep, y, 3, 5, 12);
      let bad = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { bad = true; break; }
          b.ep[i] = a.ep[i];
        }
      }
      merge[x * 336 + y] = bad ? -1 : permGet(b.ep, 0, 5, 12);
    }
  }
  // combined twist x flip pruning (the phase-1 workhorse)
  const tf = bfsPrune(N_TWIST * N_FLIP, ALL_MOVES, (i, m) => {
    const t = (i / N_FLIP) | 0, f = i % N_FLIP;
    return tw[t * 18 + m] * N_FLIP + fl[f * 18 + m];
  });
  // slice-only pruning (495)
  const slice = bfsPrune(N_SLICE, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17], (i, m) => {
    const nf = fr[i * N_ARR * 18 + m];
    return (nf / N_ARR) | 0;
  });
  // pairwise-combined phase-1 pruning: twist x slice and flip x slice.
  // Together with twist x flip they bound phase-1 distance from three sides;
  // each alone is weaker, their max is much stronger than any single one.
  const sliceTwist = bfsPrune(N_TWIST * N_SLICE, ALL_MOVES, (i, m) => {
    const t = (i / N_SLICE) | 0, s = i % N_SLICE;
    return tw[t * 18 + m] * N_SLICE + ((fr[s * N_ARR * 18 + m] / N_ARR) | 0);
  });
  const sliceFlip = bfsPrune(N_FLIP * N_SLICE, ALL_MOVES, (i, m) => {
    const f = (i / N_SLICE) | 0, s = i % N_SLICE;
    return fl[f * 18 + m] * N_SLICE + ((fr[s * N_ARR * 18 + m] / N_ARR) | 0);
  });
  // phase-2 pruning: (URFtoDLF x slice-arrangement x parity) and (URtoDF x ... )
  const p2a = bfsPrune(N_UD * N_ARR * N_PAR, MOVES2, (i, m) => {
    const par = i % 2, arr = ((i / 2) | 0) % N_ARR, c = ((i / 2 / N_ARR) | 0);
    const nc = ud[c * 18 + m];
    const nf = fr[arr * 18 + m]; // arr<24: slice part 0, phase-2 moves keep it so
    return (nc * N_ARR + nf) * 2 + ((m % 3 === 1) ? par : 1 - par);
  });
  const p2b = bfsPrune(N_UD * N_ARR * N_PAR, MOVES2, (i, m) => {
    const par = i % 2, arr = ((i / 2) | 0) % N_ARR, c = ((i / 2 / N_ARR) | 0);
    const nc = udf[c * 18 + m];
    const nf = fr[arr * 18 + m];
    return (nc * N_ARR + nf) * 2 + ((m % 3 === 1) ? par : 1 - par);
  });
  // Edge-part phase-2 pruning: (URtoUL x slice-arrangement x parity) and
  // (UBtoDF x ...). Small tables, but unlike URtoDF they are defined for ANY
  // cube, so they also serve as a phase-1 visit-order heuristic (below).
  const p2uu = bfsPrune(N_UU * N_ARR * N_PAR, MOVES2, (i, m) => {
    const par = i % 2, arr = ((i / 2) | 0) % N_ARR, c = ((i / 2 / N_ARR) | 0);
    const nc = uu[c * 18 + m];
    const nf = fr[arr * 18 + m];
    return (nc * N_ARR + nf) * 2 + ((m % 3 === 1) ? par : 1 - par);
  });
  // NOTE: the UBtoDF coordinate of the SOLVED cube is 114, not 0 (edges
  // 3,4,5 sit at positions 3,4,5: C(3,1)+C(4,2)+C(5,3) = 19, x 6! = 114).
  // A BFS rooted at 0 measures distance from an arbitrary state, not from
  // solved, so its values are NOT lower bounds (a 1-move cube read 5).
  // Root it at the solved coordinate instead.
  const ubSolved = permGet(solvedCubie().ep, 3, 5, 12);
  const p2ub = bfsPrune(N_UU * N_ARR * N_PAR, MOVES2, (i, m) => {
    const par = i % 2, arr = ((i / 2) | 0) % N_ARR, c = ((i / 2 / N_ARR) | 0);
    const nc = ub[c * 18 + m];
    const nf = fr[arr * 18 + m];
    return (nc * N_ARR + nf) * 2 + ((m % 3 === 1) ? par : 1 - par);
  }, (ubSolved * N_ARR + 0) * N_PAR + 0);
  TBL = { tw, fl, fr, ud, udf, uu, ub, tf, slice, sliceTwist, sliceFlip, p2a, p2b, p2uu, p2ub, merge };
  return TBL;
}
export function tableStats(): Record<string, number> {
  const t = initTables();
  let unreachable = 0, tfMax = 0, sliceMax = 0, stMax = 0, sfMax = 0, p2aMax = 0, p2bMax = 0;
  let stUnreach = 0, sfUnreach = 0;
  for (let i = 0; i < t.tf.length; i++) { if (t.tf[i] === 255) unreachable++; else if (t.tf[i] > tfMax) tfMax = t.tf[i]; }
  for (let i = 0; i < t.slice.length; i++) if (t.slice[i] > sliceMax) sliceMax = t.slice[i];
  for (let i = 0; i < t.sliceTwist.length; i++) { if (t.sliceTwist[i] === 255) stUnreach++; else if (t.sliceTwist[i] > stMax) stMax = t.sliceTwist[i]; }
  for (let i = 0; i < t.sliceFlip.length; i++) { if (t.sliceFlip[i] === 255) sfUnreach++; else if (t.sliceFlip[i] > sfMax) sfMax = t.sliceFlip[i]; }
  for (let i = 0; i < t.p2a.length; i++) if (t.p2a[i] > p2aMax) p2aMax = t.p2a[i];
  for (let i = 0; i < t.p2b.length; i++) if (t.p2b[i] > p2bMax) p2bMax = t.p2b[i];
  return { tfUnreachable: unreachable, tfMax, sliceMax, stMax, stUnreach, sfMax, sfUnreach, p2aMax, p2bMax };
}

// Phase-2 lower bound from the parts defined for ANY cube (not just subgroup
// states): corners+slice, edges UR..UL+slice, edges UB..DF+slice. Used only
// as a visit-order heuristic in phase 1 (never as a prune: it is not a lower
// bound on the total), to reach subgroup leaves with small phase-2 distance
// earlier. Inside the subgroup it is dominated by the full h2 below.
export function h2partial(t: Tables, udc: number, uuc: number, ubc: number, frc: number, par: number): number {
  const arr = frc % N_ARR;
  // 255 = unreachable in the projected graph (the child is not in H, so its
  // edge projection cannot be reached by phase-2 moves alone): ignore it,
  // do not let it dominate the max.
  let h = t.p2a[(udc * N_ARR + arr) * 2 + par];
  const b = t.p2uu[(uuc * N_ARR + arr) * 2 + par];
  if (b !== 255 && b > h) h = b;
  const c = t.p2ub[(ubc * N_ARR + arr) * 2 + par];
  if (c !== 255 && c > h) h = c;
  return h;
}

// Phase-1 lower bound: the max of the three pairwise-combined pruning tables.
export function h1bound(t: Tables, twc: number, flc: number, frc: number): number {
  const sl = (frc / N_ARR) | 0;
  const a = t.tf[twc * N_FLIP + flc];
  const b = t.sliceTwist[twc * N_SLICE + sl];
  const c = t.sliceFlip[flc * N_SLICE + sl];
  return a > b ? (a > c ? a : c) : (b > c ? b : c);
}

// ---------------------------------------------------------------- search
export type SolveStats = { moves: number[] | null; nodes: number; nodes1: number; nodes2: number; budgetHit: boolean; ordered?: number };

// Best-solution search: phase-1 iterative deepening per d1, phase 2 with the
// moves left at every subgroup leaf, keeps improving the best total until
// d1 reaches it or the node cap is spent. Each d1 level is enumerated once.
// `faceOrder` permutes the order faces are tried: same leaves, different
// visit order, so different variants find different good leaves first.
export function searchBest(t: Tables, start: { tw: number; fl: number; fr: number; ud: number; uu: number; ub: number; par: number }, maxLen: number, cap: number, faceOrder: readonly number[] = [0, 1, 2, 3, 4, 5], orderH2Depth = -1, orderH2Togo = -1): SolveStats {
  const path = new Int8Array(24);
  let nodes = 0, nodes1 = 0, nodes2 = 0, ordered = 0;
  let stop = false;
  let best: number[] | null = null;
  let bestLen = maxLen + 1;
  const next1: Int8Array[] = [];
  const next2: Int8Array[] = [];
  for (let last = 0; last < 7; last++) {
    const a: number[] = [];
    for (const f of faceOrder) if (last === 6 || (f !== last && f !== last - 3)) for (let p = 0; p < 3; p++) a.push(f * 3 + p);
    next1.push(Int8Array.from(a));
    const b: number[] = [];
    for (const f of faceOrder) for (const m of MOVES2) if (((m / 3) | 0) === f && (last === 6 || (f !== last && f !== last - 3))) b.push(m);
    next2.push(Int8Array.from(b));
  }
  // Phase-2 lower bound: the max of FOUR projections (corners, UR..DF edges,
  // UR..UL edges, UB..DF edges), each crossed with slice-arrangement and
  // parity. Each projection's BFS distance is a lower bound on the phase-2
  // distance, so their max is too — and it is noticeably tighter than the
  // usual two-table max, which underestimates the true d2 by 1-2 and makes
  // failed d2 attempts explore huge subtrees.
  const h2 = (udc: number, udf: number, uuc: number, ubc: number, frc: number, par: number): number => {
    const a = t.p2a[(udc * N_ARR + frc) * 2 + par];
    const b = t.p2b[(udf * N_ARR + frc) * 2 + par];
    const c = t.p2uu[(uuc * N_ARR + frc) * 2 + par];
    const d = t.p2ub[(ubc * N_ARR + frc) * 2 + par];
    let m = a > b ? a : b;
    if (c > m) m = c;
    if (d > m) m = d;
    return m;
  };
  const dfs2 = (depth: number, rem: number, udc: number, udf: number, uuc: number, ubc: number, frc: number, par: number, last: number): boolean => {
    if (++nodes > cap) { stop = true; return false; }
    nodes2++;
    if (rem === 0) return udc === 0 && udf === 0 && frc === 0 && par === 0;
    if (h2(udc, udf, uuc, ubc, frc, par) > rem) return false;
    const next = next2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (dfs2(depth + 1, rem - 1, t.ud[udc * 18 + m], t.udf[udf * 18 + m], t.uu[uuc * 18 + m], t.ub[ubc * 18 + m], t.fr[frc * 18 + m], (m % 3 === 1) ? par : 1 - par, (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  };
  const tryPhase2 = (d1: number, udc: number, uuc: number, ubc: number, frc: number, par: number): void => {
    const udf = t.merge[uuc * 336 + ubc];
    if (udf < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = h2(udc, udf, uuc, ubc, frc, par);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (dfs2(d1, d2, udc, udf, uuc, ubc, frc, par, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        return;
      }
      if (stop) return;
    }
  };
  // Per-depth scratch for visit-order sorting (reused, no allocation in the loop).
  const SCR = 24;
  const candMove = new Int8Array(SCR * 18);
  const candKey = new Int16Array(SCR * 18);
  const candC = new Int32Array(SCR * 18 * 7);
  const candIdx = new Int8Array(SCR * 18);
  const dfs1 = (depth: number, togo: number, twc: number, flc: number, frc: number, udc: number, uuc: number, ubc: number, par: number, last: number): void => {
    if (++nodes > cap) { stop = true; return; }
    nodes1++;
    if (togo === 0) {
      if (twc === 0 && flc === 0 && frc < N_ARR && (depth === 0 || !IN2[path[depth - 1]])) tryPhase2(depth, udc, uuc, ubc, frc, par);
      return;
    }
    if (h1bound(t, twc, flc, frc) > togo) return;
    const next = next1[last];
    if ((orderH2Depth >= 0 && depth <= orderH2Depth) || (orderH2Togo >= 0 && togo <= orderH2Togo)) {
      ordered++;
      // Visit children in ascending (phase-2-distance guess, phase-1 bound)
      // order, so subgroup leaves with a short phase 2 come up first.
      const base = depth * 18;
      let n = 0;
      for (let k = 0; k < next.length; k++) {
        const m = next[k];
        const ntw = t.tw[twc * 18 + m];
        const nfl = t.fl[flc * 18 + m];
        const nfr = t.fr[frc * 18 + m];
        const h1c = h1bound(t, ntw, nfl, nfr);
        if (h1c > togo - 1) continue;
        const nud = t.ud[udc * 18 + m];
        const nuu = t.uu[uuc * 18 + m];
        const nub = t.ub[ubc * 18 + m];
        const npar = (m % 3 === 1) ? par : 1 - par;
        const h2p = h2partial(t, nud, nuu, nub, nfr, npar);
        const o = base + n;
        candMove[o] = m;
        candKey[o] = h2p * 16 + h1c;
        const c7 = o * 7;
        candC[c7] = ntw; candC[c7 + 1] = nfl; candC[c7 + 2] = nfr; candC[c7 + 3] = nud;
        candC[c7 + 4] = nuu; candC[c7 + 5] = nub; candC[c7 + 6] = npar;
        candIdx[o] = n;
        n++;
      }
      // insertion sort of the indices by key (n <= 18)
      for (let i = 1; i < n; i++) {
        const v = candIdx[base + i];
        const kv = candKey[base + v];
        let j = i - 1;
        while (j >= 0 && candKey[base + candIdx[base + j]] > kv) { candIdx[base + j + 1] = candIdx[base + j]; j--; }
        candIdx[base + j + 1] = v;
      }
      for (let ii = 0; ii < n; ii++) {
        const ci = candIdx[base + ii];
        const o = base + ci;
        const c7 = o * 7;
        path[depth] = candMove[o];
        dfs1(depth + 1, togo - 1, candC[c7], candC[c7 + 1], candC[c7 + 2], candC[c7 + 3], candC[c7 + 4], candC[c7 + 5], candC[c7 + 6], (candMove[o] / 3) | 0);
        if (stop) return;
      }
      return;
    }
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      dfs1(depth + 1, togo - 1, t.tw[twc * 18 + m], t.fl[flc * 18 + m], t.fr[frc * 18 + m], t.ud[udc * 18 + m], t.uu[uuc * 18 + m], t.ub[ubc * 18 + m], (m % 3 === 1) ? par : 1 - par, (m / 3) | 0);
      if (stop) return;
    }
  };
  for (let d1 = 0; d1 < bestLen && !stop; d1++) dfs1(0, d1, start.tw, start.fl, start.fr, start.ud, start.uu, start.ub, start.par, 6);
  return { moves: best, nodes, nodes1, nodes2, budgetHit: stop, ordered };
}

// ---------------------------------------------------------------- rotations
// Whole-cube rotations, for multi-orientation solving: the two-phase
// subgroup H = <U,D,R2,F2,L2,B2> treats the U/D axis as special, so solving
// the same cube with a different axis as U/D explores a different search
// tree and often finds a shorter solution. Three axes: identity (U/D),
// MX (F/B becomes U/D), MZ (R/L becomes U/D).
// Facelet 3D coords (x right, y up, z front), facelet index order = Kociemba
// order (faces U,R,F,D,L,B, 9 facelets each, row-major as seen from outside).
const POS: ReadonlyArray<readonly [number, number, number]> = [
  [-1, 1, -1], [0, 1, -1], [1, 1, -1], [-1, 1, 0], [0, 1, 0], [1, 1, 0], [-1, 1, 1], [0, 1, 1], [1, 1, 1], // U
  [1, 1, 1], [1, 1, 0], [1, 1, -1], [1, 0, 1], [1, 0, 0], [1, 0, -1], [1, -1, 1], [1, -1, 0], [1, -1, -1], // R
  [-1, 1, 1], [0, 1, 1], [1, 1, 1], [-1, 0, 1], [0, 0, 1], [1, 0, 1], [-1, -1, 1], [0, -1, 1], [1, -1, 1], // F
  [-1, -1, 1], [0, -1, 1], [1, -1, 1], [-1, -1, 0], [0, -1, 0], [1, -1, 0], [-1, -1, -1], [0, -1, -1], [1, -1, -1], // D
  [-1, 1, -1], [-1, 1, 0], [-1, 1, 1], [-1, 0, -1], [-1, 0, 0], [-1, 0, 1], [-1, -1, -1], [-1, -1, 0], [-1, -1, 1], // L
  [1, 1, -1], [0, 1, -1], [-1, 1, -1], [1, 0, -1], [0, 0, -1], [-1, 0, -1], [1, -1, -1], [0, -1, -1], [-1, -1, -1], // B
];
const POS_IDX = new Map<string, number>();
for (let i = 0; i < 54; i++) POS_IDX.set(POS[i].join(','), i);
// Face normals in FACES order U,R,F,D,L,B.
const NORM: ReadonlyArray<readonly [number, number, number]> = [
  [0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1],
];
// Each facelet is identified by its 3D position AND its face normal: several
// facelets share one position (a corner has three), so the position alone
// does not say which sticker moves where. The lookup below is keyed by the
// (position, normal) pair.
const POSNORM_IDX = new Map<string, number>();
for (let i = 0; i < 54; i++) {
  const n = NORM[(i / 9) | 0];
  POSNORM_IDX.set(`${POS[i].join(',')}|${n.join(',')}`, i);
}
// Rotation matrices (x,y,z) -> (x',y',z'), right-hand rule, +90 degrees.
// MX: about +x: U->F, F->D, D->B, B->U (old F/B axis becomes U/D).
// MZ: about +z: R->U, U->L, L->D, D->R (old R/L axis becomes U/D).
type Mat = (x: number, y: number, z: number) => [number, number, number];
const ROT_MAT: Mat[] = [
  (x, y, z) => [x, y, z],
  (x, y, z) => [x, -z, y],
  (x, y, z) => [-y, x, z],
];
// For each rotation: rotPerm[j] = i means the relabeled cube's facelet j
// comes from the original cube's facelet i (positions permuted by the
// rotation matrix); sigma[f] = the new label of face f (the same rotation
// read as a face map); sigmaInv is its inverse. Relabeling permutes BOTH
// positions and colors, so the centers still match the standard scheme and
// fromFacelets accepts the result. A solution of the relabeled cube maps
// back through sigmaInv on faces (same power, sequence order unchanged).
export const N_ROT = 3;
const ROT_PERM: number[][] = [];
const ROT_SIGMA: number[][] = [];
const ROT_SIGMA_INV: number[][] = [];
for (let r = 0; r < N_ROT; r++) {
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    const [x, y, z] = POS[i];
    const [qx, qy, qz] = ROT_MAT[r](x, y, z);
    const n = NORM[(i / 9) | 0];
    const [nx, ny, nz] = ROT_MAT[r](n[0], n[1], n[2]);
    perm[POSNORM_IDX.get(`${qx},${qy},${qz}|${nx},${ny},${nz}`)!] = i;
  }
  ROT_PERM.push(perm);
  const sig = new Array(6);
  for (let f = 0; f < 6; f++) {
    const [x, y, z] = NORM[f];
    const [qx, qy, qz] = ROT_MAT[r](x, y, z);
    sig[f] = NORM.findIndex((n) => n[0] === qx && n[1] === qy && n[2] === qz);
  }
  ROT_SIGMA.push(sig);
  const inv = new Array(6);
  for (let f = 0; f < 6; f++) inv[sig[f]] = f;
  ROT_SIGMA_INV.push(inv);
}
export function rotateCubie(c: Cubie, rot: number): Cubie {
  const s = toFacelets(c);
  const p = ROT_PERM[rot];
  const sig = ROT_SIGMA[rot];
  let out = '';
  for (let j = 0; j < 54; j++) out += FACES[sig[FACES.indexOf(s[p[j]])]];
  const r = fromFacelets(out);
  if (r === null) throw new Error('rotation produced an invalid cube');
  return r;
}
export function mapMoves(moves: number[], rot: number): number[] {
  if (rot === 0) return moves;
  const mf = ROT_SIGMA_INV[rot];
  return moves.map((m) => mf[(m / 3) | 0] * 3 + (m % 3));
}

export const coordsOfPub = coordsOf;
function coordsOf(t: Tables, c: Cubie): { tw: number; fl: number; fr: number; ud: number; uu: number; ub: number; par: number } {
  return {
    tw: twistGet(c), fl: flipGet(c), fr: permGet(c.ep, 8, 11, 12, true),
    ud: permGet(c.cp, 0, 5, 8), uu: permGet(c.ep, 0, 2, 12), ub: permGet(c.ep, 3, 5, 12),
    par: cornerParity(c),
  };
}

// Solve one cube. Several deterministic variants share the node budget:
// orientation (3 axes) x original/inverse cube x a few face-try orders.
// Each variant only looks for something strictly shorter than the best so
// far. The first variant (identity, original, natural order) doubles as the
// fallback: it finds a 21-22 move solution fast, so an answer always exists.
export function solveCube(cube: Cubie, nodeBudget: number, verbose?: (msg: string) => void): { moves: number[]; nodes: number } {
  const t = initTables();
  if (isSolved(cube)) return { moves: [], nodes: 0 };
  const log = verbose ?? ((_m: string) => {});
  let totalNodes = 0;
  let best: number[] | null = null;
  // Tuned constants (fixed: no environment input, so runs are deterministic):
  // phase-1 children are visited in ascending (phase-2 guess, phase-1 bound)
  // order up to each variant's depth; deeper levels use the fixed face order.
  const orders: readonly number[][] = [[0, 1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 0]];
  // Per-orientation starts: original and inverse of each rotated cube.
  const starts: { tw: number; fl: number; fr: number; ud: number; uu: number; ub: number; par: number }[][] = [];
  for (let o = 0; o < N_ROT; o++) {
    const rc = o === 0 ? cube : rotateCubie(cube, o);
    starts.push([coordsOf(t, rc), coordsOf(t, invertCubie(rc))]);
  }
  // variant order: identity first (fallback), then the other axes, then the
  // inverse splits, then the second face order. Shares sum to 1. The two
  // biggest original-orientation variants run the deeper (depth-6) ordering;
  // the rest use depth 5. The second-face-order variants found nothing on
  // any practice cube, so they get a token share and the freed budget goes
  // to the identity and Mx variants that actually improve solutions.
  const variants: { o: number; s: number; f: number; share: number; depth: number }[] = [
    { o: 0, s: 0, f: 0, share: 0.30, depth: 6 },
    { o: 1, s: 0, f: 0, share: 0.20, depth: 6 },
    { o: 2, s: 0, f: 0, share: 0.13, depth: 5 },
    { o: 0, s: 1, f: 0, share: 0.14, depth: 5 },
    { o: 1, s: 1, f: 0, share: 0.10, depth: 5 },
    { o: 2, s: 1, f: 0, share: 0.08, depth: 5 },
    { o: 0, s: 0, f: 1, share: 0.025, depth: 5 },
    { o: 0, s: 1, f: 1, share: 0.025, depth: 5 },
  ];
  for (let vi = 0; vi < variants.length; vi++) {
    if (best !== null && best.length <= 14) break; // 14 or less is maximal (par >= 14)
    const v = variants[vi];
    const cap = Math.max(20000, Math.floor(nodeBudget * v.share));
    const maxLen = best === null ? 22 : best.length - 1;
    const r = searchBest(t, starts[v.o][v.s], maxLen, cap, orders[v.f], v.depth, -1);
    totalNodes += r.nodes;
    log(`v${vi} o${v.o} ${v.s === 1 ? 'inv' : 'org'} f${v.f} maxLen=${maxLen} nodes=${r.nodes} n1=${r.nodes1} n2=${r.nodes2} hit=${r.budgetHit} found=${r.moves ? r.moves.length : '-'}`);
    if (r.moves) {
      let m = v.s === 1 ? invertMoves(r.moves) : r.moves;
      m = mapMoves(m, v.o);
      if (best === null || m.length < best.length) best = m;
    }
  }
  if (best !== null) return { moves: best, nodes: totalNodes };
  // Last resort: one more generous run on the original cube.
  const fb = searchBest(t, starts[0][0], 22, Math.max(100000, nodeBudget));
  totalNodes += fb.nodes;
  log(`last-resort nodes=${fb.nodes} hit=${fb.budgetHit} found=${fb.moves ? fb.moves.length : '-'}`);
  if (fb.moves) return { moves: fb.moves, nodes: totalNodes };
  throw new Error('no solution found within budget');
}
