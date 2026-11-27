// app.js — renders the Token Radar board from window.RADAR (data.js).
// Farm plans come from farm.js, the same file main.ts uses to build
// board.json, so the page and the board can never disagree.
import { farmSteps } from './farm.js';

const D = window.RADAR;
const $ = (id) => document.getElementById(id);

// Row: [slug, name, category, tvl, change7d, ageMonths, chains, value,
//       catMult, growthMult, ageMult, chainMult, watchlist, rank]
const rows = D.rows.map((r) => ({
  slug: r[0], name: r[1], category: r[2], tvl: r[3], chg: r[4],
  age: r[5], chains: r[6] ? r[6].split('+') : [],
  value: r[7], cm: r[8], gm: r[9], am: r[10], chm: r[11],
  watch: r[12] === 1, rank: r[13],
}));
const bySlug = new Map(rows.map((r) => [r.slug, r]));

const fmtUsd = (n) => {
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + n;
};
const fmtInt = (n) => '$' + Math.round(n).toLocaleString('en-US');
const fmtPct = (x) => x === null ? '—' : (x >= 0 ? '+' : '') + x.toFixed(1) + '%';
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---- header stats
$('asof').textContent = D.as_of;
$('nrows').textContent = rows.length;
$('nwatch').textContent = rows.filter((r) => r.watch).length;
const top = rows[0];
const med = rows[Math.floor(rows.length / 2)];
const total = rows.reduce((s, r) => s + r.value, 0);
$('stats').innerHTML = [
  ['#1 — ' + top.name, fmtInt(top.value) + ' implied value'],
  ['Median implied value', fmtInt(med.value)],
  ['Total implied value', fmtInt(total)],
  ['Watchlist covered', rows.filter((r) => r.watch).length + ' of 40'],
].map(([b, s]) => `<div class="stat"><b>${esc(b)}</b><span>${esc(s)}</span></div>`).join('');
$('mformula').textContent = D.model.formula + '.';

// ---- category filter options
const cats = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort();
for (const c of cats) {
  const o = document.createElement('option');
  o.value = c; o.textContent = c;
  $('cat').appendChild(o);
}

// ---- launched reference table
$('launched').innerHTML = D.launched.map((p) => {
  const ratio = p.mcap_usd / p.tvl_usd;
  return `<tr><td><span class="nm">${esc(p.name)}</span> <span class="sl">${esc(p.slug)}</span></td>` +
    `<td>${esc(p.category || '—')}</td><td class="num">${fmtUsd(p.tvl_usd)}</td>` +
    `<td class="num">${fmtUsd(p.mcap_usd)}</td><td class="num">${ratio.toFixed(2)}×</td></tr>`;
}).join('');

// ---- filtering + sorting
let sortKey = 'value';
const SORTERS = {
  value: (a, b) => b.value - a.value,
  tvl: (a, b) => b.tvl - a.tvl,
  growth: (a, b) => (b.chg ?? -1e9) - (a.chg ?? -1e9),
  age: (a, b) => (b.age ?? -1) - (a.age ?? -1),
  name: (a, b) => a.name.localeCompare(b.name),
  rank: (a, b) => a.rank - b.rank,
};
function filtered() {
  const q = $('q').value.trim().toLowerCase();
  const cat = $('cat').value;
  const wo = $('watchonly').checked;
  return rows.filter((r) =>
    (!q || r.name.toLowerCase().includes(q) || r.slug.includes(q)) &&
    (!cat || r.category === cat) &&
    (!wo || r.watch)
  ).sort(SORTERS[sortKey]);
}

function render() {
  const list = filtered();
  $('count').textContent = list.length + ' of ' + rows.length + ' shown';
  $('rows').innerHTML = list.map((r) => {
    const chg = r.chg === null ? '<span class="flat">—</span>'
      : `<span class="${r.chg >= 0 ? 'up' : 'down'}">${fmtPct(r.chg)}</span>`;
    return `<tr data-slug="${esc(r.slug)}" class="${sel === r.slug ? 'sel' : ''}">` +
      `<td>${r.rank}</td>` +
      `<td><span class="nm">${esc(r.name)}</span> <span class="sl">${esc(r.slug)}</span>` +
      `${r.watch ? '<span class="pill wl">WATCHLIST</span>' : '<span class="pill sub">SUB-FLOOR</span>'}</td>` +
      `<td>${esc(r.category || '—')}</td>` +
      `<td>${esc(r.chains.slice(0, 2).join(', '))}${r.chains.length > 2 ? ' +' + (r.chains.length - 2) : ''}</td>` +
      `<td class="num">${fmtUsd(r.tvl)}</td><td class="num">${chg}</td>` +
      `<td class="num">${r.age === null ? '—' : r.age + ' mo'}</td>` +
      `<td class="num"><b>${fmtInt(r.value)}</b></td></tr>`;
  }).join('');
}

// ---- detail view
let sel = null;
function showDetail(slug) {
  const r = bySlug.get(slug);
  if (!r) return;
  sel = slug;
  const steps = farmSteps({
    name: r.name, category: r.category, chains: r.chains,
    tvl_usd: r.tvl, change_7d: r.chg, age_months: r.age,
  });
  $('detail').hidden = false;
  $('dname').textContent = '#' + r.rank + ' — ' + r.name;
  $('dsub').textContent = r.slug + ' · ' + (r.category || 'Uncategorised') + ' · ' +
    r.chains.join(', ') + ' · records no token';
  $('dbadge').textContent = r.watch ? '★ ON THE WATCHLIST' : 'SUB-FLOOR FIND';
  $('dgrid').innerHTML = [
    ['Implied value', fmtInt(r.value)],
    ['TVL', fmtInt(r.tvl)],
    ['7-day change', fmtPct(r.chg)],
    ['Listed', r.age === null ? 'date unknown' : r.age + ' months ago'],
  ].map(([s, b]) => `<div class="cell"><span>${s}</span><b>${esc(b)}</b></div>`).join('');
  $('dformula').textContent = D.model.formula;
  $('dbreak').innerHTML = [
    ['TVL', fmtInt(r.tvl)],
    ['Category multiple', r.cm.toFixed(2) + '× (' + (r.category || 'none') + ')'],
    ['Growth factor', r.gm.toFixed(3) + '× (' + fmtPct(r.chg) + ' in 7d)'],
    ['Age × chain factors', r.am.toFixed(3) + ' × ' + r.chm.toFixed(3)],
  ].map(([s, b]) => `<div class="cell"><span>${s}</span><b>${esc(b)}</b></div>`).join('');
  $('dsteps').innerHTML = steps.map((s) => `<li>${esc(s)}</li>`).join('');
  document.querySelectorAll('#rows tr').forEach((tr) =>
    tr.classList.toggle('sel', tr.dataset.slug === slug));
  if (!document.body.classList.contains('detail-mode')) {
    $('detail').scrollIntoView({ behavior: 'auto', block: 'start' });
  }
}

// ---- events
$('q').addEventListener('input', render);
$('cat').addEventListener('change', render);
$('watchonly').addEventListener('change', render);
$('sort').addEventListener('change', (e) => { sortKey = e.target.value; render(); });
$('pretoken').addEventListener('change', (e) => {
  document.querySelector('.launched').style.display = e.target.checked ? 'none' : '';
});
document.querySelectorAll('#board thead th').forEach((th) => {
  th.addEventListener('click', () => {
    const map = { rank: 'rank', name: 'name', tvl: 'tvl', growth: 'growth', age: 'age', value: 'value' };
    const k = map[th.dataset.k];
    if (!k) return;
    sortKey = k;
    if (k !== 'rank') $('sort').value = k;
    render();
  });
});
$('rows').addEventListener('click', (e) => {
  const tr = e.target.closest('tr');
  if (tr) showDetail(tr.dataset.slug);
});

// ---- hash routing (also drives the three screenshots)
function applyHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('filter')) { $('cat').value = h.get('filter'); }
  if (h.get('watchlist') === '1') { $('watchonly').checked = true; }
  if (h.get('sort')) { sortKey = h.get('sort'); $('sort').value = sortKey; }
  render();
  if (h.get('detail')) {
    document.body.classList.add('detail-mode');
    showDetail(h.get('detail'));
  }
  if (h.get('hideLaunched') === '1') {
    $('pretoken').checked = true;
    document.querySelector('.launched').style.display = 'none';
  }
}
applyHash();
render();
