import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const EMPTY = 1;
const FILLED = 2;

let dpF = new Uint8Array(8192);
let dpB = new Uint8Array(128);
let lineBuf = new Uint8Array(128);
let prefEmpty = new Int32Array(128);
let fillDiff = new Int32Array(128);
let canEmpty = new Uint8Array(128);

interface LineMeta {
  clue: number[];
  k: number;
  minPos: Int32Array;
  slack: number;
  base: number;
}

interface Puzzle {
  id: string;
  W: number;
  H: number;
  rows: number[][];
  cols: number[][];
}

function parsePuzzle(id: string, text: string): Puzzle {
  const lines = text.trim().split('\n');
  const dims = lines[0]!.trim().split(/\s+/).map(Number);
  const W = dims[0]!;
  const H = dims[1]!;
  const parseClue = (s: string): number[] => {
    const t = s.trim();
    return t === '' || t === '0' ? [] : t.split(/\s+/).map(Number);
  };
  const rows: number[][] = [];
  for (let r = 0; r < H; r++) rows.push(parseClue(lines[1 + r]!));
  const cols: number[][] = [];
  for (let c = 0; c < W; c++) cols.push(parseClue(lines[1 + H + c]!));
  return { id, W, H, rows, cols };
}

function solveLineDPBounded(
  cells: Uint8Array,
  L: number,
  clue: number[],
  minPos: Int32Array,
  slack: number,
  minD: Int32Array,
  maxD: Int32Array,
  outChanges: number[],
): number {
  const k = clue.length;
  outChanges.length = 0;
  if (k === 0) {
    for (let i = 0; i < L; i++) {
      if (cells[i] === FILLED) return -1;
      if (cells[i] === UNKNOWN) {
        cells[i] = EMPTY;
        outChanges.push(i);
      }
    }
    return outChanges.length;
  }
  if (slack < 0) return -1;
  const S = slack + 1;
  const fSize = (k + 1) * S;
  if (dpF.length < fSize) dpF = new Uint8Array(fSize * 2);
  if (dpB.length < S) dpB = new Uint8Array(S * 2);
  if (lineBuf.length < L + 2) {
    const sz = Math.max(L + 2, lineBuf.length * 2);
    lineBuf = new Uint8Array(sz);
    prefEmpty = new Int32Array(sz);
    fillDiff = new Int32Array(sz);
    canEmpty = new Uint8Array(sz);
  }
  let pe = 0;
  prefEmpty[0] = 0;
  for (let i = 0; i < L; i++) {
    const c = cells[i]!;
    lineBuf[i] = c;
    if (c === EMPTY) pe++;
    prefEmpty[i + 1] = pe;
  }
  lineBuf[L] = EMPTY;
  dpF[0] = 1;
  for (let d = 1; d <= slack; d++) {
    dpF[d] = dpF[d - 1] && lineBuf[d - 1] !== FILLED ? 1 : 0;
  }
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1]!;
    const prevBase = (j - 1) * S;
    const curBase = j * S;
    const s0 = minPos[j - 1]!;
    const sep0 = s0 + len;
    const lo = minD[j - 1]!;
    const hi = maxD[j - 1]!;
    for (let d = 0; d <= slack; d++) {
      const sep = sep0 + d;
      if (lineBuf[sep] === FILLED) {
        dpF[curBase + d] = 0;
      } else {
        let ok = d > 0 ? dpF[curBase + d - 1]! : 0;
        if (!ok && d >= lo && d <= hi && dpF[prevBase + d] && prefEmpty[sep] === prefEmpty[s0 + d]) {
          ok = 1;
        }
        dpF[curBase + d] = ok;
      }
    }
  }
  if (!dpF[k * S + slack]) return -1;
  for (let i = 0; i <= L; i++) {
    fillDiff[i] = 0;
    canEmpty[i] = 0;
  }
  dpB[slack] = 1;
  const kBase = k * S;
  const mpK = minPos[k]!;
  for (let d = slack - 1; d >= 0; d--) {
    const x = mpK + d;
    if (dpB[d + 1] && lineBuf[x] !== FILLED) {
      dpB[d] = 1;
      if (dpF[kBase + d]) canEmpty[x] = 1;
    } else {
      dpB[d] = 0;
    }
  }
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j]!;
    const curBase = j * S;
    const s0 = minPos[j]!;
    const sep0 = s0 + len;
    const lo = minD[j]!;
    const hi = maxD[j]!;
    let newLo = slack + 1;
    let newHi = -1;
    for (let d = slack; d >= 0; d--) {
      let reach = 0;
      const s = s0 + d;
      const sep = sep0 + d;
      const fHere = dpF[curBase + d]!;
      if (d >= lo && d <= hi && dpB[d] && lineBuf[sep] !== FILLED && prefEmpty[sep] === prefEmpty[s]) {
        reach = 1;
        if (fHere) {
          fillDiff[s]!++;
          fillDiff[sep]!--;
          canEmpty[sep] = 1;
          if (d < newLo) newLo = d;
          if (d > newHi) newHi = d;
        }
      }
      if (d < slack && dpB[d + 1] && lineBuf[s] !== FILLED) {
        reach = 1;
        if (fHere) canEmpty[s] = 1;
      }
      dpB[d] = reach;
    }
    if (newLo > newHi) return -1;
    if (newLo > minD[j]!) minD[j] = newLo;
    if (newHi < maxD[j]!) maxD[j] = newHi;
  }
  let acc = 0;
  for (let i = 0; i < L; i++) {
    acc += fillDiff[i]!;
    if (lineBuf[i] === UNKNOWN) {
      const cf = acc > 0;
      const ce = canEmpty[i] !== 0;
      if (cf && !ce) {
        cells[i] = FILLED;
        outChanges.push(i);
      } else if (!cf && ce) {
        cells[i] = EMPTY;
        outChanges.push(i);
      } else if (!cf && !ce) {
        return -1;
      }
    }
  }
  return outChanges.length;
}

function luby(i: number): number {
  let size = 1;
  let seq = 0;
  while (size < i + 1) {
    seq++;
    size = 2 * size + 1;
  }
  while (size - 1 !== i) {
    size = (size - 1) >>> 1;
    seq--;
    i = i % size;
  }
  return 1 << seq;
}

function solvePuzzle(
  pz: Puzzle,
  maxConflicts: number,
  maxProps: number,
): { grid: Uint8Array; conflicts: number; props: number } {
  const { W, H, rows, cols } = pz;
  const N = W * H;
  const rowMin = rows.map((c) => {
    const a = new Int32Array(c.length + 1);
    for (let j = 0; j < c.length; j++) a[j + 1] = a[j]! + c[j]! + 1;
    return a;
  });
  const rowSlack = rows.map((c, r) => W + 1 - rowMin[r]![c.length]!);
  const colMin = cols.map((c) => {
    const a = new Int32Array(c.length + 1);
    for (let j = 0; j < c.length; j++) a[j + 1] = a[j]! + c[j]! + 1;
    return a;
  });
  const colSlack = cols.map((c, col) => H + 1 - colMin[col]![c.length]!);

  const rowMinD = rows.map((c) => new Int32Array(c.length));
  const rowMaxD = rows.map((c, r) => new Int32Array(c.length).fill(rowSlack[r]!));
  const colMinD = cols.map((c) => new Int32Array(c.length));
  const colMaxD = cols.map((c, col) => new Int32Array(c.length).fill(colSlack[col]!));
  const grid = new Uint8Array(N);
  const rowInQ = new Uint8Array(H);
  const colInQ = new Uint8Array(W);
  const qCap = W + H + 2;
  const q = new Int32Array(qCap);
  const tmpLine = new Uint8Array(Math.max(W, H));
  const changes: number[] = [];

  const runDP = (): boolean => {
    rowInQ.fill(0);
    colInQ.fill(0);
    let qh = 0;
    let qt = 0;
    for (let r = 0; r < H; r++) {
      rowInQ[r] = 1;
      q[qt++] = r;
    }
    for (let c = 0; c < W; c++) {
      colInQ[c] = 1;
      q[qt++] = H + c;
    }
    while (qh !== qt) {
      const item = q[qh++]!;
      if (qh === qCap) qh = 0;
      if (item < H) {
        rowInQ[item] = 0;
        const base = item * W;
        for (let x = 0; x < W; x++) tmpLine[x] = grid[base + x]!;
        const n = solveLineDPBounded(tmpLine, W, rows[item]!, rowMin[item]!, rowSlack[item]!, rowMinD[item]!, rowMaxD[item]!, changes);
        if (n < 0) return false;
        for (let i = 0; i < n; i++) {
          const x = changes[i]!;
          grid[base + x] = tmpLine[x]!;
          if (!colInQ[x]) {
            colInQ[x] = 1;
            q[qt++] = H + x;
            if (qt === qCap) qt = 0;
          }
        }
      } else {
        const cc = item - H;
        colInQ[cc] = 0;
        for (let y = 0; y < H; y++) tmpLine[y] = grid[y * W + cc]!;
        const n = solveLineDPBounded(tmpLine, H, cols[cc]!, colMin[cc]!, colSlack[cc]!, colMinD[cc]!, colMaxD[cc]!, changes);
        if (n < 0) return false;
        for (let i = 0; i < n; i++) {
          const y = changes[i]!;
          grid[y * W + cc] = tmpLine[y]!;
          if (!rowInQ[y]) {
            rowInQ[y] = 1;
            q[qt++] = y;
            if (qt === qCap) qt = 0;
          }
        }
      }
    }
    return true;
  };

  if (!runDP()) return { grid, conflicts: 0, props: 0 };
  let unkInit = 0;
  for (let i = 0; i < N; i++) if (grid[i] === UNKNOWN) unkInit++;
  if (unkInit === 0) return { grid, conflicts: 0, props: 0 };

  let nextVar = N;
  const rowMeta: LineMeta[] = [];
  const colMeta: LineMeta[] = [];
  for (let r = 0; r < H; r++) {
    const clue = rows[r]!;
    const k = clue.length;
    const slack = rowSlack[r]!;
    const base = nextVar;
    if (k > 0 && slack > 0) nextVar += k * slack;
    rowMeta.push({ clue, k, minPos: rowMin[r]!, slack, base });
  }
  for (let c = 0; c < W; c++) {
    const clue = cols[c]!;
    const k = clue.length;
    const slack = colSlack[c]!;
    const base = nextVar;
    if (k > 0 && slack > 0) nextVar += k * slack;
    colMeta.push({ clue, k, minPos: colMin[c]!, slack, base });
  }

  const nVars = nextVar;
  const nLits = nVars * 2;
  const varLine = new Int32Array(nVars).fill(-1);
  for (let r = 0; r < H; r++) {
    const m = rowMeta[r]!;
    for (let i = 0; i < m.k * m.slack; i++) varLine[m.base + i] = r;
  }
  for (let c = 0; c < W; c++) {
    const m = colMeta[c]!;
    for (let i = 0; i < m.k * m.slack; i++) varLine[m.base + i] = -(c + 2);
  }

  const lval = new Int8Array(nLits);
  const level = new Int32Array(nVars);
  const reason = new Int32Array(nVars).fill(-1);
  const phase = new Int8Array(nVars).fill(1);
  const targetPhase = new Int8Array(nVars).fill(1);
  const trail = new Int32Array(nVars);
  const trailLim = new Int32Array(nVars + 1);
  let trailTop = 0;
  let qhead = 0;
  let dlevel = 0;
  let pool = new Int32Array(1 << 19);
  let poolTop = 0;
  let learnts: number[] = [];
  let origClauses: number[] = [];
  const watches: number[][] = Array.from({ length: nLits }, () => []);
  const binWatches: number[][] = Array.from({ length: nLits }, () => []);

  const vPrev = new Int32Array(nVars).fill(-1);
  const vNext = new Int32Array(nVars).fill(-1);
  const vStamp = new Int32Array(nVars);
  let vHead = -1;
  let vSearch = -1;
  let vTick = 0;

  const seen = new Uint8Array(nVars);
  const lbdMark = new Int32Array(nVars + 1);
  let lbdTick = 0;
  const binMinMark = new Int32Array(nLits);
  let binMinTick = 0;
  const learnt = new Int32Array(nVars + 1);
  const minStack = new Int32Array(nVars + 1);
  const minTmp = new Int32Array(nVars + 1);
  const removedBuf = new Int32Array(nVars + 1);
  const conflVars = new Int32Array(nVars + 1);
  let binConfl0 = 0;
  let binConfl1 = 0;
  let conflicts = 0;
  let unsat = false;
  let props = 0;

  const ensurePool = (need: number): void => {
    if (poolTop + need > pool.length) {
      const next = new Int32Array(Math.max(pool.length * 2, poolTop + need));
      next.set(pool);
      pool = next;
    }
  };
  const assign = (l: number, r: number): void => {
    const v = l >>> 1;
    lval[l] = 1;
    lval[l ^ 1] = -1;
    phase[v] = l & 1 ? -1 : 1;
    level[v] = dlevel;
    reason[v] = r;
    trail[trailTop++] = l;
  };
  const addBinDedup = (a: number, b: number): void => {
    const bw = binWatches[a ^ 1]!;
    for (let i = 0; i < bw.length; i++) if (bw[i] === b) return;
    bw.push(b);
    binWatches[b ^ 1]!.push(a);
  };

  const propagate = (): number => {
    while (qhead < trailTop) {
      const p = trail[qhead++]!;
      props++;
      const bw = binWatches[p]!;
      for (let i = 0, blen = bw.length; i < blen; i++) {
        const q2 = bw[i]!;
        const qv = lval[q2]!;
        if (qv > 0) continue;
        if (qv < 0) {
          binConfl0 = p ^ 1;
          binConfl1 = q2;
          return -2;
        }
        const v = q2 >>> 1;
        lval[q2] = 1;
        lval[q2 ^ 1] = -1;
        phase[v] = q2 & 1 ? -1 : 1;
        level[v] = dlevel;
        reason[v] = -((p ^ 1) + 3);
        trail[trailTop++] = q2;
      }
      const ws = watches[p]!;
      let i = 0;
      let j = 0;
      const lenW = ws.length;
      const falseLit = p ^ 1;
      while (i < lenW) {
        const c = ws[i]!;
        const blk = ws[i + 1]!;
        i += 2;
        if (lval[blk]! > 0) {
          ws[j++] = c;
          ws[j++] = blk;
          continue;
        }
        const clen = pool[c]!;
        const base = c + 2;
        if (pool[base] === falseLit) {
          pool[base] = pool[base + 1]!;
          pool[base + 1] = falseLit;
        }
        const first = pool[base]!;
        const fv = lval[first]!;
        if (fv > 0) {
          ws[j++] = c;
          ws[j++] = first;
          continue;
        }
        let found = false;
        for (let k = 2; k < clen; k++) {
          const lk = pool[base + k]!;
          if (lval[lk]! >= 0) {
            pool[base + 1] = lk;
            pool[base + k] = falseLit;
            watches[lk ^ 1]!.push(c, first);
            found = true;
            break;
          }
        }
        if (found) continue;
        ws[j++] = c;
        ws[j++] = first;
        if (fv < 0) {
          while (i < lenW) ws[j++] = ws[i++]!;
          ws.length = j;
          return c;
        }
        const v = first >>> 1;
        lval[first] = 1;
        lval[first ^ 1] = -1;
        phase[v] = first & 1 ? -1 : 1;
        level[v] = dlevel;
        reason[v] = c;
        trail[trailTop++] = first;
      }
      ws.length = j;
    }
    return -1;
  };

  const clauseTmp: number[] = [];
  const addClause = (lits: number[]): boolean => {
    if (unsat) return false;
    clauseTmp.length = 0;
    for (let i = 0; i < lits.length; i++) {
      const l = lits[i]!;
      const lv = lval[l]!;
      if (lv > 0) return true;
      if (lv < 0) continue;
      let dup = false;
      for (let j = 0; j < clauseTmp.length; j++) {
        if (clauseTmp[j] === l) {
          dup = true;
          break;
        }
        if (clauseTmp[j] === (l ^ 1)) return true;
      }
      if (!dup) clauseTmp.push(l);
    }
    if (clauseTmp.length === 0) {
      unsat = true;
      return false;
    }
    if (clauseTmp.length === 1) {
      assign(clauseTmp[0]!, -1);
      if (propagate() !== -1) {
        unsat = true;
        return false;
      }
      return true;
    }
    if (clauseTmp.length === 2) {
      addBinDedup(clauseTmp[0]!, clauseTmp[1]!);
      return true;
    }
    const c = poolTop;
    ensurePool(clauseTmp.length + 2);
    pool[c] = clauseTmp.length;
    pool[c + 1] = 0;
    for (let i = 0; i < clauseTmp.length; i++) pool[c + 2 + i] = clauseTmp[i]!;
    poolTop += clauseTmp.length + 2;
    origClauses.push(c);
    watches[clauseTmp[0]! ^ 1]!.push(c, clauseTmp[1]!);
    watches[clauseTmp[1]! ^ 1]!.push(c, clauseTmp[0]!);
    return true;
  };

  for (let i = 0; i < N; i++) {
    if (grid[i] === FILLED) assign(i << 1, -1);
    else if (grid[i] === EMPTY) assign((i << 1) | 1, -1);
  }

  const add3Tmp: number[] = [];
  const encodeLine = (meta: LineMeta, L: number, cellVarFn: (x: number) => number): void => {
    const { clue, k, minPos, slack, base } = meta;
    if (k === 0) {
      for (let x = 0; x < L; x++) {
        add3Tmp.length = 0;
        add3Tmp.push((cellVarFn(x) << 1) | 1);
        addClause(add3Tmp);
      }
      return;
    }
    const geLit = (j: number, d: number): number =>
      j < 0 ? -1 : j >= k ? -2 : d <= 0 ? -2 : d > slack ? -1 : (base + j * slack + (d - 1)) << 1;
    const neg = (l: number): number => (l === -1 ? -2 : l === -2 ? -1 : l ^ 1);
    const add3 = (a: number, b: number, c: number): void => {
      if (a === -2 || b === -2 || c === -2) return;
      add3Tmp.length = 0;
      if (a !== -1) add3Tmp.push(a);
      if (b !== -1) add3Tmp.push(b);
      if (c !== -1) add3Tmp.push(c);
      addClause(add3Tmp);
    };
    for (let j = 0; j < k; j++) {
      for (let d = 1; d < slack; d++) {
        add3Tmp.length = 0;
        add3Tmp.push(neg(geLit(j, d + 1)), geLit(j, d));
        addClause(add3Tmp);
      }
    }
    for (let j = 0; j < k - 1; j++) {
      for (let d = 1; d <= slack; d++) {
        add3Tmp.length = 0;
        add3Tmp.push(neg(geLit(j, d)), geLit(j + 1, d));
        addClause(add3Tmp);
      }
    }
    for (let j = 0; j < k; j++) {
      const len = clue[j]!;
      const mp = minPos[j]!;
      for (let x = mp; x <= mp + slack + len - 1; x++) {
        add3(neg(geLit(j, x - mp - len + 1)), geLit(j, x - mp + 1), cellVarFn(x) << 1);
      }
    }
    for (let j = 0; j <= k; j++) {
      const mp = minPos[j]!;
      const xStart = Math.max(0, mp - 1);
      const xEnd = Math.min(L - 1, mp + slack - 1);
      for (let x = xStart; x <= xEnd; x++) {
        const dCut = x - mp + 1;
        add3((cellVarFn(x) << 1) | 1, geLit(j - 1, dCut + 1), neg(geLit(j, dCut)));
      }
    }
  };

  for (let r = 0; r < H; r++) encodeLine(rowMeta[r]!, W, (x) => r * W + x);
  for (let c = 0; c < W; c++) encodeLine(colMeta[c]!, H, (y) => y * W + c);

  const backtrack = (lvl: number): void => {
    if (dlevel <= lvl) return;
    const target = trailLim[lvl]!;
    let bestStamp = vSearch !== -1 ? vStamp[vSearch]! : -1;
    while (trailTop > target) {
      const l = trail[--trailTop]!;
      const v = l >>> 1;
      lval[l] = 0;
      lval[l ^ 1] = 0;
      reason[v] = -1;
      if (vStamp[v]! > bestStamp) {
        bestStamp = vStamp[v]!;
        vSearch = v;
      }
    }
    qhead = target;
    dlevel = lvl;
  };

  const vmtfBump = (v: number): void => {
    if (v === vHead) {
      vStamp[v] = ++vTick;
      return;
    }
    const p = vPrev[v]!;
    const n = vNext[v]!;
    if (p !== -1) vNext[p] = n;
    if (n !== -1) vPrev[n] = p;
    vPrev[v] = -1;
    vNext[v] = vHead;
    if (vHead !== -1) vPrev[vHead] = v;
    vHead = v;
    vStamp[v] = ++vTick;
    if (lval[v << 1] === 0) vSearch = v;
  };

  const syncBlock = (m: LineMeta, minD: Int32Array, maxD: Int32Array, j: number): void => {
    const jb = m.base + j * m.slack;
    while (minD[j]! < m.slack && lval[(jb + minD[j]!) << 1]! > 0) minD[j]!++;
    while (maxD[j]! > 0 && lval[(jb + maxD[j]! - 1) << 1]! < 0) maxD[j]!--;
  };
  const syncBounds = (): void => {
    for (let r = 0; r < H; r++) {
      const m = rowMeta[r]!;
      for (let j = 0; j < m.k; j++) syncBlock(m, rowMinD[r]!, rowMaxD[r]!, j);
    }
    for (let c = 0; c < W; c++) {
      const m = colMeta[c]!;
      for (let j = 0; j < m.k; j++) syncBlock(m, colMinD[c]!, colMaxD[c]!, j);
    }
  };

  const satMark = new Int8Array(nVars);
  const satTList = new Int32Array(nVars);

  const runProbe = (maxRounds: number, maxProbeProps: number): void => {
    backtrack(0);
    const propsLimit = Math.min(maxProps, props + maxProbeProps);
    const dirtyR = new Uint8Array(H).fill(1);
    const dirtyC = new Uint8Array(W).fill(1);
    const markSince = (from: number): void => {
      for (let i = from; i < trailTop; i++) {
        const v = trail[i]! >>> 1;
        if (v < N) {
          const r = (v / W) | 0;
          dirtyR[r] = 1;
          dirtyC[v - r * W] = 1;
        } else {
          const ln = varLine[v]!;
          if (ln >= 0) dirtyR[ln] = 1;
          else dirtyC[-ln - 2] = 1;
        }
      }
    };
    for (let round = 0; round < maxRounds && !unsat && props < propsLimit; round++) {
      let roundNew = 0;
      const tBefore = trailTop;
      for (let i = 0; i < N; i++) {
        const v = lval[i << 1]!;
        if (v > 0) grid[i] = FILLED;
        else if (v < 0) grid[i] = EMPTY;
      }
      syncBounds();
      if (!runDP()) {
        unsat = true;
        return;
      }
      for (let i = 0; i < N; i++) {
        if (grid[i] === FILLED && lval[i << 1] === 0) {
          assign(i << 1, -1);
          roundNew++;
        } else if (grid[i] === EMPTY && lval[i << 1] === 0) {
          assign((i << 1) | 1, -1);
          roundNew++;
        }
      }
      for (let r = 0; r < H; r++) {
        const m = rowMeta[r]!;
        for (let j = 0; j < m.k; j++) {
          for (let d = 1; d <= rowMinD[r]![j]!; d++) {
            const l = (m.base + j * m.slack + d - 1) << 1;
            if (lval[l] === 0) {
              assign(l, -1);
              roundNew++;
            }
          }
          for (let d = rowMaxD[r]![j]! + 1; d <= m.slack; d++) {
            const l = ((m.base + j * m.slack + d - 1) << 1) | 1;
            if (lval[l] === 0) {
              assign(l, -1);
              roundNew++;
            }
          }
        }
      }
      for (let c = 0; c < W; c++) {
        const m = colMeta[c]!;
        for (let j = 0; j < m.k; j++) {
          for (let d = 1; d <= colMinD[c]![j]!; d++) {
            const l = (m.base + j * m.slack + d - 1) << 1;
            if (lval[l] === 0) {
              assign(l, -1);
              roundNew++;
            }
          }
          for (let d = colMaxD[c]![j]! + 1; d <= m.slack; d++) {
            const l = ((m.base + j * m.slack + d - 1) << 1) | 1;
            if (lval[l] === 0) {
              assign(l, -1);
              roundNew++;
            }
          }
        }
      }
      if (propagate() !== -1) {
        unsat = true;
        return;
      }
      markSince(tBefore);
      const snapR = new Uint8Array(dirtyR);
      const snapC = new Uint8Array(dirtyC);
      dirtyR.fill(0);
      dirtyC.fill(0);

      const probeLit = (lit: number): void => {
        if (lval[lit] !== 0 || props >= propsLimit) return;
        const m0 = trailTop;
        trailLim[0] = m0;
        dlevel = 1;
        assign(lit, -1);
        const cf = propagate();
        backtrack(0);
        if (cf !== -1) {
          assign(lit ^ 1, -1);
          roundNew++;
          if (propagate() !== -1) unsat = true;
          else markSince(m0);
        }
      };
      const probeBoth = (lit: number): void => {
        if (lval[lit] !== 0 || props >= propsLimit) return;
        const m0 = trailTop;
        trailLim[0] = m0;
        dlevel = 1;
        assign(lit, -1);
        if (propagate() !== -1) {
          backtrack(0);
          assign(lit ^ 1, -1);
          roundNew++;
          if (propagate() !== -1) unsat = true;
          else markSince(m0);
          return;
        }
        const nF = trailTop - m0;
        for (let k = 0; k < nF; k++) {
          const l = trail[m0 + k]!;
          const v = l >>> 1;
          satTList[k] = v;
          satMark[v] = l & 1 ? -1 : 1;
        }
        backtrack(0);
        trailLim[0] = m0;
        dlevel = 1;
        assign(lit ^ 1, -1);
        if (propagate() !== -1) {
          for (let k = 0; k < nF; k++) satMark[satTList[k]!] = 0;
          backtrack(0);
          assign(lit, -1);
          roundNew++;
          if (propagate() !== -1) unsat = true;
          else markSince(m0);
          return;
        }
        const com: number[] = [];
        for (let k = m0; k < trailTop; k++) {
          const l = trail[k]!;
          const v = l >>> 1;
          const s = l & 1 ? -1 : 1;
          if (satMark[v] === s) com.push(l);
        }
        for (let k = 0; k < nF; k++) satMark[satTList[k]!] = 0;
        backtrack(0);
        if (com.length > 0) {
          for (let k = 0; k < com.length; k++) {
            const cl = com[k]!;
            if (lval[cl] === 0) {
              assign(cl, -1);
              roundNew++;
            }
          }
          if (propagate() !== -1) unsat = true;
          else markSince(m0);
        }
      };

      for (let r = 0; r < H && !unsat && props < propsLimit; r++) {
        if (!snapR[r] && !dirtyR[r]) continue;
        const m = rowMeta[r]!;
        for (let j = 0; j < m.k && !unsat && props < propsLimit; j++) {
          syncBlock(m, rowMinD[r]!, rowMaxD[r]!, j);
          const lo = rowMinD[r]![j]!;
          const hi = rowMaxD[r]![j]!;
          if (lo < hi) {
            probeLit(((m.base + j * m.slack + lo) << 1) | 1);
            if (!unsat) probeLit((m.base + j * m.slack + hi - 1) << 1);
            if (!unsat && hi - lo >= 2) probeBoth((m.base + j * m.slack + ((lo + hi + 1) >>> 1) - 1) << 1);
          }
        }
      }
      for (let c = 0; c < W && !unsat && props < propsLimit; c++) {
        if (!snapC[c] && !dirtyC[c]) continue;
        const m = colMeta[c]!;
        for (let j = 0; j < m.k && !unsat && props < propsLimit; j++) {
          syncBlock(m, colMinD[c]!, colMaxD[c]!, j);
          const lo = colMinD[c]![j]!;
          const hi = colMaxD[c]![j]!;
          if (lo < hi) {
            probeLit(((m.base + j * m.slack + lo) << 1) | 1);
            if (!unsat) probeLit((m.base + j * m.slack + hi - 1) << 1);
            if (!unsat && hi - lo >= 2) probeBoth((m.base + j * m.slack + ((lo + hi + 1) >>> 1) - 1) << 1);
          }
        }
      }
      for (let y = 0; y < H && !unsat && props < propsLimit; y++) {
        const rBase = y * W;
        for (let x = 0; x < W && !unsat && props < propsLimit; x++) {
          const idx = rBase + x;
          if (lval[idx << 1] !== 0) continue;
          if (!snapR[y] && !snapC[x] && !dirtyR[y] && !dirtyC[x]) continue;
          const onFront =
            y === 0 ||
            y === H - 1 ||
            x === 0 ||
            x === W - 1 ||
            lval[(idx - W) << 1] !== 0 ||
            lval[(idx + W) << 1] !== 0 ||
            lval[(idx - 1) << 1] !== 0 ||
            lval[(idx + 1) << 1] !== 0;
          if (onFront) probeBoth(idx << 1);
        }
      }
      if (roundNew === 0) break;
    }
  };

  const simplifyLevel0 = (): void => {
    for (let l = 0; l < nLits; l++) watches[l]!.length = 0;
    for (let l = 0; l < nLits; l++) {
      const bw = binWatches[l]!;
      if (lval[l] !== 0) {
        bw.length = 0;
        continue;
      }
      let j = 0;
      for (let i = 0; i < bw.length; i++) if (lval[bw[i]!] === 0) bw[j++] = bw[i]!;
      bw.length = j;
    }
    const newPool = new Int32Array(Math.max(1 << 18, poolTop));
    let newTop = 0;
    const clean = (list: number[]): number[] => {
      const keep: number[] = [];
      for (let idx = 0; idx < list.length; idx++) {
        const c = list[idx]!;
        if (pool[c + 1] === -1) continue;
        const clen = pool[c]!;
        const base = c + 2;
        let sat = false;
        let nl = 0;
        for (let k = 0; k < clen; k++) {
          const lit = pool[base + k]!;
          const v = lval[lit]!;
          if (v > 0) {
            sat = true;
            break;
          }
          if (v === 0) pool[base + nl++] = lit;
        }
        if (sat) {
          pool[c + 1] = -1;
          continue;
        }
        if (nl === 0) {
          unsat = true;
          return keep;
        }
        if (nl === 1) {
          pool[c + 1] = -1;
          const u = pool[base]!;
          if (lval[u]! < 0) {
            unsat = true;
            return keep;
          }
          if (lval[u] === 0) assign(u, -1);
          continue;
        }
        if (nl === 2) {
          pool[c + 1] = -1;
          addBinDedup(pool[base]!, pool[base + 1]!);
          continue;
        }
        const nc = newTop;
        newPool[nc] = nl;
        newPool[nc + 1] = pool[c + 1]!;
        for (let k = 0; k < nl; k++) newPool[nc + 2 + k] = pool[base + k]!;
        newTop += nl + 2;
        watches[newPool[nc + 2]! ^ 1]!.push(nc, newPool[nc + 3]!);
        watches[newPool[nc + 3]! ^ 1]!.push(nc, newPool[nc + 2]!);
        keep.push(nc);
      }
      return keep;
    };
    origClauses = clean(origClauses);
    learnts = clean(learnts);
    pool = newPool;
    poolTop = newTop;
    if (!unsat && propagate() !== -1) unsat = true;
  };

  runProbe(5, 8_000_000);
  simplifyLevel0();

  const extractGrid = (): Uint8Array => {
    const out = new Uint8Array(N);
    for (let i = 0; i < N; i++) out[i] = lval[i << 1]! > 0 ? FILLED : EMPTY;
    return out;
  };

  let initUnk = 0;
  for (let i = 0; i < N; i++) if (lval[i << 1] === 0) initUnk++;
  if (initUnk === 0 || unsat || maxConflicts <= 0 || props >= maxProps) {
    return { grid: extractGrid(), conflicts: 0, props };
  }

  // Tight-region initial VMTF priority ordering
  const varPri = new Float64Array(nVars);
  for (let r = 0; r < H; r++) {
    const m = rowMeta[r]!;
    let unkR = 0;
    for (let x = 0; x < W; x++) if (lval[(r * W + x) << 1] === 0) unkR++;
    let avgSpan = 0;
    for (let j = 0; j < m.k; j++) avgSpan += Math.max(0, rowMaxD[r]![j]! - rowMinD[r]![j]!);
    avgSpan = m.k > 0 ? avgSpan / m.k : 99;
    const lineScore = 100 / (avgSpan + 1) + (W - unkR) * 0.5;
    for (let x = 0; x < W; x++) varPri[r * W + x]! += lineScore;
    for (let j = 0; j < m.k; j++) {
      const sp = Math.max(0, rowMaxD[r]![j]! - rowMinD[r]![j]!);
      const bs = 100 / (sp + 1) + lineScore * 0.2;
      for (let d = 1; d <= m.slack; d++) varPri[m.base + j * m.slack + d - 1] = bs;
    }
  }
  for (let c = 0; c < W; c++) {
    const m = colMeta[c]!;
    let unkC = 0;
    for (let y = 0; y < H; y++) if (lval[(y * W + c) << 1] === 0) unkC++;
    let avgSpan = 0;
    for (let j = 0; j < m.k; j++) avgSpan += Math.max(0, colMaxD[c]![j]! - colMinD[c]![j]!);
    avgSpan = m.k > 0 ? avgSpan / m.k : 99;
    const lineScore = 100 / (avgSpan + 1) + (H - unkC) * 0.5;
    for (let y = 0; y < H; y++) varPri[y * W + c]! += lineScore;
    for (let j = 0; j < m.k; j++) {
      const sp = Math.max(0, colMaxD[c]![j]! - colMinD[c]![j]!);
      const bs = 100 / (sp + 1) + lineScore * 0.2;
      for (let d = 1; d <= m.slack; d++) varPri[m.base + j * m.slack + d - 1] = bs;
    }
  }
  for (let y = 0; y < H; y++) {
    const rb = y * W;
    for (let x = 0; x < W; x++) {
      const idx = rb + x;
      if (lval[idx << 1] !== 0) continue;
      let kn = 0;
      if (y === 0 || lval[(idx - W) << 1] !== 0) kn++;
      if (y === H - 1 || lval[(idx + W) << 1] !== 0) kn++;
      if (x === 0 || lval[(idx - 1) << 1] !== 0) kn++;
      if (x === W - 1 || lval[(idx + 1) << 1] !== 0) kn++;
      varPri[idx]! += kn * 40;
    }
  }
  const initOrder = Array.from({ length: nVars }, (_, i) => i);
  initOrder.sort((a, b) => varPri[b]! - varPri[a]! || a - b);
  for (let i = nVars - 1; i >= 0; i--) {
    const v = initOrder[i]!;
    vPrev[v] = -1;
    vNext[v] = vHead;
    if (vHead !== -1) vPrev[vHead] = v;
    vHead = v;
    vStamp[v] = ++vTick;
  }
  vSearch = vHead;

  const recenterPhases = (): void => {
    syncBounds();
    for (let r = 0; r < H; r++) {
      const m = rowMeta[r]!;
      for (let j = 0; j < m.k; j++) {
        const mid = (rowMinD[r]![j]! + rowMaxD[r]![j]!) * 0.5;
        for (let d = 1; d <= m.slack; d++) phase[m.base + j * m.slack + d - 1] = d <= mid ? 1 : -1;
      }
    }
    for (let c = 0; c < W; c++) {
      const m = colMeta[c]!;
      for (let j = 0; j < m.k; j++) {
        const mid = (colMinD[c]![j]! + colMaxD[c]![j]!) * 0.5;
        for (let d = 1; d <= m.slack; d++) phase[m.base + j * m.slack + d - 1] = d <= mid ? 1 : -1;
      }
    }
  };
  recenterPhases();
  targetPhase.set(phase);

  // Stall-triggered spatial region hopping across 4x4 grid patches
  const patchVisited = new Int32Array(16);
  const hopToFreshRegion = (): void => {
    backtrack(0);
    const GY = 4;
    const GX = 4;
    let bestPy = -1;
    let bestPx = -1;
    let bestScore = -1e9;
    for (let py = 0; py < GY; py++) {
      const y0 = Math.floor((py * H) / GY);
      const y1 = Math.floor(((py + 1) * H) / GY);
      for (let px = 0; px < GX; px++) {
        const x0 = Math.floor((px * W) / GX);
        const x1 = Math.floor(((px + 1) * W) / GX);
        let unk = 0;
        let front = 0;
        let spanSum = 0;
        let spanCnt = 0;
        for (let y = y0; y < y1; y++) {
          const rb = y * W;
          for (let x = x0; x < x1; x++) {
            const idx = rb + x;
            if (lval[idx << 1] !== 0) continue;
            unk++;
            if (
              y === 0 ||
              y === H - 1 ||
              x === 0 ||
              x === W - 1 ||
              lval[(idx - W) << 1] !== 0 ||
              lval[(idx + W) << 1] !== 0 ||
              lval[(idx - 1) << 1] !== 0 ||
              lval[(idx + 1) << 1] !== 0
            ) {
              front++;
            }
          }
          const m = rowMeta[y]!;
          for (let j = 0; j < m.k; j++) {
            spanSum += Math.max(0, rowMaxD[y]![j]! - rowMinD[y]![j]!);
            spanCnt++;
          }
        }
        for (let x = x0; x < x1; x++) {
          const m = colMeta[x]!;
          for (let j = 0; j < m.k; j++) {
            spanSum += Math.max(0, colMaxD[x]![j]! - colMinD[x]![j]!);
            spanCnt++;
          }
        }
        if (unk === 0) continue;
        const avgSpan = spanCnt > 0 ? spanSum / spanCnt : 20;
        const sc = (100 / (avgSpan + 1) + front * 0.4) / (1 + patchVisited[py * GX + px]! * 3);
        if (sc > bestScore) {
          bestScore = sc;
          bestPy = py;
          bestPx = px;
        }
      }
    }
    if (bestPy < 0) return;
    patchVisited[bestPy * GX + bestPx]!++;
    const y0 = Math.floor((bestPy * H) / GY);
    const y1 = Math.floor(((bestPy + 1) * H) / GY);
    const x0 = Math.floor((bestPx * W) / GX);
    const x1 = Math.floor(((bestPx + 1) * W) / GX);
    for (let y = y0; y < y1; y++) {
      const m = rowMeta[y]!;
      for (let j = 0; j < m.k; j++) {
        const lo = rowMinD[y]![j]!;
        const hi = rowMaxD[y]![j]!;
        if (lo < hi) {
          const v = m.base + j * m.slack + ((lo + hi + 1) >>> 1) - 1;
          if (lval[v << 1] === 0) vmtfBump(v);
        }
      }
    }
    for (let x = x0; x < x1; x++) {
      const m = colMeta[x]!;
      for (let j = 0; j < m.k; j++) {
        const lo = colMinD[x]![j]!;
        const hi = colMaxD[x]![j]!;
        if (lo < hi) {
          const v = m.base + j * m.slack + ((lo + hi + 1) >>> 1) - 1;
          if (lval[v << 1] === 0) vmtfBump(v);
        }
      }
    }
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const idx = y * W + x;
        if (lval[idx << 1] === 0) vmtfBump(idx);
      }
    }
  };
  hopToFreshRegion();

  const computeLBD = (c: number): number => {
    const clen = pool[c]!;
    const base = c + 2;
    lbdTick++;
    const tick = lbdTick;
    let lbd = 0;
    for (let i = 0; i < clen; i++) {
      const lv = level[pool[base + i]! >>> 1]!;
      if (lbdMark[lv] !== tick) {
        lbdMark[lv] = tick;
        lbd++;
      }
    }
    return lbd;
  };

  const litRedundant = (lit: number, absMask: number): boolean => {
    let top = 0;
    let tmpTop = 0;
    minStack[top++] = lit >>> 1;
    while (top > 0) {
      const v = minStack[--top]!;
      const r = reason[v]!;
      if (r === -1) {
        for (let i = 0; i < tmpTop; i++) seen[minTmp[i]!] = 0;
        return false;
      }
      if (r < -2) {
        const qv = (-r - 3) >>> 1;
        if (!seen[qv] && level[qv]! > 0) {
          if (reason[qv] === -1 || (absMask & (1 << (level[qv]! & 31))) === 0) {
            for (let i = 0; i < tmpTop; i++) seen[minTmp[i]!] = 0;
            return false;
          }
          seen[qv] = 1;
          minTmp[tmpTop++] = qv;
          minStack[top++] = qv;
        }
      } else {
        const clen = pool[r]!;
        const base = r + 2;
        for (let i = 1; i < clen; i++) {
          const qv = pool[base + i]! >>> 1;
          if (!seen[qv] && level[qv]! > 0) {
            if (reason[qv] === -1 || (absMask & (1 << (level[qv]! & 31))) === 0) {
              for (let i2 = 0; i2 < tmpTop; i2++) seen[minTmp[i2]!] = 0;
              return false;
            }
            seen[qv] = 1;
            minTmp[tmpTop++] = qv;
            minStack[top++] = qv;
          }
        }
      }
    }
    for (let i = 0; i < tmpTop; i++) seen[minTmp[i]!] = 0;
    return true;
  };

  const analyze = (confl: number): { learntLen: number; btLvl: number; lbd: number } => {
    let learntLen = 1;
    let pathC = 0;
    let p = -1;
    let idx = trailTop - 1;
    const curLvl = dlevel;
    let cvTop = 0;
    while (true) {
      if (confl === -2) {
        for (let k = 0; k < 2; k++) {
          const q2 = k === 0 ? binConfl0 : binConfl1;
          const v = q2 >>> 1;
          if (!seen[v] && level[v]! > 0) {
            seen[v] = 1;
            conflVars[cvTop++] = v;
            if (level[v]! >= curLvl) pathC++;
            else learnt[learntLen++] = q2;
          }
        }
      } else if (confl < -2) {
        const q2 = -confl - 3;
        const v = q2 >>> 1;
        if (!seen[v] && level[v]! > 0) {
          seen[v] = 1;
          conflVars[cvTop++] = v;
          if (level[v]! >= curLvl) pathC++;
          else learnt[learntLen++] = q2;
        }
      } else {
        const meta = pool[confl + 1]!;
        if (meta > 0) {
          const ol = meta & 0xffff;
          const nl = ol > 2 ? computeLBD(confl) : ol;
          pool[confl + 1] = (nl < ol ? nl : ol) | (2 << 16);
        }
        const clen = pool[confl]!;
        const base = confl + 2;
        const start = p === -1 ? 0 : 1;
        for (let i = start; i < clen; i++) {
          const q2 = pool[base + i]!;
          const v = q2 >>> 1;
          if (!seen[v] && level[v]! > 0) {
            seen[v] = 1;
            conflVars[cvTop++] = v;
            if (level[v]! >= curLvl) pathC++;
            else learnt[learntLen++] = q2;
          }
        }
      }
      while (!seen[trail[idx]! >>> 1]) idx--;
      p = trail[idx--]!;
      seen[p >>> 1] = 0;
      pathC--;
      if (pathC === 0) break;
      confl = reason[p >>> 1]!;
    }
    learnt[0] = p ^ 1;
    let absMask = 0;
    for (let i = 1; i < learntLen; i++) absMask |= 1 << (level[learnt[i]! >>> 1]! & 31);
    let newLen = 1;
    let remCount = 0;
    for (let i = 1; i < learntLen; i++) {
      const lit = learnt[i]!;
      if (!litRedundant(lit, absMask)) learnt[newLen++] = lit;
      else removedBuf[remCount++] = lit >>> 1;
    }
    for (let i = 1; i < newLen; i++) seen[learnt[i]! >>> 1] = 0;
    for (let i = 0; i < remCount; i++) seen[removedBuf[i]!] = 0;
    learntLen = newLen;
    if (learntLen > 2 && learntLen <= 40) {
      binMinTick++;
      const bw = binWatches[learnt[0]! ^ 1]!;
      for (let i = 0; i < bw.length; i++) binMinMark[bw[i]! ^ 1] = binMinTick;
      let k2 = 1;
      for (let i = 1; i < learntLen; i++) if (binMinMark[learnt[i]!] !== binMinTick) learnt[k2++] = learnt[i]!;
      learntLen = k2;
    }
    for (let i = 1; i < cvTop; i++) {
      const key = conflVars[i]!;
      const ks = vStamp[key]!;
      let j = i - 1;
      while (j >= 0 && vStamp[conflVars[j]!]! > ks) {
        conflVars[j + 1] = conflVars[j]!;
        j--;
      }
      conflVars[j + 1] = key;
    }
    for (let i = 0; i < cvTop; i++) vmtfBump(conflVars[i]!);
    lbdTick++;
    const tick = lbdTick;
    let lbd = 1;
    let btLvl = 0;
    let maxIdx = 1;
    for (let i = 1; i < learntLen; i++) {
      const lv = level[learnt[i]! >>> 1]!;
      if (lbdMark[lv] !== tick) {
        lbdMark[lv] = tick;
        lbd++;
      }
      if (lv > btLvl) {
        btLvl = lv;
        maxIdx = i;
      }
    }
    if (learntLen > 2 && maxIdx !== 1) {
      const tmp = learnt[1]!;
      learnt[1] = learnt[maxIdx]!;
      learnt[maxIdx] = tmp;
    }
    return { learntLen, btLvl, lbd };
  };

  const reduceDB = (): void => {
    const locked = new Set<number>();
    const start = dlevel === 0 ? trailTop : trailLim[0]!;
    for (let i = start; i < trailTop; i++) {
      const r = reason[trail[i]! >>> 1]!;
      if (r >= 0) locked.add(r);
    }
    const keep: number[] = [];
    const tier3: number[] = [];
    for (let i = 0; i < learnts.length; i++) {
      const c = learnts[i]!;
      const meta = pool[c + 1]!;
      const lbd = meta & 0xffff;
      const used = meta >>> 16;
      const clen = pool[c]!;
      if (locked.has(c) || (lbd <= 2 && clen <= 6)) keep.push(c);
      else if (lbd <= 5 && used > 0) {
        pool[c + 1] = lbd | ((used - 1) << 16);
        keep.push(c);
      } else tier3.push(c);
    }
    tier3.sort((a, b) => (pool[a + 1]! & 0xffff) - (pool[b + 1]! & 0xffff) || pool[a]! - pool[b]!);
    const keep3 = Math.min(1200, tier3.length >>> 2);
    for (let i = 0; i < keep3; i++) keep.push(tier3[i]!);
    for (let i = keep3; i < tier3.length; i++) pool[tier3[i]! + 1] = -1;
    learnts = keep;
    for (let l = 0; l < nLits; l++) {
      const ws = watches[l]!;
      let j = 0;
      for (let i = 0, lw = ws.length; i < lw; i += 2) {
        const c = ws[i]!;
        if (pool[c + 1] !== -1) {
          ws[j++] = c;
          ws[j++] = ws[i + 1]!;
        }
      }
      ws.length = j;
    }
  };

  let nextReduce = 2000;
  let reduceGap = 2000;
  let fastEma = 0;
  let slowEma = 0;
  let conflSinceRestart = 0;
  let nextCheck = 2500;
  let lastCheckLvl0 = trailTop;
  let hopCount = 0;
  let bestTrail = 0;
  let bestCellTrail = 0;
  let solved = false;

  const p1End = Math.min(35000, Math.floor(maxConflicts * 0.55));
  let phase2 = false;
  let lubyIdx = 0;
  let nextLuby = 0;
  let lastP2ProbeLvl0 = 0;
  let lastP2ProbeConfl = 0;
  let lastP2ProgressConfl = 0;
  const bestCells = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const lv = lval[i << 1]!;
    bestCells[i] = lv > 0 ? FILLED : EMPTY;
  }

  while (!unsat) {
    const confl = propagate();
    if (confl !== -1) {
      conflicts++;
      conflSinceRestart++;
      if (dlevel === 0 || conflicts >= maxConflicts || props >= maxProps) break;
      const { learntLen, btLvl, lbd } = analyze(confl);
      fastEma = fastEma === 0 ? lbd : fastEma * 0.96875 + lbd * 0.03125;
      slowEma = slowEma === 0 ? lbd : slowEma * 0.999 + lbd * 0.001;
      backtrack(btLvl);
      if (learntLen === 1) {
        assign(learnt[0]!, -1);
      } else if (learntLen === 2) {
        const l0 = learnt[0]!;
        const l1 = learnt[1]!;
        addBinDedup(l0, l1);
        assign(l0, -(l1 + 3));
      } else {
        const c = poolTop;
        ensurePool(learntLen + 2);
        pool[c] = learntLen;
        pool[c + 1] = lbd | (1 << 16);
        for (let i = 0; i < learntLen; i++) pool[c + 2 + i] = learnt[i]!;
        poolTop += learntLen + 2;
        const l0 = learnt[0]!;
        const l1 = learnt[1]!;
        watches[l0 ^ 1]!.push(c, l1);
        watches[l1 ^ 1]!.push(c, l0);
        learnts.push(c);
        assign(l0, c);
      }
      if (conflicts >= nextReduce) {
        reduceDB();
        reduceGap = Math.min(3500, reduceGap + 200);
        nextReduce = conflicts + reduceGap;
      }

      if (!phase2 && conflicts >= p1End) {
        phase2 = true;
        runProbe(2, 3_000_000);
        simplifyLevel0();
        lastP2ProbeLvl0 = trailTop;
        lastP2ProbeConfl = conflicts;
        lastP2ProgressConfl = conflicts;
        lubyIdx = 0;
        nextLuby = conflicts + 512 * luby(0);
        conflSinceRestart = 0;
        if (unsat || props >= maxProps) break;
      }

      if (!phase2) {
        if (conflicts >= nextCheck) {
          const curLvl0 = dlevel === 0 ? trailTop : trailLim[0]!;
          if (curLvl0 > lastCheckLvl0 + 150) {
            runProbe(2, 2_000_000);
            simplifyLevel0();
            lastCheckLvl0 = trailTop;
          } else {
            hopCount++;
            hopToFreshRegion();
            if (hopCount % 3 === 0) recenterPhases();
            lastCheckLvl0 = trailTop;
          }
          nextCheck = conflicts + 2500;
          conflSinceRestart = 0;
          if (unsat || props >= maxProps) break;
        } else if (conflSinceRestart >= 30 && fastEma * 0.8 > slowEma) {
          let v = vSearch;
          while (v !== -1 && lval[v << 1] !== 0) v = vNext[v]!;
          vSearch = v;
          if (v !== -1) {
            const ns = vStamp[v]!;
            let kl = 0;
            while (kl < dlevel) {
              const dv = trail[trailLim[kl]!]! >>> 1;
              if (vStamp[dv]! > ns) kl++;
              else break;
            }
            backtrack(kl);
          } else {
            backtrack(0);
          }
          conflSinceRestart = 0;
        }
      } else {
        const curLvl0 = dlevel === 0 ? trailTop : trailLim[0]!;
        if (curLvl0 >= lastP2ProbeLvl0 + 300 && conflicts >= lastP2ProbeConfl + 2500) {
          runProbe(2, 2_000_000);
          simplifyLevel0();
          lastP2ProbeLvl0 = trailTop;
          lastP2ProbeConfl = conflicts;
          lastP2ProgressConfl = conflicts;
          conflSinceRestart = 0;
          if (unsat || props >= maxProps) break;
        } else if (conflicts >= lastP2ProgressConfl + 12000) {
          hopCount++;
          hopToFreshRegion();
          recenterPhases();
          targetPhase.set(phase);
          bestTrail = 0;
          lastP2ProgressConfl = conflicts;
          lubyIdx = 0;
          nextLuby = conflicts + 512 * luby(0);
          conflSinceRestart = 0;
        } else if (conflicts >= nextLuby) {
          backtrack(0);
          lubyIdx++;
          nextLuby = conflicts + 512 * luby(lubyIdx);
          conflSinceRestart = 0;
        }
      }
    } else {
      if (trailTop > bestTrail) {
        bestTrail = trailTop;
        lastP2ProgressConfl = conflicts;
        for (let i = 0; i < trailTop; i++) {
          const l = trail[i]!;
          targetPhase[l >>> 1] = l & 1 ? -1 : 1;
        }
        if (trailTop > bestCellTrail) {
          bestCellTrail = trailTop;
          for (let i = 0; i < N; i++) bestCells[i] = lval[i << 1]! > 0 ? FILLED : EMPTY;
        }
      }
      let v = vSearch;
      while (v !== -1 && lval[v << 1] !== 0) v = vNext[v]!;
      vSearch = v;
      if (v === -1) {
        solved = true;
        break;
      }
      if (props >= maxProps) break;
      trailLim[dlevel] = trailTop;
      dlevel++;
      const ph = phase2 ? targetPhase[v]! : phase[v]!;
      assign(ph > 0 ? v << 1 : (v << 1) | 1, -1);
    }
  }

  if (solved) return { grid: extractGrid(), conflicts, props };
  return { grid: bestCells, conflicts, props };
}

function formatGrid(grid: Uint8Array, W: number, H: number): string {
  const out: string[] = [];
  for (let y = 0; y < H; y++) {
    let row = '';
    const base = y * W;
    for (let x = 0; x < W; x++) row += grid[base + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const ids = readdirSync(I, { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name)
  .sort();
const puzzles = ids.map((id) => parsePuzzle(id, readFileSync(join(I, id, 'puzzle.txt'), 'utf8')));

let remLarge = 0;
for (const pz of puzzles) if (pz.W * pz.H > 2500) remLarge++;
let conflLeft = 150_000;
let propsLeft = 145_000_000;

for (const pz of puzzles) {
  const N = pz.W * pz.H;
  let cBudget: number;
  let pBudget: number;
  if (N > 2500) {
    remLarge--;
    cBudget = Math.min(60_000, Math.max(0, conflLeft - remLarge * 26_000));
    pBudget = Math.min(58_000_000, Math.max(0, propsLeft - remLarge * 26_000_000));
  } else if (N > 1000) {
    cBudget = Math.min(20_000, Math.max(0, conflLeft - remLarge * 26_000));
    pBudget = Math.min(18_000_000, Math.max(0, propsLeft - remLarge * 26_000_000));
  } else {
    cBudget = Math.min(12_000, Math.max(0, conflLeft - remLarge * 26_000));
    pBudget = Math.min(8_000_000, Math.max(0, propsLeft - remLarge * 26_000_000));
  }
  let grid: Uint8Array;
  let usedConfl = 0;
  let usedProps = 0;
  try {
    const res = solvePuzzle(pz, cBudget, pBudget);
    grid = res.grid;
    usedConfl = res.conflicts;
    usedProps = res.props;
  } catch {
    grid = new Uint8Array(N);
  }
  conflLeft = Math.max(0, conflLeft - usedConfl);
  propsLeft = Math.max(0, propsLeft - usedProps);
  mkdirSync(join(O, pz.id), { recursive: true });
  writeFileSync(join(O, pz.id, 'solution.txt'), formatGrid(grid, pz.W, pz.H));
}
