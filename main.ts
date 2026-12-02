// Token launch radar: token-radar-01 entry (Node 22, standard library only).
//
// Reads the sealed DefiLlama snapshot, finds the protocols that record no token
// and are not a wrapped / staked / bridged product of a token that already trades,
// ranks them by an implied launch value derived from the snapshot's own figures
// (TVL, seven-day growth, days listed with no token), writes the ranked board to
// /output/board.json, the dashboard's data to /output/data.js, copies dashboard/
// and screenshots/ to /output, and writes /output/dossier.json with the vendored
// make.fun library.
//
// Value model (all inputs come from the snapshot, no name list anywhere):
//   implied = TVL x multiple
//   multiple = 0.50 x growth x age x size, clamped to [0.12, 2.40]
//     growth = 1 + clamp(change_7d, -50, +100) / 100        (momentum)
//     age    = 1 + 0.15 x min(days listed, 1095) / 365        (pent-up launch value)
//     size   = 1 + 0.20 x (1 - log position of TVL in the field)  (early-stage upside)
// A protocol that records no token is never said to have none: the snapshot is
// DefiLlama's record, not proof.
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

// ---------------------------------------------------------------- snapshot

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

/** --name <value> out of the arguments, or the fallback. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = JSON.parse(readFileSync(inputFile, 'utf8')) as Snapshot;
const asOf = new Date(`${snapshot.as_of}T00:00:00Z`).getTime();
const watchSet = new Set(snapshot.watchlist);

// ---------------------------------------------------------------- candidates

const EXCLUDED_CATEGORIES = new Set([
  'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX',
]);
const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;

/** True when the protocol records no token and is not a wrapped / staked / bridged product. */
function isPreToken(p: Protocol): boolean {
  if (p.gecko_id !== null || p.symbol !== null) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSION_SUFFIX.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

function daysListed(p: Protocol): number {
  if (p.listed_at === null) return 270; // unreported: mid-field fallback, stated in the board
  const listed = new Date(`${p.listed_at}T00:00:00Z`).getTime();
  const days = Math.floor((asOf - listed) / 86_400_000);
  return days < 0 ? 0 : days;
}

// ---------------------------------------------------------------- value model

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

interface Scored {
  p: Protocol;
  days: number;
  growthMult: number;
  ageMult: number;
  sizeMult: number;
  multiple: number;
  implied: number;
  onWatchlist: boolean;
}

function scoreField(cands: Protocol[]): Scored[] {
  const tvls = cands.map((p) => p.tvl_usd);
  const logMin = Math.log(Math.max(1, Math.min(...tvls)));
  const logMax = Math.log(Math.max(1, Math.max(...tvls)));
  const span = Math.max(1e-9, logMax - logMin);
  const scored = cands.map((p) => {
    const days = daysListed(p);
    const momentum = clamp(p.change_7d ?? 0, -50, 100);
    const growthMult = 1 + momentum / 100;
    const ageMult = 1 + 0.15 * (Math.min(days, 1095) / 365);
    const sizeMult = 1 + 0.2 * (1 - (Math.log(Math.max(1, p.tvl_usd)) - logMin) / span);
    const multiple = clamp(0.5 * growthMult * ageMult * sizeMult, 0.12, 2.4);
    return {
      p, days, growthMult, ageMult, sizeMult, multiple,
      implied: Math.round(p.tvl_usd * multiple),
      onWatchlist: watchSet.has(p.slug),
    };
  });
  scored.sort((a, b) =>
    b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));
  // Ranks must be 1..N with implied value never rising: force a strict decrease
  // where rounding tied two neighbours (a $1 step is far below any real gap).
  for (let i = 1; i < scored.length; i++) {
    if (scored[i]!.implied >= scored[i - 1]!.implied) scored[i]!.implied = scored[i - 1]!.implied - 1;
  }
  return scored;
}

// ---------------------------------------------------------------- farm plans

const GAS: Record<string, string> = {
  Ethereum: 'about $3-12 of gas per transaction on Ethereum mainnet',
  Solana: 'a few cents of gas per transaction on Solana',
  Base: 'a few cents of gas per transaction on Base',
  Arbitrum: 'well under $1 of gas per transaction on Arbitrum',
  Optimism: 'well under $1 of gas per transaction on Optimism',
  BSC: 'a few cents of gas per transaction on BNB Chain',
  Polygon: 'a few cents of gas per transaction on Polygon',
  Avalanche: 'a few cents of gas per transaction on Avalanche',
};

function gasNote(chain: string): string {
  return GAS[chain] ?? `only a small gas fee per transaction on ${chain}`;
}

/** The core on-protocol action, by category family. */
function coreAction(p: Protocol): string {
  const cat = p.category ?? '';
  const chain = p.chains[0] ?? 'its main chain';
  if (/Lending|CDP|Collateral/.test(cat)) {
    return `Supply assets and borrow against them on ${p.name}: deposit $500-$2,000 of collateral on ${chain}, borrow 30-50% of its value, and keep the loan health factor above 1.5 so a price dip never liquidates you.`;
  }
  if (/Dexs|Derivatives|Basis Trading/.test(cat)) {
    return `Trade on ${p.name} on ${chain}: run $100-$300 of swaps or perpetual trades a week across at least 4 separate weeks, keeping each trade above $50 so the activity reads as real usage rather than dust.`;
  }
  if (/Yield|Farm|Liquidity Manager|Yield Aggregator/.test(cat)) {
    return `Deposit into ${p.name}'s vaults on ${chain}: place $500-$2,000 in its highest-TVL vault, leave it earning for at least 4 weeks, and compound or top it up once a week.`;
  }
  if (/RWA|Onchain Capital|Risk Curators|CeDeFi/.test(cat)) {
    return `Allocate to ${p.name} on ${chain}: deposit $500-$2,000 into its flagship vault or fund, hold the position for at least 6 weeks, and reinvest any yield it pays out instead of withdrawing it.`;
  }
  if (/Stablecoin|Anchor BTC|Decentralized BTC/.test(cat)) {
    return `Mint or hold ${p.name}'s asset on ${chain}: mint $300-$1,000 of it against collateral or buy it outright, hold it for at least 4 weeks, and use it in one of the protocol's partner pools.`;
  }
  if (/Bridge|Cross Chain/.test(cat)) {
    return `Bridge through ${p.name} on ${chain}: move $200-$1,000 across chains at least once a week for 4 weeks, varying the destination chain each time so the route history looks organic.`;
  }
  if (/Prediction|OTC|Governance|Payments|Insurance|Indexes|Staking Pool|Chain/.test(cat)) {
    return `Use ${p.name} on ${chain} every week for a month: place $100-$500 per session into its core product, complete at least 4 sessions, and keep the funds in the protocol between sessions.`;
  }
  return `Use ${p.name}'s core product on ${chain}: commit $300-$1,000, transact at least once a week for 4 weeks, and keep a live position open the whole time.`;
}

function positionSize(tvl: number): string {
  if (tvl >= 500_000_000) return '$1,000-$5,000';
  if (tvl >= 100_000_000) return '$500-$2,000';
  return '$200-$1,000';
}

function farmSteps(s: Scored): string[] {
  const p = s.p;
  const chain = p.chains[0] ?? 'its main chain';
  const chains = p.chains.length > 1 ? `${p.chains.slice(0, 3).join(', ')}${p.chains.length > 3 ? ` and ${p.chains.length - 3} more` : ''}` : chain;
  const size = positionSize(p.tvl_usd);
  const steps = [
    `Set up a fresh wallet for ${p.name} and fund it with ${size} on ${chains}; bridging takes 5-20 minutes and costs ${gasNote(chain)}, so arrive with gas already in the wallet.`,
    coreAction(p),
    `Come back weekly for at least 6 weeks: repeat the core action once a week, about 15-30 minutes per session, and keep a position open between visits so the protocol records sustained use, not a one-off deposit.`,
    `Track the program: check ${p.name}'s points or quests page every week, finish any listed quests, and screenshot your position and points balance weekly so you can prove eligibility if a snapshot is ever disputed.`,
    `Manage the risk: never put in more than you can lose, cap this farm at ${size}, watch ${p.name}'s TVL and announcements weekly, and unwind in stages over 2-3 days if TVL falls sharply or the team goes quiet.`,
  ];
  return steps;
}

// ---------------------------------------------------------------- build

const candidates = snapshot.protocols.filter(isPreToken);
const missing = snapshot.watchlist.filter((w) => !candidates.some((p) => p.slug === w));
if (missing.length > 0) {
  process.stderr.write(`token radar: watchlist slugs missing from candidates: ${missing.join(', ')}\n`);
  process.exit(1);
}
const scored = scoreField(candidates);

// TVL rank among candidates, for the dashboard's "why it ranks here" line.
const byTvl = [...candidates].sort((a, b) => b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : 1));
const tvlRank = new Map(byTvl.map((p, i) => [p.slug, i + 1]));

const rows = scored.map((s, i) => ({
  slug: s.p.slug,
  name: s.p.name,
  rank: i + 1,
  implied_value_usd: s.implied,
  farm_steps: farmSteps(s),
  category: s.p.category,
  chains: s.p.chains,
  tvl_usd: s.p.tvl_usd,
  tvl_rank: tvlRank.get(s.p.slug),
  change_7d: s.p.change_7d,
  listed_at: s.p.listed_at,
  age_days: s.days,
  multiple: Math.round(s.multiple * 1000) / 1000,
  growth_mult: Math.round(s.growthMult * 1000) / 1000,
  age_mult: Math.round(s.ageMult * 1000) / 1000,
  size_mult: Math.round(s.sizeMult * 1000) / 1000,
  on_watchlist: s.onWatchlist,
}));

const live = snapshot.protocols
  .filter((p) => p.gecko_id !== null || p.symbol !== null)
  .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0))
  .slice(0, 60)
  .map((p) => ({
    slug: p.slug, name: p.name, symbol: p.symbol, category: p.category,
    tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d,
  }));

const radar = {
  meta: {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    protocols_total: snapshot.protocols.length,
    pre_token_total: candidates.length,
    watchlist_total: snapshot.watchlist.length,
    rows: rows.length,
    model: 'implied = TVL x multiple; multiple = 0.50 x growth x age x size, clamped [0.12, 2.40]. growth from 7-day TVL change (clamped -50%..+100%), age from days listed with no token (capped 3y), size from log TVL position in the field.',
    note: 'Records no token means DefiLlama records none: it is not proof the protocol has none. Implied value is this entry\'s own claim, never a prediction that a token will launch.',
  },
  rows,
  live,
};

// ---------------------------------------------------------------- write out

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows })}\n`);
writeFileSync(join(out, 'data.js'), `window.RADAR = ${JSON.stringify(radar)};\n`);

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(`token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, the board, a detail view and a filtered view\n`);
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(join(out, 'dossier.json'), buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ${rows.length} rows scored\n` +
    `token radar: top 3: ${rows.slice(0, 3).map((r) => `${r.rank}. ${r.name} $${r.implied_value_usd.toLocaleString('en-US')}`).join(', ')}\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')}, ${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
