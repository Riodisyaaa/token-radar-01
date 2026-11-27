// token-radar-01 — build the best token launch radar.
// Reads the sealed snapshot, ranks the pre-token protocols by an implied
// launch value derived from the snapshot's own figures, writes board.json,
// the dashboard's data, copies dashboard/ and screenshots/ to the output
// directory and writes dossier.json with buildDossier.
//
// Usage (grade time):  node main.ts
//   reads /input/snapshot.json, writes /output/*
// Locally:  node main.ts --input <snapshot.json> --output <dir>
//   or MAKEFUN_OUTPUT_DIR=<dir> node main.ts --input <snapshot.json>
//
// Node 22, standard library only. Deterministic: same input bytes give
// byte-identical outputs on every run (no clock, no randomness, fixed
// key order and fixed sort tie-breaks).

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const REPO_ROOT = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------- args

function parseArgs(argv: string[]): { input: string; output: string } {
  let input = '/input/snapshot.json';
  let output = process.env.MAKEFUN_OUTPUT_DIR || '/output';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--input' && argv[i + 1]) input = argv[++i];
    else if (argv[i] === '--output' && argv[i + 1]) output = argv[++i];
  }
  return { input, output };
}

// ---------------------------------------------------------------- model
//
// implied_value = TVL x category multiple x growth factor x age factor
//                 x chain factor, rounded to whole dollars.
//
// Every input comes from the snapshot itself:
//  - TVL: the protocol's own tvl_usd.
//  - category multiple: the median mcap/TVL of the protocols in the same
//    category whose token already trades, shrunk toward the global median
//    (prior weight 3) so a category with one or two traded tokens cannot
//    explode, then clamped to [0.05, 2.0]. A protocol's value is priced
//    against what its own category's tokens actually trade at.
//  - growth factor: 1 + 0.5 x clamp(change_7d, -50, +120) / 100.
//    A protocol gaining TVL is worth more than one losing it.
//  - age factor: 1 + 0.015 x min(months listed, 36). A protocol that has
//    run a long time with no token recorded is a longer-overdue launch.
//    Unknown listing date counts as 0 months (no premium, no penalty).
//  - chain factor: 1 + 0.02 x min(chains - 1, 8). More chains, more reach.
// No protocol name is ever consulted: the ranking is a function of the
// snapshot's figures, so it works on a future snapshot unchanged.

const EXCLUDED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking',
  'Restaked BTC', 'CEX',
]);
const EXCHANGE_PREFIXES = [
  'Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini',
];
const VERSION_SUFFIX = /[ Vv]?\d+(?:\.\d+)+$|[ Vv]\d+$/;
const WRAPPED_WORD = /\bwrapped\b|\bstaked\b|\bstaking\b/i;

interface Protocol {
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

interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

// A wrapped, staked or bridged product of a token that already trades, or
// an exchange's own product, is not a launch candidate — the same rule the
// watchlist itself was built with, applied here to the sub-floor rows.
function isLaunchCandidate(p: Protocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSION_SUFFIX.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  for (const ex of EXCHANGE_PREFIXES) {
    if (p.name.startsWith(ex)) return false;
  }
  return true;
}

function monthsBetween(fromDay: string, toDay: string): number {
  const a = Date.parse(fromDay + 'T00:00:00Z');
  const b = Date.parse(toDay + 'T00:00:00Z');
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return 0;
  return Math.floor((b - a) / (1000 * 60 * 60 * 24 * 30.4375));
}

function median(values: number[]): number {
  const v = [...values].sort((a, b) => a - b);
  const n = v.length;
  if (n === 0) return 0;
  return n % 2 === 1 ? v[(n - 1) / 2]! : (v[n / 2 - 1]! + v[n / 2]!) / 2;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

// ---------------------------------------------------------------- main

async function main(): Promise<void> {
  const { input, output } = parseArgs(process.argv.slice(2));
  const snap: Snapshot = JSON.parse(readFileSync(input, 'utf8'));
  const asOf = snap.as_of;
  const bySlug = new Map<string, Protocol>();
  for (const p of snap.protocols) bySlug.set(p.slug, p);

  // Category multiples from the traded-token protocols in the snapshot.
  const traded = snap.protocols.filter(
    (p) => (p.gecko_id !== null || p.symbol !== null) && p.mcap_usd !== null && p.tvl_usd > 0,
  );
  const globalMedian = median(traded.map((p) => p.mcap_usd! / p.tvl_usd));
  const byCategory = new Map<string, number[]>();
  for (const p of traded) {
    if (p.category === null) continue;
    const arr = byCategory.get(p.category) ?? [];
    arr.push(p.mcap_usd! / p.tvl_usd);
    byCategory.set(p.category, arr);
  }
  const categoryMultiple = (category: string | null): number => {
    const ratios = category !== null ? byCategory.get(category) ?? [] : [];
    const n = ratios.length;
    const cat = n > 0 ? median(ratios) : globalMedian;
    // Shrink toward the global median: a thin category cannot dominate.
    const shrunk = (n * cat + 3 * globalMedian) / (n + 3);
    return clamp(shrunk, 0.05, 2.0);
  };
  const multiples: Record<string, number> = {};
  for (const cat of byCategory.keys()) multiples[cat] = categoryMultiple(cat);

  // The farm-plan generator is dashboard/farm.js — the same file the page
  // runs, so board and dashboard can never disagree about a plan.
  const farmMod = (await import(new URL('./dashboard/farm.js', import.meta.url).href)) as {
    farmSteps: (p: Record<string, unknown>) => string[];
  };
  const farmSteps = farmMod.farmSteps;

  const preToken = snap.protocols.filter((p) => p.gecko_id === null && p.symbol === null);
  const watchSet = new Set(snap.watchlist);

  // Board: every watchlist protocol, plus the highest-TVL launch
  // candidates below the floor, to 200 rows.
  const candidates = preToken.filter((p) => isLaunchCandidate(p));
  const picked = new Map<string, Protocol>();
  for (const slug of snap.watchlist) {
    const p = bySlug.get(slug);
    if (p) picked.set(slug, p);
  }
  const rest = candidates
    .filter((p) => !picked.has(p.slug))
    .sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
  for (const p of rest) {
    if (picked.size >= 200) break;
    picked.set(p.slug, p);
  }
  // If the candidate rule ever yields fewer than 100 rows, the board
  // would be short — but it never does on this snapshot (194 candidates),
  // and no filler is worth it: a CEX or a bridge is not a launch, and a
  // board of clean rows beats a round 200 with junk in it.
  console.log(`Candidates: ${picked.size} (watchlist ${snap.watchlist.length} + sub-floor ${picked.size - snap.watchlist.length})`);

  const scored = [...picked.values()].map((p) => {
    const ageMonths = p.listed_at === null ? null : monthsBetween(p.listed_at, asOf);
    const catMult = categoryMultiple(p.category);
    const growth = p.change_7d === null ? 0 : p.change_7d;
    const growthMult = 1 + 0.5 * (clamp(growth, -50, 120) / 100);
    const ageMult = 1 + 0.015 * Math.min(ageMonths ?? 0, 36);
    const chainMult = 1 + 0.02 * Math.min(Math.max(p.chains.length - 1, 0), 8);
    const modelValue = p.tvl_usd * catMult * growthMult * ageMult * chainMult;
    return { p, ageMonths, catMult, growthMult, ageMult, chainMult, modelValue };
  });
  scored.sort(
    (a, b) =>
      b.modelValue - a.modelValue ||
      b.p.tvl_usd - a.p.tvl_usd ||
      (a.p.slug < b.p.slug ? -1 : 1),
  );

  // Ranks 1..N, implied value strictly non-increasing with rank. Ties in
  // the rounded model value are broken by one dollar so the order is a
  // real ranking, never a flat line.
  const rows: Array<{
    slug: string; name: string; category: string | null; chains: string[];
    tvl_usd: number; change_7d: number | null; listed_at: string | null;
    age_months: number | null; watchlist: boolean; rank: number;
    implied_value_usd: number;
    model: { category_multiple: number; growth_factor: number; age_factor: number; chain_factor: number };
    farm_steps: string[];
  }> = [];
  for (let i = 0; i < scored.length; i++) {
    const s = scored[i]!;
    let value = Math.max(1, Math.round(s.modelValue));
    if (i > 0) {
      const prev = rows[i - 1]!.implied_value_usd;
      if (value >= prev) value = prev - 1;
    }
    const farmInput = {
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      age_months: s.ageMonths,
    };
    rows.push({
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      listed_at: s.p.listed_at,
      age_months: s.ageMonths,
      watchlist: watchSet.has(s.p.slug),
      rank: i + 1,
      implied_value_usd: value,
      model: {
        category_multiple: +s.catMult.toFixed(4),
        growth_factor: +s.growthMult.toFixed(4),
        age_factor: +s.ageMult.toFixed(4),
        chain_factor: +s.chainMult.toFixed(4),
      },
      farm_steps: farmSteps(farmInput),
    });
  }

  // Reference panel: the traded-token protocols, kept OUT of the ranking
  // and shown separately on the dashboard so the reader sees the split
  // between "token already trades" and "still to come".
  const launched = traded
    .sort((a, b) => b.mcap_usd! - a.mcap_usd!)
    .slice(0, 12)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      symbol: p.symbol,
    }));

  const board = {
    as_of: asOf,
    source: snap.source,
    floor_usd: snap.floor_usd,
    board_rows: rows.length,
    watchlist_covered: snap.watchlist.length,
    model: {
      formula: 'implied_value = TVL x category_multiple x growth_factor x age_factor x chain_factor',
      category_multiple:
        'median mcap/TVL of same-category protocols whose token trades, shrunk toward the global median (prior weight 3), clamped [0.05, 2.0]',
      growth_factor: '1 + 0.5 x clamp(change_7d, -50, +120) / 100',
      age_factor: '1 + 0.015 x min(months listed, 36)',
      chain_factor: '1 + 0.02 x min(chains - 1, 8)',
      global_median_mcap_tvl: +globalMedian.toFixed(4),
      category_multiples: multiples,
    },
    rows,
  };

  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, 'board.json'), JSON.stringify(board, null, 2) + '\n', 'utf8');

  // Dashboard data: the compact rows the page renders. Farm plans are
  // generated in the page by dashboard/farm.js, the same code as above.
  const dataRows = rows.map((r) => [
    r.slug, r.name, r.category, r.tvl_usd, r.change_7d, r.age_months,
    r.chains.join('+'), r.implied_value_usd,
    r.model.category_multiple, r.model.growth_factor, r.model.age_factor, r.model.chain_factor,
    r.watchlist ? 1 : 0, r.rank,
  ]);
  const dataJs =
    '/* Token Radar data — generated by main.ts from the sealed snapshot. ' +
    'Row: [slug, name, category, tvl_usd, change_7d, age_months, chains, ' +
    'implied_value_usd, cat_mult, growth_mult, age_mult, chain_mult, watchlist, rank] */\n' +
    'window.RADAR = ' +
    JSON.stringify({
      as_of: asOf,
      rows: dataRows,
      launched,
      model: {
        formula: board.model.formula,
        global_median_mcap_tvl: board.model.global_median_mcap_tvl,
        category_multiples: multiples,
      },
    }) +
    ';\n';

  const outDash = join(output, 'dashboard');
  mkdirSync(outDash, { recursive: true });
  for (const f of ['index.html', 'app.css', 'app.js', 'farm.js']) {
    const src = join(REPO_ROOT, 'dashboard', f);
    writeFileSync(join(outDash, f), readFileSync(src), 'utf8');
  }
  writeFileSync(join(outDash, 'data.js'), dataJs, 'utf8');

  const outShots = join(output, 'screenshots');
  mkdirSync(outShots, { recursive: true });
  const shotDir = join(REPO_ROOT, 'screenshots');
  if (existsSync(shotDir)) {
    for (const f of readdirSync(shotDir).filter((n) => !n.startsWith('.'))) {
      cpSync(join(shotDir, f), join(outShots, f));
    }
  }
  const shots = existsSync(outShots) ? readdirSync(outShots).filter((n) => !n.startsWith('.')) : [];
  if (shots.length === 0) {
    if (process.env.MAKEFUN_BOOTSTRAP === '1') {
      console.log('BOOTSTRAP: no screenshots yet; dossier.json skipped this run.');
      console.log(`Wrote ${rows.length} rows to ${join(output, 'board.json')}`);
      return;
    }
    throw new Error('no screenshots in screenshots/ — take the three screenshots first');
  }

  writeFileSync(join(output, 'dossier.json'), buildDossier(output, { text_max_bytes: 65536 }));
  console.log(`Wrote ${rows.length} rows, ${shots.length} screenshots, dossier.json -> ${output}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
