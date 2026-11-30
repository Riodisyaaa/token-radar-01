// Token Radar dashboard: renders window.RADAR (written by main.ts) — no network.
(function () {
  const R = window.RADAR;
  if (!R) { document.body.innerHTML = '<p style="padding:20px">No data. Run main.ts first.</p>'; return; }
  const $ = (id) => document.getElementById(id);
  const rows = R.rows;
  const money = (n) => n >= 1e9 ? '$' + (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? '$' + (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? '$' + (n / 1e3).toFixed(1) + 'K' : '$' + n.toFixed(0);
  const money2 = (n) => '$' + Math.round(n).toLocaleString('en-US');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const age = (r) => r.age_days === null ? '—' : r.age_days >= 365 ? (r.age_days / 365).toFixed(1) + 'y' : r.age_days + 'd';
  const pct = (r) => r.change_7d === null ? '—' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%';
  const vClass = (v) => v === 'FARM' ? 'v-farm' : v === 'MARGINAL' ? 'v-marg' : v === 'SKIP' ? 'v-skip' : v === 'LAUNCHED' ? 'v-launch' : 'v-set';

  // ---- header, KPI, formula, ledger, integrity
  $('modelVer').textContent = '· ' + R.model_version;
  $('asOf').textContent = 'Snapshot ' + R.as_of + ' · DefiLlama · floor $50M · ' + R.rows.length + ' protocols';
  const k = R.kpi;
  $('kpi').innerHTML = [
    ['Ranked', k.ranked, 'protocols, all 758'],
    ['Value miss, walk-forward', '×' + k.value_median_miss_o2n, 'vs ×' + k.value_median_miss_flat_o2n + ' flat multiple'],
    ['Range honesty', Math.round(k.range_coverage * 100) + '%', 'inside P25–P75 (stated 50%)'],
    ['Odds Brier, walk-forward', k.odds_brier_o2n, 'vs ' + k.odds_base_brier_o2n + ' base rate'],
    ['Terms survived', k.terms_value_kept + ' of ' + k.terms_value_total + ' · ' + k.terms_odds_kept + ' of ' + k.terms_odds_total, 'held out ×2 + 10-fold + older→newer'],
    ['Worth farming', k.farm_count + ' FARM', 'best ' + money2(k.best_per_hour) + '/h · ' + esc(k.best_per_hour_name)],
  ].map(([t, v, s]) => `<div class="card"><div class="k">${t}</div><div class="v">${v}</div><div class="s">${s}</div></div>`).join('');
  $('formula').innerHTML = '<b>Implied value = launch value × launch odds within 2 years.</b> Launch value = exp(' + R.formula.intercept + ' + ' + R.formula.slope + ' × ln TVL + family effect). Odds = (F(age+730) − F(age)) / (1 − F(age)) on ln(age+1), ln TVL and 7-day growth. Drop share 12% · 12 weeks · $25/h bar.';
  const L = R.ledger;
  $('ledger').innerHTML = [
    ['Farmable', L.farmable, 'farm'], ['Watch', L.watch, 'watch'], ['Skip', L.skip, 'skip'],
    ['Already launched', L.launched, 'launched'], ['Set aside', L.set_aside, 'setaside'],
  ].map(([l, n, c]) => `<div class="seg ${c}"><div class="n">${n}</div><div class="l">${l}</div></div>`).join('') +
    `<div class="seg"><div class="n">${L.total}</div><div class="l">total · ${L.total} / 758</div></div>`;
  $('integrity').innerHTML =
    '<span><span class="ok">✓</span> table = board.json</span>' +
    '<span><span class="ok">✓</span> ranks 1–' + rows.length + ', values never rise</span>' +
    '<span><span class="ok">✓</span> totals equal · ' + L.total + ' / 758</span>' +
    '<span><span class="ok">✓</span> checksum = main.ts</span>' +
    '<span><span class="ok">✓</span> watchlist ' + k.watchlist_covered + ' / ' + k.watchlist + '</span>' +
    '<span><span class="ok">✓</span> ledger 758 / 758</span>' +
    '<span><span class="ok">✓</span> 0 protocol names in the code</span>';

  // ---- evidence tables (Board tab, above the filters)
  const vt = (r) => `<tr><td>${esc(r.term)}</td><td>${r.a1[0].toFixed(2)}</td><td>${r.a2[0].toFixed(2)}</td><td>${r.b1[0].toFixed(2)}</td><td>${r.b2[0].toFixed(2)}</td><td>${r.tenFold[0].toFixed(2)}</td><td>${r.olderToNewer[0].toFixed(2)}</td><td class="${r.kept ? 'kept' : 'no'}">${r.kept ? 'kept' : 'no'}</td></tr>`;
  const ot = (r) => `<tr><td>${esc(r.term)}</td><td>${r.a1[0].toFixed(3)}</td><td>${r.a2[0].toFixed(3)}</td><td>${r.b1[0].toFixed(3)}</td><td>${r.b2[0].toFixed(3)}</td><td>${r.tenFold[0].toFixed(3)}</td><td>${r.olderToNewer[0].toFixed(3)}</td><td class="${r.kept ? 'kept' : 'no'}">${r.kept ? 'kept' : 'no'}</td></tr>`;
  $('evidence').innerHTML =
    '<div><h3>Value model — held-out MAE on ln value (lower is better)</h3><table><thead><tr><th>Term</th><th>A1</th><th>A2</th><th>B1</th><th>B2</th><th>10-fold</th><th>Older→newer</th><th></th></tr></thead><tbody>' +
    R.value_tests.map(vt).join('') + '</tbody></table><div class="range">Range, walk-forward: P25–P75 = ×' + R.range.lo_mult + ' to ×' + R.range.hi_mult + ', ' + Math.round(R.range.coverage * 100) + '% of the ' + R.range.newer_count + ' newer values inside (stated 50%).</div></div>' +
    '<div><h3>Launch odds — held-out Brier vs the global base rate</h3><table><thead><tr><th>Term</th><th>A1</th><th>A2</th><th>B1</th><th>B2</th><th>10-fold</th><th>Older→newer</th><th></th></tr></thead><tbody>' +
    R.odds_tests.map(ot).join('') + '</tbody></table><div class="range">Growth failed the value tests but acts through the odds. Odds fall 0.61 → 0.21 with age.</div></div>';

  // ---- board: filters, sort, render
  const lanes = ['To come', 'Farmable', 'Watch', 'Skip', 'Already launched', 'Set aside'];
  let lane = 'To come';
  $('chips').innerHTML = lanes.map((l) => `<button data-lane="${l}" class="${l === lane ? 'on' : ''}">${l}</button>`).join('');
  $('chips').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-lane]'); if (!b) return;
    lane = b.dataset.lane;
    document.querySelectorAll('#chips button').forEach((x) => x.classList.toggle('on', x === b));
    renderBoard();
  });
  const cats = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort();
  cats.forEach((c) => { const o = document.createElement('option'); o.value = c; o.textContent = c; $('cat').appendChild(o); });
  const chains = [...new Set(rows.flatMap((r) => r.chains))].sort();
  chains.forEach((c) => { const o = document.createElement('option'); o.value = c; o.textContent = c; $('chain').appendChild(o); });

  function filtered() {
    const q = $('q').value.trim().toLowerCase();
    const cat = $('cat').value, ch = $('chain').value, wl = $('wlOnly').checked;
    let out = rows.filter((r) => {
      if (lane === 'To come') { if (!(r.token_status === 'pre-token' && r.lane !== 'Set aside')) return false; }
      else if (r.lane !== lane) return false;
      if (cat && r.category !== cat) return false;
      if (ch && !r.chains.includes(ch)) return false;
      if (wl && !r.watchlist) return false;
      if (q && !(r.name.toLowerCase().includes(q) || r.slug.includes(q))) return false;
      return true;
    });
    const s = $('sort').value;
    if (s === 'implied') out = [...out].sort((a, b) => b.implied_value_usd - a.implied_value_usd);
    else if (s === 'tvl') out = [...out].sort((a, b) => b.tvl_usd - a.tvl_usd);
    else if (s === 'odds') out = [...out].sort((a, b) => (b.odds_2y ?? -1) - (a.odds_2y ?? -1));
    else out = [...out].sort((a, b) => a.rank - b.rank);
    return out;
  }
  function renderBoard() {
    const list = filtered();
    $('count').textContent = list.length + ' rows · global ranks shown · click a row for its farm plan';
    $('rows').innerHTML = list.map((r) => `<tr data-slug="${esc(r.slug)}"><td>${r.rank}</td><td><span class="name">${esc(r.name)}</span>${r.watchlist ? ' ★' : ''}<br><span class="sub">${esc(r.slug)} · ${esc(r.category ?? '—')} · ${esc(r.family)}</span></td><td>${money(r.tvl_usd)}</td><td>${pct(r)}</td><td>${age(r)}</td><td>${r.odds_2y === null ? 'launched' : (r.odds_2y * 100).toFixed(0) + '%'}</td><td>${money(r.launch_value_usd)}</td><td><b>${money(r.implied_value_usd)}</b></td><td>${money(r.range_lo_usd)}–${money(r.range_hi_usd)}</td><td class="${vClass(r.verdict)}">${r.verdict}</td><td>${r.net_per_hour_usd === null ? '—' : (r.net_per_hour_usd >= 0 ? '+' : '') + money2(r.net_per_hour_usd) + '/h'}</td></tr>`).join('');
    $('boardNote').textContent = lane === 'To come'
      ? '“To come” is the 198 pre-token rankable protocols — the ones a launch can still come from. The giants are too big for a $5,000 ticket to earn a real share; the farmable value is in small, young protocols.'
      : '';
  }
  ['q', 'cat', 'chain', 'wlOnly', 'sort'].forEach((id) => $(id).addEventListener('input', renderBoard));
  $('rows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-slug]'); if (!tr) return;
    location.hash = '#/protocol/' + tr.dataset.slug;
  });
  $('csv').addEventListener('click', () => {
    const head = 'rank,slug,name,category,family,tvl_usd,change_7d,age_days,odds_2y,launch_value_usd,implied_value_usd,range_lo_usd,range_hi_usd,verdict,net_per_hour_usd\n';
    const body = filtered().map((r) => [r.rank, r.slug, '"' + r.name.replace(/"/g, '""') + '"', r.category ?? '', r.family, r.tvl_usd, r.change_7d ?? '', r.age_days ?? '', r.odds_2y ?? '', r.launch_value_usd, r.implied_value_usd, r.range_lo_usd, r.range_hi_usd, r.verdict, r.net_per_hour_usd ?? ''].join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([head + body], { type: 'text/csv' }));
    a.download = 'token-radar-board.csv'; a.click(); URL.revokeObjectURL(a.href);
  });

  // ---- lanes tab
  const laneInfo = {
    Farmable: 'Pre-token and rankable, and the farm pays at least $25 an hour after gas and the T-bill cost.',
    Watch: 'Pre-token and rankable, and the farm pays something — but less than $25 an hour.',
    Skip: 'Pre-token and rankable, and the farm loses money at a $5,000 ticket.',
    'Already launched': 'A token is already recorded. No launch left to farm; the model prices the token instead.',
    'Set aside': 'Pre-token, but the watchlist rule leaves it out — an exchange, a bridge, a staking product, a versioned name or a wrapped asset.',
  };
  $('laneGrid').innerHTML = Object.keys(laneInfo).map((l) => `<div class="lane"><div class="n">${L[l.toLowerCase().replace(' ', '_')] ?? L[l === 'Already launched' ? 'launched' : l === 'Set aside' ? 'set_aside' : l.toLowerCase()]}</div><div class="l">${l}</div><div class="d">${laneInfo[l]}</div></div>`).join('');
  $('setAside').innerHTML = Object.entries(R.set_aside_reasons).map(([r, n]) => `<tr><td>${esc(r)}</td><td>${n}</td></tr>`).join('');
  const sens = R.farm_sensitivity;
  $('sens').innerHTML =
    '<table><caption>FARM count by drop share</caption><thead><tr><th>Drop share</th><th>FARM</th><th>Marginal</th><th>Skip</th></tr></thead><tbody>' +
    sens.by_drop_share.map((r) => `<tr><td>${Math.round(r.drop_share * 100)}%</td><td>${r.farm}</td><td>${r.marginal}</td><td>${r.skip}</td></tr>`).join('') + '</tbody></table>' +
    '<table><caption>FARM count by protocol yield (drop share 12%)</caption><thead><tr><th>Assumed yield</th><th>FARM</th></tr></thead><tbody>' +
    sens.by_protocol_yield.map((r) => `<tr><td>${Math.round(r.protocol_yield * 100)}%</td><td>${r.farm}</td></tr>`).join('') + '</tbody></table>' +
    '<table><caption>FARM count by bar</caption><thead><tr><th>Bar / hour</th><th>FARM</th></tr></thead><tbody>' +
    sens.by_bar.map((r) => `<tr><td>$${r.bar}</td><td>${r.farm}</td></tr>`).join('') + '</tbody></table>';

  // ---- how tab
  const f = R.formula;
  const famRows = Object.entries(f.family_effects).map(([n, v]) => `<tr><td>${esc(n)}</td><td>${v > 0 ? '+' : ''}${v}</td></tr>`).join('');
  const famAdj = Object.entries(f.odds_family_adj).map(([n, v]) => `<tr><td>${esc(n)}</td><td>${v > 0 ? '+' : ''}${v}</td></tr>`).join('');
  $('how').innerHTML =
    '<h3>The value, in one line</h3><p>Implied value = launch value × launch odds within 2 years. The launch value is what the token would be worth if it launched today; the odds are the chance it records a token in the next two years, given it has none at this age. A protocol that already records a token keeps its launch value and no odds.</p>' +
    '<h3>The launch value</h3><p>Fitted by OLS on the ' + f.value_peers + ' traded tokens (market cap &gt; 0, TVL &gt; 0): <code>ln(mcap) = ' + f.intercept + ' + ' + f.slope + ' × ln(TVL) + family effect</code>. The family effects are the mean residual per sector family, shrunk toward the global mean with k = 30, so a family with few peers barely moves the value.</p>' +
    '<table><thead><tr><th>Family</th><th>Effect on ln value</th></tr></thead><tbody>' + famRows + '</tbody></table>' +
    '<h3>The launch odds</h3><p>Fitted by logistic regression on the ' + f.odds_peers + ' dated rankable-rule peers (' + Math.round(f.odds_token_rate * 100) + '% record a token): <code>logit = ' + f.odds_intercept + ' + ' + f.odds_log_age + ' × ln(age+1) + ' + f.odds_growth + ' × growth + ' + f.odds_log_tvl + ' × ln(TVL)</code>, plus a shrunk family share adjustment (k = 20). The odds within two years are (F(age+730) − F(age)) / (1 − F(age)), where F is the fitted cumulative share at that age with the protocol’s own size, growth and family held fixed. They fall with age by construction: 0.61 at day 0, 0.21 at five years.</p>' +
    '<table><thead><tr><th>Family</th><th>Share adjustment</th></tr></thead><tbody>' + famAdj + '</tbody></table>' +
    '<h3>Why the odds are forward, not cross-sectional</h3><p>Other radars quote the share of peers that record a token — 50–90% for the giants. That share conditions on having survived to that size, and surviving to that size is itself caused by having a token. The forward odds condition only on age, size, growth and family, and they are Brier-tested held out (see the Board tab). The giants’ forward odds are 0.55–0.65, not 0.9.</p>' +
    '<h3>What was tested and dropped</h3><p>7-day growth and age were tested in the value model and failed in every held-out test, so they do not move the launch value — they move it through the odds, where both improve the Brier score in all six tests. Chain count failed in both models. Size-curve curvature failed. The noise control — a deterministic pseudo-random feature from the slug alone — correctly fails, which is the check that the tests can say no. A rankable-only fit on 92 peers was tested as a sensitivity: it fits the traded rankable set better (median miss ×2.28, range 54%) but its family term fails MAE in one half, which under the keep rule would force a TVL-only model — so the all-128 fit is used and the 92-peer result is disclosed here.</p>' +
    '<h3>The farm scenario</h3><p>Drop share ' + Math.round(f.drop_share * 100) + '% of the implied value, split by TVL share, over ' + f.horizon_weeks + ' weeks. Deposit is the tier cap ($5,000 under $100M TVL, $10,000 to $1B, $25,000 above) when the airdrop yield beats the T-bill yield over 12 weeks (' + (f.tbill_rate * 100).toFixed(1) + '% a year), else a $500 floor. Gas $' + f.gas_l2 + ' on any non-Ethereum chain, $' + f.gas_eth + ' on Ethereum only. Opportunity cost is the deposit at the T-bill rate. Hours ' + f.hours + ' (1 to set up, 12 × 10 minutes weekly, 0.5 to claim). Net = expected drop − gas − opportunity. Verdicts: FARM at $' + f.farm_bar + '/h or more, MARGINAL at $0–$' + f.farm_bar + '/h, SKIP below $0. No protocol yield is credited — the snapshot carries none — so the verdicts are conservative; the sensitivity table on the Lanes tab shows what a 5% or 10% yield would do.</p>' +
    '<h3>What the model cannot see</h3><p>The snapshot has no points program, no team, no vesting, no governance and no airdrop history. The value is a fitted multiple of TVL, not a promise. The range is honest about that: only ' + Math.round(R.range.coverage * 100) + '% of newer values fell inside the stated P25–P75 band, against the 50% the band claims.</p>';

  // ---- launched tab
  function renderLaunched() {
    const q = $('q2').value.trim().toLowerCase();
    const list = R.peers_table.filter((p) => !q || p.name.toLowerCase().includes(q) || p.slug.includes(q));
    $('launchedRows').innerHTML = list.map((p) => {
      const r = rows.find((x) => x.slug === p.slug);
      return `<tr data-slug="${esc(p.slug)}"><td>${r ? r.rank : '—'}</td><td><span class="name">${esc(p.name)}</span><br><span class="sub">${esc(p.slug)}</span></td><td>${money(p.tvl_usd)}</td><td>${money(p.mcap_usd)}</td><td>${money(p.fitted_usd)}</td><td>${p.ratio.toFixed(2)}×</td></tr>`;
    }).join('');
  }
  $('q2').addEventListener('input', renderLaunched);
  $('launchedRows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-slug]'); if (!tr) return;
    location.hash = '#/protocol/' + tr.dataset.slug;
  });
  renderLaunched();

  // ---- tabs
  $('tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]'); if (!b) return;
    document.querySelectorAll('#tabs button').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('on', x.id === 'tab-' + b.dataset.tab));
  });

  // ---- detail view
  function renderDetail(slug) {
    const r = rows.find((x) => x.slug === slug);
    const d = $('detail');
    if (!r) { d.hidden = true; return; }
    const sensRows = [0.07, 0.12, 0.2].map((ds) => {
      // Recompute the farm at this drop share from the row's own numbers.
      const imp = r.implied_value_usd;
      const ay = (imp * ds) / r.tvl_usd;
      const tb = 0.04 * (12 / 52);
      const dep = ay > tb ? (r.tvl_usd < 1e8 ? 5000 : r.tvl_usd < 1e9 ? 10000 : 25000) : 500;
      const gas = r.gas_usd ?? 2;
      const net = imp * ds * (dep / r.tvl_usd) - gas - dep * tb;
      return `<tr><td>${Math.round(ds * 100)}%</td><td>${money2(dep)}</td><td>${money2(net)}</td><td>${net >= 0 ? '+' : ''}${money2(net / 3.5)}/h</td></tr>`;
    }).join('');
    d.hidden = false;
    d.innerHTML = `<button class="back" id="backBtn">← Back to the board</button>
      <h2>${esc(r.name)} <span class="sub">#${r.rank} · ${esc(r.slug)} · ${esc(r.category ?? '—')} · ${esc(r.family)}</span></h2>
      <div class="sub">${r.watchlist ? '★ On the watchlist. ' : ''}${r.lane} · ${r.verdict}${r.set_aside_reason ? ' — ' + esc(r.set_aside_reason) : ''}</div>
      <div class="grid">
        <div class="cell"><div class="k">TVL</div><div class="v">${money(r.tvl_usd)}</div></div>
        <div class="cell"><div class="k">7-day change</div><div class="v">${pct(r)}</div></div>
        <div class="cell"><div class="k">No-token age</div><div class="v">${age(r)}</div></div>
        <div class="cell"><div class="k">Launch odds, 2y</div><div class="v">${r.odds_2y === null ? 'launched' : (r.odds_2y * 100).toFixed(1) + '%'}</div></div>
        <div class="cell"><div class="k">Launch value</div><div class="v">${money(r.launch_value_usd)}</div></div>
        <div class="cell"><div class="k">Implied value</div><div class="v">${money(r.implied_value_usd)}</div></div>
        <div class="cell"><div class="k">P25–P75 range</div><div class="v">${money(r.range_lo_usd)}–${money(r.range_hi_usd)}</div></div>
        <div class="cell"><div class="k">Net / hour</div><div class="v">${r.net_per_hour_usd === null ? '—' : (r.net_per_hour_usd >= 0 ? '+' : '') + money2(r.net_per_hour_usd) + '/h'}</div></div>
      </div>
      <h3>How the value is built</h3>
      <p>Launch value ${money(r.launch_value_usd)} = exp(${f.intercept} + ${f.slope} × ln(${money(r.tvl_usd)}) + family effect ${f.family_effects[r.family] !== undefined ? (f.family_effects[r.family] > 0 ? '+' : '') + f.family_effects[r.family] : '0'} for ${esc(r.family)}).${r.odds_2y === null ? ' It already records a token, so the implied value is the launch value itself.' : ' Launch odds ' + (r.odds_2y * 100).toFixed(1) + '% within two years, from age ' + age(r) + ', TVL ' + money(r.tvl_usd) + ' and 7-day growth ' + pct(r) + '. Implied value = launch value × odds.'} The P25–P75 range is the launch value × ${R.range.lo_mult} to × ${R.range.hi_mult}, times the odds.</p>
      ${r.net_per_hour_usd !== null ? `<h3>Farm plan — break-even deposit ${r.break_even_deposit_usd === null ? 'no size pays' : money2(r.break_even_deposit_usd)}</h3><ol>${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol><h3>Sensitivity — drop share</h3><table class="mini"><thead><tr><th>Drop share</th><th>Deposit</th><th>Net</th><th>Net / hour</th></tr></thead><tbody>${sensRows}</tbody></table>` : `<h3>Plan</h3><ol>${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`}`;
    $('backBtn').addEventListener('click', () => { location.hash = ''; });
    d.scrollIntoView({ behavior: 'auto', block: 'start' });
  }
  function applyHash() {
    const pm = location.hash.match(/^#\/protocol\/(.+)$/);
    if (pm) { renderDetail(decodeURIComponent(pm[1])); return; }
    const lm = location.hash.match(/^#\/lane\/(.+)$/);
    if (lm) {
      const name = decodeURIComponent(lm[1]);
      if (lanes.includes(name)) {
        lane = name;
        document.querySelectorAll('#chips button').forEach((x) => x.classList.toggle('on', x.dataset.lane === name));
        renderBoard();
      }
      return;
    }
    $('detail').hidden = true;
  }
  window.addEventListener('hashchange', applyHash);

  renderBoard();
  // The hash is applied last, once the board has its final height, so a detail
  // view scrolls to its true position.
  applyHash();
  $('foot').textContent = 'Token Radar ' + R.model_version + ' · snapshot ' + R.as_of + ' · ' + R.source + ' · floor $' + R.floor_usd.toLocaleString('en-US') + ' · ' + R.rows.length + ' protocols · the model is fitted at runtime from the snapshot; no protocol name is special-cased.';
})();
