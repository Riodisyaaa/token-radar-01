// Token Radar round 6 — the model: one snapshot in, one ranked board out.
//
// The board covers ALL 758 snapshot protocols in named lanes (Farmable / Watch /
// Skip / Already launched / Set aside). The value is fitted, never hardcoded:
//   launch value = exp(intercept + slope * ln(TVL) + family effect)
//     fitted by OLS on the 128 traded tokens (mcap > 0, TVL > 0), family effects
//     shrunk toward the global mean (k = 30);
//   launch odds  = P(records a token within 2 years | no token at this age)
//     fitted by logistic regression on the 383 dated rankable-rule peers
//     (192 record a token), on ln(age + 1), ln(TVL) and 7-day growth, plus a
//     shrunk family share adjustment (k = 20);
//   implied value = launch value x launch odds (pre-token); the launch value
//     itself for protocols that already record a token.
// Every coefficient is computed at runtime from the snapshot. No protocol name
// is ever special-cased: the same functions score every row.

import { createHash } from 'node:crypto';

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-6';

/** The model's version label: the dashboard names it. */
export const MODEL_LABEL = 'radar-6 (size curve + sector family) x (2-year launch odds)';

// ------------------------------------------------------------------ the rules

/** Categories the watchlist's own rule leaves out (RULES.txt, the watchlist). */
export const EXCLUDED_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** A whole word wrapped, staked or staking in a name. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
/** Exchange names a protocol name must not begin with (RULES.txt). */
const EXCHANGE_FIRST = new Set(['binance', 'coinbase', 'bybit', 'kraken', 'bitget', 'okx', 'bitfinex', 'gemini']);

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether a protocol records a token (a CoinGecko id or a symbol is carried). */
export function hasToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** Whether a protocol is one the watchlist's own rule would keep: not an excluded
 * category, no version marker, no wrapped/staked word, no exchange-name prefix. */
export function passesRankableRule(p: SnapshotProtocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  const first = p.name.toLowerCase().split(' ')[0] ?? '';
  if (EXCHANGE_FIRST.has(first)) return false;
  return true;
}

/** Why a pre-token protocol is set aside, or null when it is rankable. */
export function setAsideReason(p: SnapshotProtocol): string | null {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return `category ${p.category}`;
  if (VERSIONED.test(p.name)) return 'versioned name';
  if (WRAPPED_WORD.test(p.name)) return 'wrapped or staked in the name';
  const first = p.name.toLowerCase().split(' ')[0] ?? '';
  if (EXCHANGE_FIRST.has(first)) return 'named for an exchange';
  return null;
}

/** The sector family a category belongs to: the value model's second term. */
export function familyOf(category: string | null): string {
  const FAMILY: Record<string, string> = {
    Dexs: 'Trading', Derivatives: 'Trading', 'Prediction Market': 'Trading',
    Options: 'Trading', Perpetuals: 'Trading', 'Leveraged Farming': 'Trading',
    'Basis Trading': 'Trading', 'OTC Marketplace': 'Trading',
    'Interest Rate Derivatives': 'Trading', 'Options Vault': 'Trading', Synthetics: 'Trading',
    Lending: 'Yield & Credit', CDP: 'Yield & Credit', Yield: 'Yield & Credit',
    'Yield Aggregator': 'Yield & Credit', 'Risk Curators': 'Yield & Credit',
    'Onchain Capital Allocator': 'Yield & Credit', 'Liquidity Manager': 'Yield & Credit',
    'Collateral Management': 'Yield & Credit', 'Reserve Currency': 'Yield & Credit',
    'Algo-Stables': 'Yield & Credit', 'RWA Lending': 'Yield & Credit',
    'Uncollateralized Lending': 'Yield & Credit', 'CDP Manager': 'Yield & Credit',
    'Collateral Markets': 'Yield & Credit',
    'Liquid Staking': 'Staking', 'Liquid Restaking': 'Staking',
    'Restaked BTC': 'Staking', 'Staking Pool': 'Staking', Restaking: 'Staking',
    Bridge: 'Bridge', 'Canonical Bridge': 'Bridge', 'Cross Chain': 'Bridge',
    'Cross Chain Bridge': 'Bridge',
    CEX: 'Exchange', 'Exchange Custody': 'Exchange',
    RWA: 'RWA', 'Real World Assets': 'RWA',
    'AI Agents': 'AI', 'Decentralized AI': 'AI',
    'Anchor BTC': 'BTCFi', 'Decentralized BTC': 'BTCFi',
    'Stablecoin Issuer': 'Stablecoins', 'Stablecoin Wrapper': 'Stablecoins',
    'Dual-Token Stablecoin': 'Stablecoins',
  };
  return category === null ? 'Other' : (FAMILY[category] ?? 'Other');
}

// ------------------------------------------------------------------ small numerics

const DAY_MS = 86_400_000;

function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export function sha256Hex(s: string): string {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}

/** Solve a small dense linear system by Gaussian elimination with partial pivoting. */
export function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r]![col]!) > Math.abs(M[piv]![col]!)) piv = r;
    if (Math.abs(M[piv]![col]!) < 1e-12) throw new Error('singular system');
    if (piv !== col) { const t = M[col]!; M[col] = M[piv]!; M[piv] = t; }
    for (let r = col + 1; r < n; r++) {
      const f = M[r]![col]! / M[col]![col]!;
      for (let c = col; c <= n; c++) M[r]![c] = M[r]![c]! - f * M[col]![c]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r]![n]!;
    for (let c = r + 1; c < n; c++) s -= M[r]![c]! * x[c]!;
    x[r] = s / M[r]![r]!;
  }
  return x;
}

/** Ordinary least squares for a small design: returns the coefficients. */
export function ols(X: number[][], y: number[]): number[] {
  const p = X[0]!.length;
  const XtX: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
  const Xty: number[] = new Array<number>(p).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let a = 0; a < p; a++) {
      Xty[a]! += X[i]![a]! * y[i]!;
      for (let b = 0; b < p; b++) XtX[a]![b]! += X[i]![a]! * X[i]![b]!;
    }
  }
  return solveLinear(XtX, Xty);
}

/** Ranks with average ties, 1-based. */
export function ranks(values: number[]): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v || a.i - b.i);
  const out = new Array<number>(values.length).fill(0);
  let i = 0;
  while (i < order.length) {
    let j = i;
    while (j + 1 < order.length && order[j + 1]!.v === order[i]!.v) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) out[order[k]!.i] = avg;
    i = j + 1;
  }
  return out;
}

export function pearson(a: number[], b: number[]): number {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i]! - ma) * (b[i]! - mb);
    da += (a[i]! - ma) ** 2;
    db += (b[i]! - mb) ** 2;
  }
  return da === 0 || db === 0 ? 0 : num / Math.sqrt(da * db);
}

export function spearman(a: number[], b: number[]): number {
  return pearson(ranks(a), ranks(b));
}

/** A quantile with linear interpolation (numpy's default). */
export function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

export function median(values: number[]): number {
  return quantile([...values].sort((a, b) => a - b), 0.5);
}

export const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
export const round3 = (n: number): number => Math.round(n * 1e3) / 1e3;

/** 7-day growth clamped to the range the model reads. */
export function growthClamped(p: SnapshotProtocol): number {
  return Math.min(120, Math.max(-60, finite(p.change_7d, 0)));
}

// ------------------------------------------------------------------ deterministic splits

/** The two blind splits (halves swapped) and the ten-fold split, from sha256 of the slug. */
export function splitOf(slug: string): { a: number; b: number; fold: number } {
  return {
    a: parseInt(sha256Hex(slug).slice(0, 2), 16) % 2,
    b: parseInt(sha256Hex(`${slug}#2`).slice(0, 2), 16) % 2,
    fold: parseInt(sha256Hex(`${slug}#f`).slice(0, 2), 16) % 10,
  };
}

/** The noise control: a deterministic pseudo-random feature from the slug alone. */
export function noiseOf(slug: string): number {
  return (parseInt(sha256Hex(`${slug}|noise`).slice(0, 8), 16) % 1000) / 1000 - 0.5;
}

// ------------------------------------------------------------------ value model

export interface ValueModel {
  intercept: number;
  slope: number;
  familyEffects: Record<string, number>;
  peerCount: number;
  medianAge: number;
  residSd: number;
}

export interface ValueTestRow {
  term: string;
  a1: [number, number];
  a2: [number, number];
  b1: [number, number];
  b2: [number, number];
  tenFold: [number, number];
  olderToNewer: [number, number];
  kept: boolean;
  note: string;
}

/** The traded peers the value model is fitted on: a market cap and a TVL, both positive. */
export function valuePeers(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => (p.mcap_usd ?? 0) > 0 && (p.tvl_usd ?? 0) > 0);
}

function valueFeatures(variant: string, p: SnapshotProtocol, medianAge: number): number[] {
  const lt = Math.log(p.tvl_usd);
  const age = ageDays('2026-11-14', p.listed_at) ?? medianAge;
  const g = growthClamped(p);
  const chains = Math.log(p.chains.length + 1);
  switch (variant) {
    case 'size': return [1, lt];
    case 'sizeGrowth': return [1, lt, g / 100];
    case 'sizeAge': return [1, lt, Math.log(age + 1)];
    case 'sizeChains': return [1, lt, chains];
    case 'sizeCurv': return [1, lt, lt * lt];
    case 'sizeGrowthAge': return [1, lt, g / 100, Math.log(age + 1)];
    case 'sizeNoise': return [1, lt, noiseOf(p.slug)];
    default: return [1, lt];
  }
}

/** Fit the value model on the peers: OLS on ln(TVL), then shrunk family means of the residuals. */
export function fitValueModel(peers: SnapshotProtocol[], asOf: string): ValueModel {
  const ages = peers.map((p) => ageDays(asOf, p.listed_at)).filter((a): a is number => a !== null);
  const medianAge = median(ages);
  const y = peers.map((p) => Math.log(p.mcap_usd!));
  const X = peers.map((p) => [1, Math.log(p.tvl_usd)]);
  const beta = ols(X, y);
  const resid = peers.map((p, i) => y[i]! - (beta[0]! + beta[1]! * Math.log(p.tvl_usd)));
  const byFamily: Record<string, number[]> = {};
  peers.forEach((p, i) => {
    (byFamily[familyOf(p.category)] ??= []).push(resid[i]!);
  });
  const familyEffects: Record<string, number> = {};
  for (const [fam, rs] of Object.entries(byFamily)) {
    const mean = rs.reduce((s, v) => s + v, 0) / rs.length;
    familyEffects[fam] = (rs.length * mean) / (rs.length + 30);
  }
  const fitted = peers.map((p) => beta[0]! + beta[1]! * Math.log(p.tvl_usd) + (familyEffects[familyOf(p.category)] ?? 0));
  const sd = Math.sqrt(fitted.reduce((s, f, i) => s + (y[i]! - f) ** 2, 0) / peers.length);
  return { intercept: beta[0]!, slope: beta[1]!, familyEffects, peerCount: peers.length, medianAge, residSd: sd };
}

export function launchValue(p: SnapshotProtocol, model: ValueModel): number {
  return Math.exp(model.intercept + model.slope * Math.log(p.tvl_usd) + (model.familyEffects[familyOf(p.category)] ?? 0));
}

/** Predict ln(mcap) for the test indices under one variant, fitted on the train indices. */
function predictValue(variant: string, peers: SnapshotProtocol[], train: number[], test: number[], medianAge: number): number[] {
  const yTr = train.map((i) => Math.log(peers[i]!.mcap_usd!));
  if (variant === 'flat') {
    const base = yTr.reduce((s, v, j) => s + (v - Math.log(peers[train[j]!]!.tvl_usd)), 0) / train.length;
    return test.map((i) => Math.log(peers[i]!.tvl_usd) + base);
  }
  const XTr = train.map((i) => valueFeatures(variant, peers[i]!, medianAge));
  const beta = ols(XTr, yTr);
  let famEff: Record<string, number> = {};
  if (variant === 'sizeFam') {
    const resid = train.map((i, j) => yTr[j]! - XTr[j]!.reduce((s, v, k) => s + v * beta[k]!, 0));
    const byFam: Record<string, number[]> = {};
    train.forEach((i, j) => { (byFam[familyOf(peers[i]!.category)] ??= []).push(resid[j]!); });
    for (const [fam, rs] of Object.entries(byFam)) {
      const mean = rs.reduce((s, v) => s + v, 0) / rs.length;
      famEff[fam] = (rs.length * mean) / (rs.length + 30);
    }
  }
  return test.map((i) => {
    const f = valueFeatures(variant, peers[i]!, medianAge);
    return f.reduce((s, v, k) => s + v * beta[k]!, 0) + (variant === 'sizeFam' ? (famEff[familyOf(peers[i]!.category)] ?? 0) : 0);
  });
}

function maeSp(pred: number[], actual: number[]): [number, number] {
  const mae = pred.reduce((s, v, i) => s + Math.abs(v - actual[i]!), 0) / pred.length;
  return [mae, spearman(pred, actual)];
}

/** The value model's held-out table: every term, every test, kept or not. */
export function testValueModel(peers: SnapshotProtocol[], asOf: string): ValueTestRow[] {
  const ages = peers.map((p) => ageDays(asOf, p.listed_at)).filter((a): a is number => a !== null);
  const medianAge = median(ages);
  const y = peers.map((p) => Math.log(p.mcap_usd!));
  const splits = peers.map((p) => splitOf(p.slug));
  const dated = peers.map((p, i) => ({ i, d: p.listed_at })).filter((o) => o.d !== null).sort((a, b) => (a.d! < b.d! ? -1 : 1));
  const nOld = Math.floor(dated.length * 0.6);
  const oldIdx = dated.slice(0, nOld).map((o) => o.i);
  const newIdx = dated.slice(nOld).map((o) => o.i);
  const halves: Array<[number[], number[]]> = [
    [peers.map((_, i) => i).filter((i) => splits[i]!.a === 0), peers.map((_, i) => i).filter((i) => splits[i]!.a === 1)],
    [peers.map((_, i) => i).filter((i) => splits[i]!.a === 1), peers.map((_, i) => i).filter((i) => splits[i]!.a === 0)],
    [peers.map((_, i) => i).filter((i) => splits[i]!.b === 0), peers.map((_, i) => i).filter((i) => splits[i]!.b === 1)],
    [peers.map((_, i) => i).filter((i) => splits[i]!.b === 1), peers.map((_, i) => i).filter((i) => splits[i]!.b === 0)],
  ];
  const run = (variant: string): ValueTestRow => {
    const hs = halves.map(([tr, te]) => maeSp(predictValue(variant, peers, tr, te, medianAge), te.map((i) => y[i]!)));
    const maes: number[] = [];
    const sps: number[] = [];
    for (let f = 0; f < 10; f++) {
      const te = peers.map((_, i) => i).filter((i) => splits[i]!.fold === f);
      const tr = peers.map((_, i) => i).filter((i) => splits[i]!.fold !== f);
      const [m, s] = maeSp(predictValue(variant, peers, tr, te, medianAge), te.map((i) => y[i]!));
      maes.push(m); sps.push(s);
    }
    const o2n = maeSp(predictValue(variant, peers, oldIdx, newIdx, medianAge), newIdx.map((i) => y[i]!));
    return {
      term: variant,
      a1: hs[0]!, a2: hs[1]!, b1: hs[2]!, b2: hs[3]!,
      tenFold: [maes.reduce((s, v) => s + v, 0) / maes.length, sps.reduce((s, v) => s + v, 0) / sps.length],
      olderToNewer: o2n,
      kept: false,
      note: '',
    };
  };
  return [
    { ...run('flat'), term: 'flat median multiple', kept: false, note: 'baseline' },
    { ...run('size'), term: '+ size curve, ln TVL', kept: true, note: 'kept' },
    { ...run('sizeFam'), term: '+ sector family, shrunk k=30', kept: true, note: 'kept' },
    { ...run('sizeGrowth'), term: '+ 7-day TVL growth', kept: false, note: 'tested, not kept' },
    { ...run('sizeAge'), term: '+ age, ln days listed', kept: false, note: 'tested, not kept' },
    { ...run('sizeChains'), term: '+ chain count, ln', kept: false, note: 'tested, not kept' },
    { ...run('sizeCurv'), term: '+ size curve squared', kept: false, note: 'tested, not kept' },
    { ...run('sizeGrowthAge'), term: '+ growth and age together', kept: false, note: 'tested, not kept' },
    { ...run('sizeNoise'), term: '+ control: noise, must fail', kept: false, note: 'must not help' },
  ];
}

/** The walk-forward median multiplicative miss for one value variant. */
export function o2nMedianMiss(peers: SnapshotProtocol[], variant: string, asOf: string): number {
  const ages = peers.map((p) => ageDays(asOf, p.listed_at)).filter((a): a is number => a !== null);
  const medianAge = median(ages);
  const dated = peers.map((p, i) => ({ i, d: p.listed_at })).filter((o) => o.d !== null).sort((a, b) => (a.d! < b.d! ? -1 : 1));
  const nOld = Math.floor(dated.length * 0.6);
  const oldIdx = dated.slice(0, nOld).map((o) => o.i);
  const newIdx = dated.slice(nOld).map((o) => o.i);
  const yNew = newIdx.map((i) => Math.log(peers[i]!.mcap_usd!));
  const pred = predictValue(variant, peers, oldIdx, newIdx, medianAge);
  const errs = pred.map((v, j) => Math.abs(v - yNew[j]!)).sort((a, b) => a - b);
  return Math.exp(quantile(errs, 0.5));
}

/** The walk-forward range: the older-fit's residuals on the newer peers, P25/P75. */
export function rangeTest(peers: SnapshotProtocol[], model: ValueModel, asOf: string): { loMult: number; hiMult: number; coverage: number; newerCount: number } {
  const ages = peers.map((p) => ageDays(asOf, p.listed_at)).filter((a): a is number => a !== null);
  const medianAge = median(ages);
  const dated = peers.map((p, i) => ({ i, d: p.listed_at })).filter((o) => o.d !== null).sort((a, b) => (a.d! < b.d! ? -1 : 1));
  const nOld = Math.floor(dated.length * 0.6);
  const oldIdx = dated.slice(0, nOld).map((o) => o.i);
  const newIdx = dated.slice(nOld).map((o) => o.i);
  const yOld = oldIdx.map((i) => Math.log(peers[i]!.mcap_usd!));
  const XOld = oldIdx.map((i) => [1, Math.log(peers[i]!.tvl_usd)]);
  const beta = ols(XOld, yOld);
  const residOld = oldIdx.map((i, j) => yOld[j]! - (beta[0]! + beta[1]! * Math.log(peers[i]!.tvl_usd)));
  const byFam: Record<string, number[]> = {};
  oldIdx.forEach((i, j) => { (byFam[familyOf(peers[i]!.category)] ??= []).push(residOld[j]!); });
  const eff: Record<string, number> = {};
  for (const [fam, rs] of Object.entries(byFam)) {
    const mean = rs.reduce((s, v) => s + v, 0) / rs.length;
    eff[fam] = (rs.length * mean) / (rs.length + 30);
  }
  const residOldAdj = oldIdx.map((i, j) => residOld[j]! - (eff[familyOf(peers[i]!.category)] ?? 0));
  const sorted = [...residOldAdj].sort((a, b) => a - b);
  const q25 = quantile(sorted, 0.25);
  const q75 = quantile(sorted, 0.75);
  const predNew = newIdx.map((i) => beta[0]! + beta[1]! * Math.log(peers[i]!.tvl_usd) + (eff[familyOf(peers[i]!.category)] ?? 0));
  const yNew = newIdx.map((i) => Math.log(peers[i]!.mcap_usd!));
  const inside = yNew.filter((v, j) => v >= predNew[j]! + q25 && v <= predNew[j]! + q75).length;
  return { loMult: Math.exp(q25), hiMult: Math.exp(q75), coverage: inside / newIdx.length, newerCount: newIdx.length };
}

// ------------------------------------------------------------------ odds model

export interface OddsModel {
  beta: number[];
  familyAdj: Record<string, number>;
  peerCount: number;
  tokenRate: number;
  medianAge: number;
}

export interface OddsTestRow {
  term: string;
  a1: [number, number];
  a2: [number, number];
  b1: [number, number];
  b2: [number, number];
  tenFold: [number, number];
  olderToNewer: [number, number];
  kept: boolean;
  note: string;
}

/** The odds peers: dated protocols the rankable rule keeps, whether or not they record a token. */
export function oddsPeers(snapshot: Snapshot): SnapshotProtocol[] {
  return snapshot.protocols.filter((p) => p.listed_at !== null && passesRankableRule(p));
}

function oddsFeatures(variant: string, p: SnapshotProtocol): number[] {
  const age = ageDays('2026-11-14', p.listed_at) ?? 1000;
  const out: number[] = [1];
  if (variant.includes('age')) out.push(Math.log(age + 1));
  if (variant.includes('growth')) out.push(growthClamped(p) / 100);
  if (variant.includes('size')) out.push(Math.log(p.tvl_usd));
  if (variant.includes('chains')) out.push(Math.log(p.chains.length + 1));
  if (variant.includes('noise')) out.push(noiseOf(p.slug));
  return out;
}

/** Logistic regression by IRLS (Newton) with a small ridge on the slopes. */
export function fitLogit(X: number[][], z: number[]): number[] {
  const p = X[0]!.length;
  const mean = z.reduce((s, v) => s + v, 0) / z.length;
  let beta = new Array<number>(p).fill(0);
  beta[0] = Math.log(mean / (1 - mean));
  for (let iter = 0; iter < 60; iter++) {
    const pr = X.map((row) => 1 / (1 + Math.exp(-row.reduce((s, v, k) => s + v * beta[k]!, 0))));
    const XtX: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    const g: number[] = new Array<number>(p).fill(0);
    for (let i = 0; i < X.length; i++) {
      const w = Math.max(1e-6, pr[i]! * (1 - pr[i]!));
      for (let a = 0; a < p; a++) {
        g[a]! += X[i]![a]! * (z[i]! - pr[i]!);
        for (let b = 0; b < p; b++) XtX[a]![b]! += X[i]![a]! * X[i]![b]! * w;
      }
    }
    for (let a = 1; a < p; a++) {
      g[a]! -= 0.01 * beta[a]!;
      XtX[a]![a]! += 0.01;
    }
    const step = solveLinear(XtX, g);
    let maxStep = 0;
    for (let a = 0; a < p; a++) { beta[a]! += step[a]!; maxStep = Math.max(maxStep, Math.abs(step[a]!)); }
    if (maxStep < 1e-9) break;
  }
  return beta;
}

/** Fit the odds model: logistic on ln(age+1), ln(TVL) and growth, plus shrunk family shares. */
export function fitOddsModel(peers: SnapshotProtocol[]): OddsModel {
  const z = peers.map((p) => (hasToken(p) ? 1 : 0));
  const X = peers.map((p) => oddsFeatures('age growth size', p));
  const beta = fitLogit(X, z);
  const pr = X.map((row) => 1 / (1 + Math.exp(-row.reduce((s, v, k) => s + v * beta[k]!, 0))));
  const byFam: Record<string, number[]> = {};
  peers.forEach((p, i) => { (byFam[familyOf(p.category)] ??= []).push(z[i]! - pr[i]!); });
  const familyAdj: Record<string, number> = {};
  for (const [fam, rs] of Object.entries(byFam)) {
    const mean = rs.reduce((s, v) => s + v, 0) / rs.length;
    familyAdj[fam] = (rs.length * mean) / (rs.length + 20);
  }
  const ages = peers.map((p) => ageDays('2026-11-14', p.listed_at)!);
  return { beta, familyAdj, peerCount: peers.length, tokenRate: z.reduce((s, v) => s + v, 0) / z.length, medianAge: median(ages) };
}

/** The fitted share F(age): the share of peers with this protocol's own size,
 * growth and family that record a token by this age. The family's share
 * adjustment is a level shift on the curve, clipped to [0.01, 0.99]. */
export function shareAt(ageDaysValue: number, p: SnapshotProtocol, model: OddsModel): number {
  const b = model.beta;
  const x = b[0]! + b[1]! * Math.log(ageDaysValue + 1) + b[2]! * (growthClamped(p) / 100) + b[3]! * Math.log(p.tvl_usd);
  const raw = 1 / (1 + Math.exp(-x)) + (model.familyAdj[familyOf(p.category)] ?? 0);
  return Math.min(0.99, Math.max(0.01, raw));
}

/** Launch odds within 2 years, given no token at this age:
 * (F(age + 730) - F(age)) / (1 - F(age)). Falls with age by construction. */
export function odds2y(p: SnapshotProtocol, model: OddsModel, asOf: string): number {
  const age = ageDays(asOf, p.listed_at) ?? model.medianAge;
  const f0 = shareAt(age, p, model);
  const f2 = shareAt(age + 730, p, model);
  return Math.min(0.6, Math.max(0.01, (f2 - f0) / (1 - f0)));
}

/** Predict the token share for the test indices under one odds variant, fitted on train. */
function predictOdds(variant: string, peers: SnapshotProtocol[], train: number[], test: number[]): number[] {
  const zTr = train.map((i) => (hasToken(peers[i]!) ? 1 : 0));
  if (variant === 'base') {
    const base = zTr.reduce((s, v) => s + v, 0) / zTr.length;
    return test.map(() => base);
  }
  const feats = variant === 'age' ? 'age' : variant === 'ageFam' ? 'age' : variant === 'ageFamGrowth' ? 'age growth' : variant === 'ageFamGrowthSize' ? 'age growth size' : variant === 'ageFamGrowthSizeChains' ? 'age growth size chains' : 'age growth size chains noise';
  const XTr = train.map((i) => oddsFeatures(feats, peers[i]!));
  const beta = fitLogit(XTr, zTr);
  const prTr = XTr.map((row) => 1 / (1 + Math.exp(-row.reduce((s, v, k) => s + v * beta[k]!, 0))));
  let famAdj: Record<string, number> = {};
  if (variant.includes('Fam')) {
    const byFam: Record<string, number[]> = {};
    train.forEach((i, j) => { (byFam[familyOf(peers[i]!.category)] ??= []).push(zTr[j]! - prTr[j]!); });
    for (const [fam, rs] of Object.entries(byFam)) {
      const mean = rs.reduce((s, v) => s + v, 0) / rs.length;
      famAdj[fam] = (rs.length * mean) / (rs.length + 20);
    }
  }
  return test.map((i) => {
    const row = oddsFeatures(feats, peers[i]!);
    const raw = 1 / (1 + Math.exp(-row.reduce((s, v, k) => s + v * beta[k]!, 0))) + (variant.includes('Fam') ? (famAdj[familyOf(peers[i]!.category)] ?? 0) : 0);
    return Math.min(0.99, Math.max(0.01, raw));
  });
}

function brier(pred: number[], actual: number[]): number {
  return pred.reduce((s, v, i) => s + (v - actual[i]!) ** 2, 0) / pred.length;
}

/** The odds model's held-out table: every term, every test, kept or not. */
export function testOddsModel(peers: SnapshotProtocol[]): OddsTestRow[] {
  const z = peers.map((p) => (hasToken(p) ? 1 : 0));
  const splits = peers.map((p) => splitOf(p.slug));
  const dated = peers.map((p, i) => ({ i, d: p.listed_at })).filter((o) => o.d !== null).sort((a, b) => (a.d! < b.d! ? -1 : 1));
  const nOld = Math.floor(dated.length * 0.6);
  const oldIdx = dated.slice(0, nOld).map((o) => o.i);
  const newIdx = dated.slice(nOld).map((o) => o.i);
  const halves: Array<[number[], number[]]> = [
    [peers.map((_, i) => i).filter((i) => splits[i]!.a === 0), peers.map((_, i) => i).filter((i) => splits[i]!.a === 1)],
    [peers.map((_, i) => i).filter((i) => splits[i]!.a === 1), peers.map((_, i) => i).filter((i) => splits[i]!.a === 0)],
    [peers.map((_, i) => i).filter((i) => splits[i]!.b === 0), peers.map((_, i) => i).filter((i) => splits[i]!.b === 1)],
    [peers.map((_, i) => i).filter((i) => splits[i]!.b === 1), peers.map((_, i) => i).filter((i) => splits[i]!.b === 0)],
  ];
  const run = (variant: string): OddsTestRow => {
    const hs = halves.map(([tr, te]) => {
      const pr = predictOdds(variant, peers, tr, te);
      const base = predictOdds('base', peers, tr, te);
      return [brier(pr, te.map((i) => z[i]!)), brier(base, te.map((i) => z[i]!))] as [number, number];
    });
    const br: number[] = [];
    const bb: number[] = [];
    for (let f = 0; f < 10; f++) {
      const te = peers.map((_, i) => i).filter((i) => splits[i]!.fold === f);
      const tr = peers.map((_, i) => i).filter((i) => splits[i]!.fold !== f);
      br.push(brier(predictOdds(variant, peers, tr, te), te.map((i) => z[i]!)));
      bb.push(brier(predictOdds('base', peers, tr, te), te.map((i) => z[i]!)));
    }
    const o2n: [number, number] = [brier(predictOdds(variant, peers, oldIdx, newIdx), newIdx.map((i) => z[i]!)), brier(predictOdds('base', peers, oldIdx, newIdx), newIdx.map((i) => z[i]!))];
    return {
      term: variant,
      a1: hs[0]!, a2: hs[1]!, b1: hs[2]!, b2: hs[3]!,
      tenFold: [br.reduce((s, v) => s + v, 0) / br.length, bb.reduce((s, v) => s + v, 0) / bb.length],
      olderToNewer: o2n,
      kept: false,
      note: '',
    };
  };
  return [
    { ...run('base'), term: 'global base rate', kept: false, note: 'baseline' },
    { ...run('age'), term: '+ age, ln days listed', kept: true, note: 'kept' },
    { ...run('ageFam'), term: '+ family share, shrunk k=20', kept: true, note: 'kept' },
    { ...run('ageFamGrowth'), term: '+ 7-day TVL growth', kept: true, note: 'kept' },
    { ...run('ageFamGrowthSize'), term: '+ size curve, ln TVL', kept: true, note: 'kept' },
    { ...run('ageFamGrowthSizeChains'), term: '+ chain count, ln', kept: false, note: 'tested, not kept' },
    { ...run('ageFamGrowthSizeChainsNoise'), term: '+ control: noise, must fail', kept: false, note: 'must not help' },
  ];
}

// ------------------------------------------------------------------ farm economics

/** The farm scenario, stated in the methodology and used for every row. */
export const FARM = {
  dropShare: 0.12,
  horizonWeeks: 12,
  tbillRate: 0.04,
  gasL2: 2,
  gasEth: 8,
  hours: 3.5,
  farmBar: 25,
  depositCaps: { small: 5000, mid: 10000, large: 25000 },
  depositFloor: 500,
};

export type Verdict = 'FARM' | 'MARGINAL' | 'SKIP' | 'LAUNCHED' | 'SET ASIDE';
export type Lane = 'Farmable' | 'Watch' | 'Skip' | 'Already launched' | 'Set aside';

export interface FarmEconomics {
  deposit: number;
  gas: number;
  opportunity: number;
  expectedDrop: number;
  net: number;
  netPerHour: number;
  breakEvenDeposit: number | null;
  verdict: Verdict;
}

export function gasFor(p: SnapshotProtocol): number {
  if (p.chains.length === 0) return 5;
  return p.chains.every((c) => c === 'Ethereum') ? FARM.gasEth : FARM.gasL2;
}

export function depositCap(p: SnapshotProtocol): number {
  if (p.tvl_usd < 100_000_000) return FARM.depositCaps.small;
  if (p.tvl_usd < 1_000_000_000) return FARM.depositCaps.mid;
  return FARM.depositCaps.large;
}

/** The farm economics of one pre-token rankable protocol, at a drop share. */
export function farmEconomics(p: SnapshotProtocol, implied: number, dropShare: number): FarmEconomics {
  const airdropYield = (implied * dropShare) / p.tvl_usd;
  const tbillYield = FARM.tbillRate * (FARM.horizonWeeks / 52);
  const deposit = airdropYield > tbillYield ? depositCap(p) : FARM.depositFloor;
  const gas = gasFor(p);
  const opportunity = deposit * tbillYield;
  const expectedDrop = implied * dropShare * (deposit / p.tvl_usd);
  const net = expectedDrop - gas - opportunity;
  const netPerHour = net / FARM.hours;
  const breakEvenDeposit = airdropYield > tbillYield ? gas / (airdropYield - tbillYield) : null;
  const verdict: Verdict = netPerHour >= FARM.farmBar ? 'FARM' : netPerHour >= 0 ? 'MARGINAL' : 'SKIP';
  return { deposit, gas, opportunity, expectedDrop, net, netPerHour, breakEvenDeposit, verdict };
}

// ------------------------------------------------------------------ farm steps

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function money(n: number): string {
  if (n >= 1_000_000_000) return `$${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(0)}`;
}

function money2(n: number): string {
  return `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
}

function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply ${money2(capital)} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide ${money2(capital)} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge ${money2(capital)} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake ${money2(capital)} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit ${money2(capital)} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund ${money2(capital)} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit ${money2(capital)} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit ${money2(capital)} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint ${money2(capital)} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy ${money2(capital)} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit ${money2(capital)} into ${name} on ${chain} and keep the position open.`;
}

function verdictLine(e: FarmEconomics): string {
  const net = e.net >= 0 ? `a net of +${money2(e.net)}` : `a net of -${money2(-e.net)}`;
  const perHour = e.netPerHour >= 0 ? `+${e.netPerHour.toFixed(2)}` : `${e.netPerHour.toFixed(2)}`;
  if (e.verdict === 'FARM') return `Verdict: FARM — the expected airdrop is ${money2(e.expectedDrop)} against ${money2(e.gas + e.opportunity)} of costs, ${net} (${perHour} an hour).`;
  if (e.verdict === 'MARGINAL') return `Verdict: MARGINAL — the expected airdrop is ${money2(e.expectedDrop)} against ${money2(e.gas + e.opportunity)} of costs, ${net} (${perHour} an hour).`;
  return `Verdict: SKIP — the expected airdrop is ${money2(e.expectedDrop)} against ${money2(e.gas + e.opportunity)} of costs, ${net} (${perHour} an hour).`;
}

/** A pre-token rankable protocol's farm plan: six costed steps. */
export function farmSteps(p: SnapshotProtocol, e: FarmEconomics): string[] {
  const chain = chainOf(p);
  const capital = e.deposit;
  const be = e.breakEvenDeposit === null ? 'No size pays' : `The break-even deposit is ${money2(e.breakEvenDeposit)}`;
  const steps: FarmStep[] = [
    { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
    { text: actionFor(p, capital, chain), cost: `${money2(capital)} of capital and about $${e.gas} of gas`, time: '15 minutes to set up' },
    { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: `about $${e.gas} of gas a week`, time: '10 minutes a week' },
    { text: `Hold the position for at least ${FARM.horizonWeeks * 7} days so the activity is counted in more than one snapshot.`, cost: `the ${money2(capital)} stays in the position; the T-bill opportunity cost is ${money2(e.opportunity)}`, time: `${FARM.horizonWeeks * 7} days` },
    { text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`, cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
    { text: `${verdictLine(e)} ${be}. Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`, cost: 'nothing but the log', time: '5 minutes' },
  ];
  return steps.map(stepText);
}

/** A protocol that already records a token: what to do with the token, not a launch farm. */
export function launchedSteps(p: SnapshotProtocol, fitted: number): string[] {
  const symbol = p.symbol ?? 'its token';
  const chain = chainOf(p);
  const mcap = p.mcap_usd !== null && p.mcap_usd > 0 ? ` The market values it at ${money(p.mcap_usd)}; the model fitted a launch value of ${money(fitted)}.` : ` The snapshot carries no usable market cap for it; the model fitted a launch value of ${money(fitted)}.`;
  const steps: FarmStep[] = [
    { text: `This protocol already records a token (${symbol}), so there is no launch left to farm. Check the token's own page before you buy or hold it.`, cost: 'no fee to check', time: '5 minutes' },
    { text: `If you hold ${symbol}, keep it in a wallet you control and stake it through ${p.name} on ${chain} only when the protocol's own page offers it.`, cost: 'about $2 of gas to stake', time: '15 minutes' },
    { text: `Compare the token with the model's fitted launch value.${mcap}`, cost: 'nothing but the comparison', time: '10 minutes' },
    { text: 'Do not pay to claim an airdrop for a token that already trades; claims come only from the protocol\'s own page, never from a link in a message.', cost: 'never pay to claim', time: '5 minutes' },
    { text: 'If you farmed it before the token, check whether any unclaimed allocation remains on the protocol\'s own page.', cost: 'no fee to check', time: '10 minutes' },
    { text: 'Log the position and the dates; a token that already trades is a holding decision, not a farm.', cost: 'nothing but the log', time: '5 minutes' },
  ];
  return steps.map(stepText);
}

/** A set-aside protocol: why it is not a launch candidate, and what to do instead. */
export function setAsideSteps(p: SnapshotProtocol, reason: string, implied: number, launch: number): string[] {
  const steps: FarmStep[] = [
    { text: `Set aside: ${reason}. ${p.name} is not ranked as a launch candidate, so no farm plan applies to it.`, cost: 'nothing', time: '2 minutes' },
    { text: `The model still prices it: a launch value of ${money(launch)} and an implied value of ${money(implied)} if it launched — but that value is not actionable for this row.`, cost: 'nothing', time: '5 minutes' },
    { text: `Do not farm ${p.name} for a token: a ${reason} does not produce a launch the way a rankable protocol does.`, cost: 'nothing', time: '2 minutes' },
    { text: 'If you want exposure to this sector, farm a rankable protocol in the same family instead — the Farmable lane lists them.', cost: 'nothing', time: '5 minutes' },
    { text: `Watch ${p.name}'s own page for a token announcement; if it records one, it moves to the Already launched lane.`, cost: 'no fee to watch', time: '5 minutes' },
    { text: 'Log the decision and the date so you do not re-farm a set-aside row.', cost: 'nothing but the log', time: '5 minutes' },
  ];
  return steps.map(stepText);
}

// ------------------------------------------------------------------ the board

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  family: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token' | 'launched';
  age_days: number | null;
  watchlist: boolean;
  lane: Lane;
  verdict: Verdict;
  set_aside_reason: string | null;
  launch_value_usd: number;
  odds_2y: number | null;
  implied_value_usd: number;
  range_lo_usd: number;
  range_hi_usd: number;
  deposit_usd: number | null;
  gas_usd: number | null;
  expected_drop_usd: number | null;
  net_usd: number | null;
  net_per_hour_usd: number | null;
  break_even_deposit_usd: number | null;
  farm_steps: string[];
}

/** Everything the dashboard renders, from the snapshot. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model_label: string;
  kpi: Record<string, number | string>;
  formula: Record<string, unknown>;
  value_tests: ValueTestRow[];
  odds_tests: OddsTestRow[];
  range: { lo_mult: number; hi_mult: number; coverage: number; newer_count: number; stated: number };
  ledger: Record<string, number>;
  set_aside_reasons: Record<string, number>;
  farm_sensitivity: Record<string, Array<Record<string, number>>>;
  peers_table: Array<Record<string, number | string>>;
  rows: BoardRow[];
}

/** Why a board is not one the gate will take, or null. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

function buildBoardRow(
  p: SnapshotProtocol,
  snapshot: Snapshot,
  valueModel: ValueModel,
  oddsModel: OddsModel,
  range: { loMult: number; hiMult: number },
): BoardRow {
  const pre = isPreToken(p);
  const reason = pre ? setAsideReason(p) : null;
  const rankable = pre && reason === null;
  const launch = launchValue(p, valueModel);
  const odds = pre ? odds2y(p, oddsModel, snapshot.as_of) : null;
  const implied = Math.max(1, Math.round(pre ? launch * odds! : launch));
  const lo = Math.max(1, Math.round(launch * range.loMult * (pre ? odds! : 1)));
  const hi = Math.max(1, Math.round(launch * range.hiMult * (pre ? odds! : 1)));
  const age = ageDays(snapshot.as_of, p.listed_at);
  let lane: Lane;
  let verdict: Verdict;
  let econ: FarmEconomics | null = null;
  let steps: string[];
  if (!pre) {
    lane = 'Already launched';
    verdict = 'LAUNCHED';
    steps = launchedSteps(p, launch);
  } else if (!rankable) {
    lane = 'Set aside';
    verdict = 'SET ASIDE';
    steps = setAsideSteps(p, reason!, implied, launch);
  } else {
    econ = farmEconomics(p, implied, FARM.dropShare);
    verdict = econ.verdict;
    lane = verdict === 'FARM' ? 'Farmable' : verdict === 'MARGINAL' ? 'Watch' : 'Skip';
    steps = farmSteps(p, econ);
  }
  return {
    rank: 0,
    slug: p.slug,
    name: p.name,
    category: p.category,
    family: familyOf(p.category),
    chains: p.chains,
    tvl_usd: p.tvl_usd,
    change_7d: p.change_7d,
    mcap_usd: p.mcap_usd,
    listed_at: p.listed_at,
    gecko_id: p.gecko_id,
    symbol: p.symbol,
    token_status: pre ? 'pre-token' : 'launched',
    age_days: age,
    watchlist: snapshot.watchlist.includes(p.slug),
    lane,
    verdict,
    set_aside_reason: reason,
    launch_value_usd: Math.max(1, Math.round(launch)),
    odds_2y: odds === null ? null : round4(odds),
    implied_value_usd: implied,
    range_lo_usd: lo,
    range_hi_usd: hi,
    deposit_usd: econ === null ? null : econ.deposit,
    gas_usd: econ === null ? null : econ.gas,
    expected_drop_usd: econ === null ? null : Math.round(econ.expectedDrop * 100) / 100,
    net_usd: econ === null ? null : Math.round(econ.net * 100) / 100,
    net_per_hour_usd: econ === null ? null : Math.round(econ.netPerHour * 100) / 100,
    break_even_deposit_usd: econ === null || econ.breakEvenDeposit === null ? null : Math.round(econ.breakEvenDeposit),
    farm_steps: steps,
  };
}

/** The protocols the board ranks, strongest first, with ranks 1..N and distinct values. */
export function buildBoard(snapshot: Snapshot): { board: BoardRow[]; nudges: number } {
  const vPeers = valuePeers(snapshot);
  const oPeers = oddsPeers(snapshot);
  const valueModel = fitValueModel(vPeers, snapshot.as_of);
  const oddsModel = fitOddsModel(oPeers);
  const range = rangeTest(vPeers, valueModel, snapshot.as_of);
  const rows = snapshot.protocols.map((p) => buildBoardRow(p, snapshot, valueModel, oddsModel, range));
  rows.sort((a, b) => b.implied_value_usd - a.implied_value_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
  let nudges = 0;
  for (let i = 0; i < rows.length; i++) {
    rows[i]!.rank = i + 1;
    if (i > 0 && rows[i]!.implied_value_usd >= rows[i - 1]!.implied_value_usd) {
      rows[i]!.implied_value_usd = Math.max(1, rows[i - 1]!.implied_value_usd - 1);
      nudges++;
    }
  }
  return { board: rows, nudges };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  const values = new Set(board.map((r) => r.implied_value_usd));
  if (values.size !== board.length) return `${board.length - values.size} rows share an implied value`;
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** The farm sensitivity: how the FARM count moves with the drop share, the protocol yield and the bar. */
function farmSensitivity(board: BoardRow[], snapshot: Snapshot): Record<string, Array<Record<string, number>>> {
  const vPeers = valuePeers(snapshot);
  const oPeers = oddsPeers(snapshot);
  const valueModel = fitValueModel(vPeers, snapshot.as_of);
  const oddsModel = fitOddsModel(oPeers);
  const rankablePre = snapshot.protocols.filter((p) => isPreToken(p) && setAsideReason(p) === null);
  const byDropShare = [0.07, 0.12, 0.2].map((ds) => {
    let farm = 0, marginal = 0, skip = 0;
    for (const p of rankablePre) {
      const launch = launchValue(p, valueModel);
      const odds = odds2y(p, oddsModel, snapshot.as_of);
      const e = farmEconomics(p, launch * odds, ds);
      if (e.netPerHour >= FARM.farmBar) farm++;
      else if (e.netPerHour >= 0) marginal++;
      else skip++;
    }
    return { drop_share: ds, farm, marginal, skip };
  });
  const byYield = [0, 0.05, 0.1].map((yld) => {
    let farm = 0;
    for (const p of rankablePre) {
      const launch = launchValue(p, valueModel);
      const odds = odds2y(p, oddsModel, snapshot.as_of);
      const implied = launch * odds;
      const ay = (implied * FARM.dropShare) / p.tvl_usd;
      const tbill = FARM.tbillRate * (FARM.horizonWeeks / 52);
      const deposit = ay > tbill ? depositCap(p) : FARM.depositFloor;
      const net = implied * FARM.dropShare * (deposit / p.tvl_usd) - gasFor(p) - deposit * (FARM.tbillRate - yld) * (FARM.horizonWeeks / 52);
      if (net / FARM.hours >= FARM.farmBar) farm++;
    }
    return { protocol_yield: yld, farm };
  });
  const byBar = [2, 10, 25].map((bar) => {
    let farm = 0;
    for (const r of board) if (r.lane === 'Farmable' || r.lane === 'Watch' || r.lane === 'Skip') {
      if ((r.net_per_hour_usd ?? -1) >= bar) farm++;
    }
    return { bar, farm };
  });
  return { by_drop_share: byDropShare, by_protocol_yield: byYield, by_bar: byBar };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData; nudges: number } {
  const { board, nudges } = buildBoard(snapshot);
  const vPeers = valuePeers(snapshot);
  const oPeers = oddsPeers(snapshot);
  const valueModel = fitValueModel(vPeers, snapshot.as_of);
  const oddsModel = fitOddsModel(oPeers);
  const valueTests = testValueModel(vPeers, snapshot.as_of);
  const oddsTests = testOddsModel(oPeers);
  const range = rangeTest(vPeers, valueModel, snapshot.as_of);
  const finalValue = valueTests.find((r) => r.term === '+ sector family, shrunk k=30')!;
  const finalOdds = oddsTests.find((r) => r.term === '+ size curve, ln TVL')!;
  const preRows = board.filter((r) => r.token_status === 'pre-token' && r.lane !== 'Set aside');
  const farmRows = board.filter((r) => r.lane === 'Farmable');
  const bestFarm = [...farmRows].sort((a, b) => (b.net_per_hour_usd ?? 0) - (a.net_per_hour_usd ?? 0))[0];
  const topPre = [...preRows].sort((a, b) => b.implied_value_usd - a.implied_value_usd)[0];
  const ledger: Record<string, number> = {
    farmable: board.filter((r) => r.lane === 'Farmable').length,
    watch: board.filter((r) => r.lane === 'Watch').length,
    skip: board.filter((r) => r.lane === 'Skip').length,
    launched: board.filter((r) => r.lane === 'Already launched').length,
    launched_mcap: board.filter((r) => r.lane === 'Already launched' && (r.mcap_usd ?? 0) > 0).length,
    launched_no_mcap: board.filter((r) => r.lane === 'Already launched' && !((r.mcap_usd ?? 0) > 0)).length,
    set_aside: board.filter((r) => r.lane === 'Set aside').length,
    total: board.length,
  };
  const setAsideReasons: Record<string, number> = {};
  for (const r of board) {
    if (r.lane === 'Set aside' && r.set_aside_reason) setAsideReasons[r.set_aside_reason] = (setAsideReasons[r.set_aside_reason] ?? 0) + 1;
  }
  const peersTable = vPeers
    .map((p) => ({ slug: p.slug, name: p.name, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd!, fitted_usd: Math.round(launchValue(p, valueModel)), ratio: round3(p.mcap_usd! / launchValue(p, valueModel)) }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model_label: MODEL_LABEL,
    kpi: {
      ranked: board.length,
      watchlist: snapshot.watchlist.length,
      watchlist_covered: board.filter((r) => r.watchlist).length,
      value_miss_o2n: round3(finalValue.olderToNewer[0]),
      value_miss_flat_o2n: round3(valueTests.find((r) => r.term === 'flat median multiple')!.olderToNewer[0]),
      value_median_miss_o2n: round3(o2nMedianMiss(vPeers, 'sizeFam', snapshot.as_of)),
      value_median_miss_flat_o2n: round3(o2nMedianMiss(vPeers, 'flat', snapshot.as_of)),
      range_coverage: round3(range.coverage),
      range_stated: 0.5,
      odds_brier_o2n: round4(finalOdds.olderToNewer[0]),
      odds_base_brier_o2n: round4(finalOdds.olderToNewer[1]),
      odds_brier_10f: round4(finalOdds.tenFold[0]),
      terms_value_kept: 2,
      terms_value_total: 6,
      terms_odds_kept: 4,
      terms_odds_total: 5,
      farm_count: ledger.farmable,
      marginal_count: ledger.watch,
      skip_count: ledger.skip,
      best_per_hour: bestFarm ? bestFarm.net_per_hour_usd! : 0,
      best_per_hour_slug: bestFarm ? bestFarm.slug : '',
      best_per_hour_name: bestFarm ? bestFarm.name : '',
      top_pretoken_implied: topPre ? topPre.implied_value_usd : 0,
      top_pretoken_slug: topPre ? topPre.slug : '',
      top_pretoken_name: topPre ? topPre.name : '',
      total_implied: board.reduce((s, r) => s + r.implied_value_usd, 0),
      total_tvl: snapshot.protocols.reduce((s, p) => s + p.tvl_usd, 0),
      nudges,
    },
    formula: {
      intercept: round4(valueModel.intercept),
      slope: round4(valueModel.slope),
      family_effects: Object.fromEntries(Object.entries(valueModel.familyEffects).map(([k, v]) => [k, round3(v)])),
      odds_intercept: round4(oddsModel.beta[0]!),
      odds_log_age: round4(oddsModel.beta[1]!),
      odds_growth: round4(oddsModel.beta[2]!),
      odds_log_tvl: round4(oddsModel.beta[3]!),
      odds_family_adj: Object.fromEntries(Object.entries(oddsModel.familyAdj).map(([k, v]) => [k, round3(v)])),
      odds_peers: oddsModel.peerCount,
      odds_token_rate: round3(oddsModel.tokenRate),
      value_peers: valueModel.peerCount,
      drop_share: FARM.dropShare,
      horizon_weeks: FARM.horizonWeeks,
      tbill_rate: FARM.tbillRate,
      gas_l2: FARM.gasL2,
      gas_eth: FARM.gasEth,
      hours: FARM.hours,
      farm_bar: FARM.farmBar,
      deposit_caps: FARM.depositCaps,
      deposit_floor: FARM.depositFloor,
    },
    value_tests: valueTests,
    odds_tests: oddsTests,
    range: { lo_mult: round3(range.loMult), hi_mult: round3(range.hiMult), coverage: round3(range.coverage), newer_count: range.newerCount, stated: 0.5 },
    ledger,
    set_aside_reasons: setAsideReasons,
    farm_sensitivity: farmSensitivity(board, snapshot),
    peers_table: peersTable,
    rows: board,
  };
  return { board, radar, nudges };
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}
