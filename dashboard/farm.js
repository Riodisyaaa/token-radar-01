// farm.js — the farm-plan generator. Pure function, no DOM, no network.
// main.ts imports this same file to build board.json, so the plans the
// dashboard shows are byte-identical to the plans the board carries.
// Every step is built from the snapshot's own fields: name, category,
// chains, TVL, 7-day change and months listed. Nothing is hardcoded by
// protocol name: the same code writes the plan for any protocol the
// snapshot hands it, including ones that do not exist yet.

const GAS_USD = {
  Ethereum: 3.5, Base: 0.08, Arbitrum: 0.15, Optimism: 0.12,
  'BNB Chain': 0.25, BSC: 0.25, Solana: 0.01, Polygon: 0.05,
  Avalanche: 0.3, Unichain: 0.08, Berachain: 0.05, Monad: 0.02,
  Plasma: 0.05, Sonic: 0.05, HyperEVM: 0.05, Sei: 0.05,
  Gnosis: 0.1, Linea: 0.1, Scroll: 0.1, zkSync: 0.1, Mode: 0.05,
  Fraxtal: 0.05, Ink: 0.05, Sui: 0.01, Aptos: 0.01, Near: 0.01,
};

function gas(chain) {
  return GAS_USD[chain] !== undefined ? GAS_USD[chain] : 0.5;
}

function money(n) {
  return '$' + n.toFixed(n < 1 ? 2 : 0);
}

// The core farming action, phrased for the protocol's own category.
function coreAction(p, amount, chain) {
  const n = p.name;
  const c = p.category || 'DeFi';
  switch (c) {
    case 'Lending':
      return `Supply ${money(amount)} of USDC to ${n} on ${chain}, then borrow ${money(Math.round(amount * 0.4))} against it and repay it a week later, so the position shows both sides of the book.`;
    case 'Dexs':
      return `Swap ${money(Math.round(amount / 2))} of USDC for the pool's other asset on ${n} (${chain}), then add ${money(amount)} of liquidity to its largest pool and hold the LP position.`;
    case 'Yield':
    case 'Yield Aggregator':
      return `Deposit ${money(amount)} of USDC into ${n}'s highest-TVL vault on ${chain} and leave it earning for at least 30 days, compounding the yield back in weekly.`;
    case 'Risk Curators':
    case 'Onchain Capital Allocator':
      return `Allocate ${money(amount)} of USDC to a curator vault on ${n} (${chain}), picking the vault with the most TVL, and keep the allocation untouched for 30 days.`;
    case 'RWA':
      return `Buy or mint ${money(amount)} of ${n}'s tokenized asset on ${chain} and hold it in the wallet you farm from, so the holding is visible on-chain.`;
    case 'Restaking':
    case 'Liquid Restaking':
      return `Restake ${money(amount)} of ETH or a liquid staking token through ${n} on ${chain}, then delegate the position to an operator and leave it staked.`;
    case 'Liquid Staking':
      return `Stake ${money(amount)} of ETH with ${n} on ${chain} and hold the liquid staking receipt in your farming wallet instead of selling it.`;
    case 'Derivatives':
    case 'Basis Trading':
      return `Open a ${money(amount)} hedged position on ${n} (${chain}) — long spot, short perps — and keep it open for two weeks, closing only to re-hedge.`;
    case 'CDP':
      return `Lock ${money(amount)} of collateral in ${n} on ${chain} and mint ${money(Math.round(amount * 0.5))} of its stablecoin against it, keeping the ratio above 200%.`;
    case 'Payments':
      return `Route ${money(amount)} of real payments through ${n} on ${chain} over two weeks — a few transfers a week, not one lump — so the volume is spread out.`;
    case 'Chain':
      return `Bridge ${money(amount)} of USDC onto ${n} and use two of its native apps (a swap and a lend or stake) with ${money(Math.round(amount / 2))} each.`;
    case 'Insurance':
      return `Buy ${money(amount)} of cover from ${n} on ${chain} for a position you actually hold, and keep the policy live for at least 30 days.`;
    case 'Staking Pool':
      return `Stake ${money(amount)} in ${n}'s pool on ${chain} and leave the stake compounding for 30 days, claiming rewards only once a week.`;
    case 'Bridge':
    case 'Canonical Bridge':
      return `Bridge ${money(amount)} of USDC through ${n} to ${chain} in three separate transfers across a week, then use the funds on the destination chain.`;
    case 'CEX':
      return `Deposit ${money(amount)} of USDC to ${n}, make a few spot trades across a week, and withdraw half back to your own wallet.`;
    default:
      return `Deposit ${money(amount)} into ${n} on ${chain} and use its main product with the full amount, keeping the position open for at least 30 days.`;
  }
}

function fmtPct(x) {
  return (x >= 0 ? '+' : '') + x.toFixed(1) + '%';
}

// Build the 5-step farm plan for one protocol row.
// p: { name, category, chains[], tvl_usd, change_7d, age_months }
export function farmSteps(p) {
  const chain1 = (p.chains && p.chains[0]) || 'Ethereum';
  const chain2 = (p.chains && p.chains[1]) || null;
  const g1 = gas(chain1);
  const g2 = chain2 ? gas(chain2) : g1;
  const amount = p.tvl_usd >= 1000000000 ? 500 : p.tvl_usd >= 100000000 ? 250 : 100;
  const growth = p.change_7d === null || p.change_7d === undefined ? null : p.change_7d;
  const age = p.age_months === null || p.age_months === undefined ? null : p.age_months;
  const growthNote = growth === null ? '' : growth > 5
    ? ` TVL is up ${fmtPct(growth)} in 7 days, so size in while the flow is with you.`
    : growth < -5
      ? ` TVL is down ${fmtPct(growth)} in 7 days, so start half-size and add the rest next week.`
      : '';
  const ageNote = age === null ? '' : ` It has run ${age} month${age === 1 ? '' : 's'} with no token recorded, so a long open position is what the radar is paying for.`;

  const steps = [];
  steps.push(
    `Set up a fresh wallet and fund it with ${money(amount + 50)} of USDC on ${chain1} (bridge fee about $1–$3, 10–20 minutes), keeping ${money(Math.max(5, g1 * 2))} aside for gas; never farm from an exchange wallet.`
  );
  steps.push(
    coreAction(p, amount, chain1) +
    ` Gas about ${money(g1)} on ${chain1}; the first deposit takes 10–15 minutes.${growthNote}`
  );
  if (chain2) {
    steps.push(
      `Spread the footprint: repeat a ${money(Math.round(amount / 2))} position on ${chain2} as well, another 10 minutes and about ${money(g2)} gas, so your activity spans two chains the protocol tracks.`
    );
  } else {
    steps.push(
      `Split the position: keep half deposited and put the other ${money(Math.round(amount / 2))} into the protocol's second-largest pool or vault on ${chain1}, 10 minutes and about ${money(g1)} gas, so two surfaces record you.`
    );
  }
  steps.push(
    `Stay active: return every 7–14 days to top up, re-stake rewards or vote, 15 minutes a visit and about ${money(g1)} gas each time; keep the position open at least 30 days so snapshots catch it.${ageNote}`
  );
  steps.push(
    `Track and exit: check the protocol's points or eligibility page weekly (5 minutes); when a token is announced, claim in the first week — claiming costs about ${money(g1)} gas and withdrawing takes 10–30 minutes.`
  );
  return steps;
}
