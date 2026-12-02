// Token Launch Radar dashboard: renders window.RADAR (written by main.ts) with
// no network. Board table, filters, sorting, and a hash-routed detail view:
//   #/            the full board
//   #/p/<slug>    one protocol's detail view (model breakdown + farm plan)
//   #/?cat=X     a filtered view (category, chain, watchlist-only, search)
(function () {
  var R = window.RADAR;
  if (!R) { document.body.innerHTML = '<p style="padding:40px">Radar data (data.js) did not load.</p>'; return; }
  var rows = R.rows, meta = R.meta;

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var money = function (n) {
    if (n == null) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + n;
  };
  var pct = function (v) {
    if (v == null) return '<span class="flat">n/a</span>';
    var cls = v > 0 ? 'up' : v < 0 ? 'down' : 'flat';
    return '<span class="' + cls + '">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</span>';
  };

  // ---- header stats
  $('asOf').textContent = meta.as_of;
  var totalTvl = rows.reduce(function (a, r) { return a + r.tvl_usd; }, 0);
  var med = rows.map(function (r) { return r.multiple; }).sort(function (a, b) { return a - b; });
  $('stats').innerHTML =
    stat(rows.length, 'pre-token protocols ranked') +
    stat(meta.watchlist_total, 'on the DefiLlama watchlist') +
    stat(money(totalTvl), 'combined TVL on the board') +
    stat('×' + med[Math.floor(med.length / 2)].toFixed(2), 'median implied multiple') +
    stat(money(rows[0].implied_value_usd), 'top implied value: ' + esc(rows[0].name));
  function stat(b, label) {
    return '<div class="stat"><b>' + b + '</b><span>' + esc(label) + '</span></div>';
  }

  // ---- filter controls
  var cats = [], chains = [];
  rows.forEach(function (r) {
    if (r.category && cats.indexOf(r.category) < 0) cats.push(r.category);
    r.chains.forEach(function (c) { if (chains.indexOf(c) < 0) chains.push(c); });
  });
  cats.sort(); chains.sort();
  cats.forEach(function (c) { $('cat').appendChild(opt(c, c)); });
  chains.forEach(function (c) { $('chain').appendChild(opt(c, c)); });
  function opt(v, t) { var o = document.createElement('option'); o.value = v; o.textContent = t; return o; }

  var state = { q: '', cat: '', chain: '', wl: false, sort: 'rank' };

  function readHash() {
    var h = location.hash || '';
    var m = h.match(/^#\/p\/([a-z0-9-]+)/);
    if (m) { showDetail(m[1]); return; }
    var q = h.replace(/^#\/\?/, '');
    if (h.indexOf('#/?') === 0) {
      new URLSearchParams(q).forEach(function (v, k) {
        if (k === 'cat') state.cat = v;
        if (k === 'chain') state.chain = v;
        if (k === 'q') state.q = v;
        if (k === 'wl') state.wl = v === '1';
      });
      $('cat').value = state.cat; $('chain').value = state.chain;
      $('q').value = state.q; $('wl').checked = state.wl;
    }
    showDetail(null);
  }

  function filtered() {
    var list = rows.filter(function (r) {
      if (state.wl && !r.on_watchlist) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.q) {
        var q = state.q.toLowerCase();
        if (r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      }
      return true;
    });
    var by = {
      rank: function (a, b) { return a.rank - b.rank; },
      tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
      growth: function (a, b) { return (b.change_7d || 0) - (a.change_7d || 0); },
      age: function (a, b) { return b.age_days - a.age_days; },
      name: function (a, b) { return a.name.localeCompare(b.name); },
    }[state.sort];
    return list.sort(by);
  }

  function render() {
    var list = filtered();
    $('count').textContent = list.length + ' of ' + rows.length + ' protocols';
    $('empty').hidden = list.length > 0;
    $('rows').innerHTML = list.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '"' + (selSlug === r.slug ? ' class="sel"' : '') + '>' +
        '<td class="rank">' + r.rank + '</td>' +
        '<td class="name"><b>' + esc(r.name) + '</b><small>' + esc(r.slug) + '</small>' +
        (r.on_watchlist ? '<span class="badge">WATCHLIST</span>' : '') + '</td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td>' + esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + r.age_days + 'd</td>' +
        '<td class="num">×' + r.multiple.toFixed(2) + '</td>' +
        '<td class="num"><b>' + money(r.implied_value_usd) + '</b></td></tr>';
    }).join('');
  }

  // ---- detail view
  var selSlug = null;
  function showDetail(slug) {
    selSlug = slug;
    var box = $('detail');
    var r = slug ? rows.filter(function (x) { return x.slug === slug; })[0] : null;
    if (!r) { box.hidden = true; box.innerHTML = ''; render(); return; }
    var bar = function (label, v, max) {
      return '<div>' + esc(label) + ' ×' + v.toFixed(2) +
        '<div class="bar"><i style="width:' + Math.round(100 * v / max) + '%"></i></div></div>';
    };
    var move = r.tvl_rank - r.rank;
    var moveText = move > 0 ? 'the multiple lifts it ' + move + ' place' + (move > 1 ? 's' : '') + ' above its TVL rank'
      : move < 0 ? 'the multiple drops it ' + (-move) + ' place' + (move < -1 ? 's' : '') + ' below its TVL rank'
      : 'its implied rank matches its TVL rank';
    box.innerHTML =
      '<button class="close" id="closeDetail">Close ×</button>' +
      '<h2>' + esc(r.name) + (r.on_watchlist ? '<span class="badge">WATCHLIST</span>' : '') + '</h2>' +
      '<p class="sub">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ')) +
      ' · listed ' + (r.listed_at || 'date unreported') + ' · records no token on DefiLlama</p>' +
      '<p class="sub">Ranked #' + r.rank + ' of ' + rows.length + ' by implied value, TVL rank #' + r.tvl_rank +
      ' — ' + moveText + '.</p>' +
      '<div class="kv">' +
      '<div><b>' + money(r.implied_value_usd) + '</b><span>implied launch value (rank #' + r.rank + ')</span></div>' +
      '<div><b>' + money(r.tvl_usd) + '</b><span>TVL</span></div>' +
      '<div><b>' + (r.change_7d == null ? 'n/a' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%') + '</b><span>TVL change, 7 days</span></div>' +
      '<div><b>' + r.age_days + ' days</b><span>listed with no token</span></div>' +
      '<div><b>×' + r.multiple.toFixed(2) + '</b><span>implied multiple of TVL</span></div>' +
      '</div>' +
      '<h3>Why this multiple — model breakdown</h3><div class="bars">' +
      bar('Growth (7-day TVL change)', r.growth_mult, 2) +
      bar('Age (days listed, capped 3y)', r.age_mult, 1.45) +
      bar('Size (log-TVL position)', r.size_mult, 1.2) +
      '<div>Base 0.50 × growth × age × size, clamped to 0.12–2.40. Same formula scores every protocol on the board.</div>' +
      '</div>' +
      '<h3>How to farm it</h3><ol class="steps">' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
    box.hidden = false;
    $('closeDetail').onclick = function () { location.hash = '#/'; };
    render();
    box.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ---- events
  $('rows').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (tr) location.hash = '#/p/' + tr.getAttribute('data-slug');
  });
  $('q').addEventListener('input', function () { state.q = this.value; render(); });
  $('cat').addEventListener('change', function () { state.cat = this.value; render(); });
  $('chain').addEventListener('change', function () { state.chain = this.value; render(); });
  $('wl').addEventListener('change', function () { state.wl = this.checked; render(); });
  $('sort').addEventListener('change', function () { state.sort = this.value; render(); });
  window.addEventListener('hashchange', readHash);

  // ---- already-launched table
  $('liveRows').innerHTML = R.live.map(function (p) {
    var ratio = p.mcap_usd && p.tvl_usd ? (p.mcap_usd / p.tvl_usd).toFixed(2) + '×' : '—';
    return '<tr><td class="name"><b>' + esc(p.name) + '</b><small>' + esc(p.slug) + '</small></td>' +
      '<td>' + esc(p.symbol || '—') + '</td><td>' + esc(p.category || '—') + '</td>' +
      '<td class="num">' + money(p.tvl_usd) + '</td>' +
      '<td class="num">' + money(p.mcap_usd) + '</td>' +
      '<td class="num">' + ratio + '</td></tr>';
  }).join('');

  readHash();
  render();
})();
