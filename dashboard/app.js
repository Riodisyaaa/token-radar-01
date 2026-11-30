// Token Radar v5 dashboard. Reads window.RADAR (written beside dashboard/ by main.ts)
// and renders the board, the detail view, the methodology and the launched reference
// table. No network: every byte it shows is in data.js. No links leave the page.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) { document.getElementById('rows').innerHTML = '<tr><td colspan="11">No data loaded.</td></tr>'; return; }
  var rows = DATA.rows, live = DATA.live, M = DATA.methodology, I = DATA.integrity;

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) { return (n >= 0 ? '+' : '') + n.toFixed(1) + '%'; }
  function ageFmt(d) {
    if (d === null || d === undefined) return '—';
    if (d >= 365) return (d / 365).toFixed(1) + 'y';
    return d + 'd';
  }
  function $(id) { return document.getElementById(id); }

  // ---- integrity strip ----
  $('integrity').innerHTML = [
    '<span class="chip">Snapshot <b>' + esc(I.as_of) + '</b></span>',
    '<span class="chip"><b>' + I.protocols_total + '</b> protocols</span>',
    '<span class="chip ok">Watchlist <b>' + I.watchlist_covered + '/' + I.watchlist_size + '</b> covered</span>',
    '<span class="chip"><b>' + I.rankable_rows + '</b> pre-token rows</span>',
    '<span class="chip">Fit peers <b>' + M.fit_peers + '</b> launched</span>',
    '<span class="chip">Fit <b>log(mcap) = ' + M.intercept + ' + ' + M.slope + '·log(TVL)</b></span>',
    '<span class="chip">Missing 7d: <b>' + I.null_change_7d + '</b> · missing listed date: <b>' + I.null_listed_at + '</b></span>',
    '<span class="chip">Floor <b>$' + (I.floor_usd / 1e6) + 'M</b></span>'
  ].join('');

  // ---- model summary (top of the board) ----
  var dropped = M.terms.filter(function (t) { return !t.kept; }).length;
  $('methodShort').innerHTML =
    '<h2>How the value is fitted — not hand-set</h2>' +
    '<div class="formula">implied_value = exp(<span class="hl">' + M.intercept + '</span> + <span class="hl">' + M.slope + '</span> × ln(TVL)) &nbsp;·&nbsp; fitted by least squares on ' + M.fit_peers + ' launched peers (log market cap on log TVL)</div>' +
    '<p>Held out on two blind splits, the fitted value beats the global-multiple baseline on mean absolute log error in all four train/test halves: <b>' + M.elasticity_mae.join(' / ') + '</b> vs baseline <b>' + M.baseline_mae.join(' / ') + '</b> (rank correlation ' + M.elasticity_spearman.join(' / ') + ' vs ' + M.baseline_spearman.join(' / ') + '). ' +
    '<b>' + dropped + ' candidate terms were fitted the same way and dropped</b> — per-category multiple, 7-day growth, age, chain count and the launch-odds multiplier — because none of them beat the fitted value held out. They are shown per row as context, but none enters the value. Full numbers under “How the value is fitted”.</p>';

  // ---- category filter options ----
  var cats = {};
  rows.forEach(function (r) { cats[r.category || 'Uncategorised'] = 1; });
  var catSel = $('cat');
  Object.keys(cats).sort().forEach(function (c) {
    var o = document.createElement('option'); o.value = c; o.textContent = c; catSel.appendChild(o);
  });

  // ---- board ----
  var state = { q: '', cat: '', watchOnly: false, sort: 'value' };
  function filtered() {
    var out = rows.filter(function (r) {
      if (state.watchOnly && !r.watchlist) return false;
      if (state.cat && (r.category || 'Uncategorised') !== state.cat) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.slug.toLowerCase().indexOf(q) < 0) return false;
      }
      return true;
    });
    var by = {
      value: function (a, b) { return a.rank - b.rank; },
      tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
      growth: function (a, b) { return (b.change_7d === null ? -1e9 : b.change_7d) - (a.change_7d === null ? -1e9 : a.change_7d); },
      age: function (a, b) { return (b.age_days === null ? -1 : b.age_days) - (a.age_days === null ? -1 : a.age_days); },
      odds: function (a, b) { return b.launch_odds - a.launch_odds; }
    }[state.sort];
    return out.sort(by);
  }
  function verdictShort(r) {
    var v = r.farm_steps[r.farm_steps.length - 1] || '';
    v = v.replace(/^Verdict:\s*/, '');
    return v.length > 120 ? v.slice(0, 117) + '…' : v;
  }
  function renderBoard() {
    var list = filtered();
    var html = list.map(function (r) {
      var ch = r.chains.slice(0, 2).join(', ') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '');
      return '<tr' + (r.watchlist ? ' class="watch"' : '') + '>' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><a class="rowlink" href="#detail:' + esc(r.slug) + '">' + esc(r.name) + '</a>' +
        (r.watchlist ? ' <span class="tag wl">watchlist</span>' : '') + '</td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td>' + esc(ch) + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + (r.change_7d === null ? '—' : pct(r.change_7d)) + '</td>' +
        '<td class="num">' + ageFmt(r.age_days) + '</td>' +
        '<td class="num">' + r.fitted_multiple.toFixed(2) + '×</td>' +
        '<td class="num"><b>' + money(r.implied_value_usd) + '</b></td>' +
        '<td class="num"><span class="pill odds">' + (r.launch_odds * 100).toFixed(0) + '%</span><br><span style="font-size:11px;color:var(--muted)">' + r.launch_peers.launched + '/' + r.launch_peers.total + ' peers</span></td>' +
        '<td class="verdict">' + esc(verdictShort(r)) + '</td></tr>';
    }).join('');
    $('rows').innerHTML = html || '<tr><td colspan="11">Nothing matches the filter.</td></tr>';
    $('count').textContent = 'Showing ' + list.length + ' of ' + rows.length + ' rows';
  }

  // ---- detail view ----
  function renderDetail(slug) {
    var r = null;
    for (var i = 0; i < rows.length; i++) if (rows[i].slug === slug) { r = rows[i]; break; }
    var box = $('detail');
    if (!r) { box.hidden = true; return; }
    var peers = live.filter(function (l) { return l.category === r.category; }).slice(0, 3);
    var peerHtml = peers.length ? '<h3>Launched peers in ' + esc(r.category || 'this category') + '</h3><table><thead><tr><th>Protocol</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">mcap/TVL</th></tr></thead><tbody>' +
      peers.map(function (p) { return '<tr><td>' + esc(p.name) + '</td><td class="num">' + money(p.tvl_usd) + '</td><td class="num">' + money(p.mcap_usd) + '</td><td class="num">' + p.multiple.toFixed(2) + '×</td></tr>'; }).join('') + '</tbody></table>'
      : '<p>No launched peer in this category is in the top-24 reference table; the fit uses all ' + M.fit_peers + ' launched peers across categories.</p>';
    box.innerHTML =
      '<h2>#' + r.rank + ' — ' + esc(r.name) + (r.watchlist ? ' <span class="tag wl">watchlist</span>' : '') + '</h2>' +
      '<p>' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ') || 'no chain listed') + ' · records no token in the snapshot.</p>' +
      '<div class="kv">' +
      '<div><div class="k">Implied value</div><div class="v">' + money(r.implied_value_usd) + '</div></div>' +
      '<div><div class="k">TVL</div><div class="v">' + money(r.tvl_usd) + '</div></div>' +
      '<div><div class="k">Fitted multiple</div><div class="v">' + r.fitted_multiple.toFixed(3) + '×</div></div>' +
      '<div><div class="k">7-day TVL change</div><div class="v">' + (r.change_7d === null ? '—' : pct(r.change_7d)) + '</div></div>' +
      '<div><div class="k">Age</div><div class="v">' + ageFmt(r.age_days) + (r.listed_at ? ' <small>since ' + esc(r.listed_at) + '</small>' : '') + '</div></div>' +
      '<div><div class="k">Launch odds (peers)</div><div class="v">' + (r.launch_odds * 100).toFixed(1) + '% <small>' + r.launch_peers.launched + ' of ' + r.launch_peers.total + ' in category launched</small></div></div>' +
      '</div>' +
      '<h3>Why this value</h3>' +
      '<p>The fitted line is log(market cap) = <b>' + M.intercept + ' + ' + M.slope + ' × log(TVL)</b>, fitted on ' + M.fit_peers + ' launched peers. For this protocol: exp(' + M.intercept + ' + ' + M.slope + ' × ln(' + r.tvl_usd.toLocaleString('en-US') + ')) = <b>' + money(r.implied_value_usd) + '</b>. ' +
      'Growth (' + (r.change_7d === null ? 'unreported' : pct(r.change_7d)) + ') and age (' + ageFmt(r.age_days) + ') are shown but do not enter the value: both were fitted and failed the two blind held-out splits, so the model drops them rather than pretend they predict. ' +
      'The launch odds are the peers’ record for the category — ' + r.launch_peers.launched + ' of ' + r.launch_peers.total + ' protocols in it record a token — shrunk toward the overall ' + (M.global_launch_rate * 100).toFixed(1) + '% launch rate. The odds are a reference, not a multiplier: multiplying the value by them made held-out error much worse.</p>' +
      '<h3>Farm plan — costed steps</h3><ol class="steps">' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
      peerHtml +
      '<p><a href="#board">← Back to the board</a></p>';
    box.hidden = false;
  }

  // ---- methodology view ----
  function renderMethod() {
    var halves = ['split 1 · A→B', 'split 1 · B→A', 'split 2 · A→B', 'split 2 · B→A'];
    function row4(label, vals, cls) {
      return '<tr><td>' + label + '</td>' + vals.map(function (v) { return '<td class="num">' + v + '</td>'; }).join('') + '</tr>';
    }
    var termRows = M.terms.map(function (t) {
      return '<tr><td>' + esc(t.term) + '</td><td><span class="pill ' + (t.kept ? 'kept' : 'dropped') + '">' + (t.kept ? 'KEPT' : 'DROPPED') + '</span></td>' +
        t.term_mae.map(function (v) { return '<td class="num">' + v.toFixed(3) + '</td>'; }).join('') +
        '<td>' + esc(t.note) + '</td></tr>';
    }).join('');
    $('method').innerHTML =
      '<h2>How the value is fitted</h2>' +
      '<div class="formula">log(market cap) = <span class="hl">' + M.intercept + '</span> + <span class="hl">' + M.slope + '</span> × log(TVL)</div>' +
      '<p>Fitted by ordinary least squares on <b>' + M.fit_peers + ' launched peers</b> — every protocol in the snapshot with a market cap recorded and greater than zero. ' + M.fit_excluded_zero_mcap + ' launched protocols record a market cap of zero or less and are excluded from the fit, because log(0) is undefined; they are counted here, not hidden. In-sample mean absolute log error: <b>' + M.in_sample_mae + '</b>.</p>' +
      '<h3>Held out — two blind splits, four train/test halves</h3>' +
      '<p>Each split halves the launched peers by a deterministic hash of the slug. The fitted value is trained on one half and scored on the other, then the halves swap. The baseline is the global median mcap/TVL multiple.</p>' +
      '<table><thead><tr><th></th>' + halves.map(function (h) { return '<th class="num">' + h + '</th>'; }).join('') + '</tr></thead><tbody>' +
      row4('Baseline MAE (log)', M.baseline_mae.map(function (v) { return v.toFixed(3); })) +
      row4('Fitted-value MAE (log)', M.elasticity_mae.map(function (v) { return v.toFixed(3); })) +
      row4('Baseline rank correlation', M.baseline_spearman.map(function (v) { return v.toFixed(3); })) +
      row4('Fitted-value rank correlation', M.elasticity_spearman.map(function (v) { return v.toFixed(3); })) +
      '</tbody></table>' +
      '<p>The fitted value beats the baseline on held-out error in <b>all four halves</b>. That is the bar every term below had to clear.</p>' +
      '<h3>Every candidate term, kept or dropped on the same two splits</h3>' +
      '<table><thead><tr><th>Term</th><th>Verdict</th>' + halves.map(function (h) { return '<th class="num">MAE ' + h + '</th>'; }).join('') + '<th>What it is</th></tr></thead><tbody>' + termRows + '</tbody></table>' +
      '<p class="note"><b>Read the drops as the result, not a failure of nerve:</b> a term that cannot beat the fitted value on data it never saw does not belong in the value, however sensible it sounds. Growth, age, chain count, the per-category multiple and the odds multiplier all failed that test, so the board ranks on the fitted value alone and shows the rest as context.</p>' +
      '<h3>Token odds — the peers’ record, tested the same way</h3>' +
      '<p>Per-category launch rate, shrunk toward the overall ' + (M.global_launch_rate * 100).toFixed(1) + '% rate: (launched + 2 × global) / (total + 2). Held out, the per-category rate did <b>not</b> beat the global rate at predicting which protocols record a token — Brier score ' + M.odds_brier_category.join(' / ') + ' vs global ' + M.odds_brier_base.join(' / ') + ', AUC ' + M.odds_auc.join(' / ') + '. So the odds are shown on every row as the peers’ record, and never multiplied into the value.</p>' +
      '<h3>What the value is not</h3>' +
      '<p>It is not a prediction that a token will launch, or when, or at what price. It is the fitted answer to one question: if this protocol’s record stayed as it is, what would its token be worth at the multiple its launched peers actually trade at? No protocol name is ever special-cased; the same fitted line scores every row.</p>';
  }

  // ---- launched view ----
  function renderLaunched() {
    $('launched').innerHTML =
      '<h2>Already launched — the reference set, at market value</h2>' +
      '<p>These protocols already record a token, so the board shows the market’s own value for them — never a model’s. They are the peers the fit learned from (the top 24 by market cap of ' + M.fit_peers + ' fitted peers). A pre-token protocol is never ranked against them; they are here so a reader can check the multiples the model fitted.</p>' +
      '<table><thead><tr><th>Protocol</th><th>Category</th><th>Chains</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">mcap/TVL</th><th class="num">7d</th></tr></thead><tbody>' +
      live.map(function (p) {
        return '<tr><td>' + esc(p.name) + '</td><td>' + esc(p.category || '—') + '</td><td>' + esc(p.chains.slice(0, 2).join(', ')) + '</td><td class="num">' + money(p.tvl_usd) + '</td><td class="num"><b>' + money(p.mcap_usd) + '</b></td><td class="num">' + p.multiple.toFixed(2) + '×</td><td class="num">' + (p.change_7d === null ? '—' : pct(p.change_7d)) + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  // ---- tabs + routing ----
  var views = ['board', 'method', 'launched'];
  function show(view, slug) {
    var detailMode = view === 'board' && !!slug;
    document.querySelectorAll('.tabs button').forEach(function (b) { b.classList.toggle('active', b.dataset.view === view); });
    // In detail mode the board is hidden entirely, so the detail sits at the top of
    // the page with no scrolling needed: the detail is the view, not a section below
    // a 198-row table.
    $('methodShort').hidden = view !== 'board' || detailMode;
    document.querySelector('.controls').style.display = view === 'board' && !detailMode ? '' : 'none';
    document.querySelector('.tablewrap').style.display = view === 'board' && !detailMode ? '' : 'none';
    $('detail').hidden = !detailMode;
    $('method').hidden = view !== 'method';
    $('launched').hidden = view !== 'launched';
    if (view === 'method') renderMethod();
    if (view === 'launched') renderLaunched();
    if (detailMode) { window.scrollTo(0, 0); renderDetail(slug); }
  }
  document.querySelectorAll('.tabs button').forEach(function (b) {
    b.addEventListener('click', function () { location.hash = b.dataset.view === 'board' ? 'board' : b.dataset.view; });
  });
  function route() {
    var h = (location.hash || '#board').slice(1);
    if (h.indexOf('detail:') === 0) { show('board', h.slice(7)); return; }
    if (h.indexOf('filter:') === 0) {
      var cat = decodeURIComponent(h.slice(7));
      state.cat = cat; catSel.value = cat; renderBoard();
      show('board', null); return;
    }
    if (views.indexOf(h) >= 0) { show(h, null); return; }
    show('board', null);
  }
  $('q').addEventListener('input', function (e) { state.q = e.target.value; renderBoard(); });
  catSel.addEventListener('change', function (e) { state.cat = e.target.value; renderBoard(); });
  $('watchOnly').addEventListener('change', function (e) { state.watchOnly = e.target.checked; renderBoard(); });
  $('sort').addEventListener('change', function (e) { state.sort = e.target.value; renderBoard(); });
  window.addEventListener('hashchange', route);
  renderBoard();
  route();
})();
