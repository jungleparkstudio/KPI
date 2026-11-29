/* Dashboard UI: filters -> engine -> tiles, charts, scorecard, records. */
(function (NS) {
  'use strict';
  const C = NS.cal, E = NS.engine, CH = NS.charts;
  const $ = id => document.getElementById(id);
  const DIV_COLORS = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)'];
  const YEARS = [2016, 2017, 2018];
  const PAGE = 25;

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
  };
  const params = new URLSearchParams(location.search);
  const state = {
    seed: Number(params.get('seed')) || 2017,
    efy: Number(params.get('efy')) || 2018,
    division: params.get('division') ? Number(params.get('division')) : null,
    type: params.get('type') || null,
    targets: store.get('hrkpi.targets', {}),
    open: new Set(), page: 0, search: '',
  };
  let db, ix;

  /* ---------- formatting ---------- */
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const int = n => Math.round(n).toLocaleString('en-US');
  function compactETB(n) {
    if (Math.abs(n) >= 1e6) return `ETB ${(n / 1e6).toFixed(2)}M`;
    if (Math.abs(n) >= 1e4) return `ETB ${(n / 1e3).toFixed(0)}K`;
    return `ETB ${int(n)}`;
  }
  function fmt(v, unit, compact) {
    if (v == null || Number.isNaN(v)) return '–';
    switch (unit) {
      case '%': return `${v.toFixed(1)}%`;
      case 'ETB': return compact ? compactETB(v) : `ETB ${int(v)}`;
      case 'days': return `${Math.round(v)} days`;
      case 'hours': return `${v.toFixed(1)} h`;
      default: return int(v);
    }
  }
  function valueText(k, r, compact) {
    if (k.unit === 'theme') return r.label ? `${esc(r.label)} (${r.value.toFixed(0)}%)` : '–';
    return fmt(r.value, k.unit, compact);
  }
  function resultDelta(k, cur, prev) {
    if (k.unit === 'theme') {
      if (!cur.label || !prev.label) return '<span class="delta">–</span>';
      return `<span class="delta">${cur.label === prev.label ? 'same as last year' : 'was ' + esc(prev.label)}</span>`;
    }
    return deltaHTML(cur.value, prev.value, k);
  }
  function deltaHTML(cur, prev, k) {
    if (cur == null || prev == null) return '<span class="delta">–</span>';
    const d = cur - prev;
    const shown = k.unit === '%' || k.unit === 'hours' ? Math.round(d * 10) / 10 : Math.round(d);
    if (shown === 0) return '<span class="delta">no change</span>';
    if (k.dir === 'neutral') return `<span class="delta">${d > 0 ? '+' : '−'}${int(Math.abs(d))} vs last year</span>`;
    const better = k.dir === 'up' ? d > 0 : d < 0;
    const mag = k.unit === '%' ? `${Math.abs(d).toFixed(1)} pts` : k.unit === 'ETB' ? compactETB(Math.abs(d)) :
      k.unit === 'days' ? `${Math.round(Math.abs(d))} days` : k.unit === 'hours' ? `${Math.abs(d).toFixed(1)} h` : int(Math.abs(d));
    return `<span class="delta ${better ? 'better' : 'worse'}">${d > 0 ? '▲' : '▼'} ${mag} ${better ? 'better' : 'worse'}</span>`;
  }
  const STATUS = { good: ['✓', 'On target'], warning: ['!', 'Near target'], critical: ['✕', 'Off target'], none: ['–', 'No target'] };
  const pill = s => `<span class="pill ${s}"><span class="ic" aria-hidden="true">${STATUS[s][0]}</span>${STATUS[s][1]}</span>`;

  const filters = () => ({ division: state.division, type: state.type });
  const targetOf = k => (k.id in state.targets ? state.targets[k.id] : k.target);

  /* ---------- data ---------- */
  function load() {
    db = NS.generate(state.seed);
    ix = E.buildIndex(db);
  }
  function syncURL() {
    const p = new URLSearchParams();
    p.set('efy', state.efy); p.set('seed', state.seed);
    if (state.division) p.set('division', state.division);
    if (state.type) p.set('type', state.type);
    history.replaceState(null, '', `${location.pathname}?${p}`);
  }

  /* ---------- render ---------- */
  function render() {
    const fy = C.fiscalYear(state.efy), prev = C.fiscalYear(state.efy - 1), f = filters();
    const divName = state.division ? db.divisions.find(d => d.id === state.division).name : 'All divisions';
    $('period').textContent = `${fy.label} · ${C.ethLabel(fy.start)} to ${C.ethLabel(fy.end)} (${C.iso(fy.start)} to ${C.iso(fy.end)}) · ${divName} · ${state.type ? state.type + ' staff' : 'all staff'}`;

    const results = E.KPIS.map(k => ({ k, cur: k.fn(ix, fy, f), prev: k.fn(ix, prev, f) }));
    renderTiles(fy, prev, f, results);
    renderLifecycle(results);
    renderCharts(fy, f);
    renderTable(results, fy, f);
    renderRecords(fy, f);
    syncURL();
  }

  function renderTiles(fy, prev, f, results) {
    const hc = E.headcountOn(ix, fy.end, f), hcPrev = E.headcountOn(ix, prev.end, f);
    const by = id => results.find(r => r.k.id === id);
    const tiles = [
      { label: 'Headcount at year end', value: int(hc), delta: deltaHTML(hc, hcPrev, { dir: 'neutral', unit: 'count' }), status: null },
      ...['turnover', 'time_to_hire', 'vacancy_rate'].map(id => { const r = by(id);
        return { label: r.k.name, value: fmt(r.cur.value, r.k.unit, true), delta: deltaHTML(r.cur.value, r.prev.value, r.k),
          status: E.status(r.cur.value, targetOf(r.k), r.k.dir) }; }),
    ];
    $('tiles').innerHTML = tiles.map(t => `<div class="tile"><div class="k">${t.label}</div><div class="v">${t.value}</div>
      <div class="meta">${t.delta}${t.status ? pill(t.status) : ''}</div></div>`).join('');
  }

  function renderCharts(fy, f) {
    const hc = E.monthlyHeadcount(ix, fy, f);
    CH.line($('c-headcount'), { labels: hc.map(x => x.label), values: hc.map(x => x.value), name: 'Headcount', fmt: int, title: 'Headcount at month end' });
    const fl = E.monthlyFlows(ix, fy, f);
    CH.groupedBars($('c-flows'), { labels: fl.map(x => x.label), fmt: int, title: 'Hires and exits by month',
      series: [{ name: 'Hires', values: fl.map(x => x.hires), color: 'var(--series-1)' },
        { name: 'Exits', values: fl.map(x => x.exits), color: 'var(--series-2)' }] });
    const tk = E.KPIS.find(k => k.id === 'turnover');
    const tv = E.byDivision(ix, fy, { ...f, division: null }, 'turnover');
    CH.hBars($('c-turnover'), { rows: tv, fmt: v => `${v.toFixed(1)}%`, colors: tv.map(r => DIV_COLORS[r.id - 1]),
      target: targetOf(tk), title: 'Turnover by division' });
    const th = E.exitThemes(ix, fy, f).slice(0, 6);
    if (!th.length) $('c-themes').innerHTML = '<p class="empty">No exit interviews recorded for this selection.</p>';
    else CH.hBars($('c-themes'), { rows: th, fmt: int, title: 'Top reasons for leaving' });
  }

  function renderLifecycle(results) {
    $('lifecycle').innerHTML = E.STAGES.map((st, i) => {
      const items = results.filter(r => r.k.stage === st.name && r.k.core).map(({ k, cur }) => {
        const s = k.unit === 'theme' ? 'none' : E.status(cur.value, targetOf(k), k.dir);
        return `<button type="button" class="lc-kpi" data-goto="${k.id}">
          <span class="lc-name">${k.name}</span>
          <span class="lc-val"><span class="dot ${s}" aria-hidden="true"></span>${valueText(k, cur, true)}</span>
          <span class="sr-only">${STATUS[s][1]}</span></button>`;
      }).join('');
      return `<div class="stage"><div class="stage-head"><span class="num">${i + 1}</span><div>
        <div class="stage-name">${st.name}</div><div class="stage-sub">${st.sub}</div></div></div>${items}</div>`;
    }).join('');
  }

  function renderTable(results, fy, f) {
    const tb = $('kpi-table').querySelector('tbody');
    tb.innerHTML = E.STAGES.map((st, i) => {
      const head = `<tr class="stage-row"><td colspan="5"><b>${i + 1} · ${st.name}</b><span>${st.sub}</span></td></tr>`;
      return head + results.filter(r => r.k.stage === st.name).map(({ k, cur, prev }) => {
        const t = targetOf(k), s = k.unit === 'theme' ? 'none' : E.status(cur.value, t, k.dir), open = state.open.has(k.id);
        const targetCell = k.unit === 'theme' ? '<span class="delta">–</span>' :
          `<input type="number" step="any" data-target="${k.id}" value="${t ?? ''}" placeholder="none" aria-label="Target for ${k.name}">`;
        let row = `<tr class="kpi${open ? ' open' : ''}" id="kpi-${k.id}" data-id="${k.id}" tabindex="0" aria-expanded="${open}">
          <td>${k.name}${k.core ? '' : ' <span class="tag">supporting</span>'}</td><td class="num"><b>${valueText(k, cur)}</b></td>
          <td class="num">${resultDelta(k, cur, prev)}</td>
          <td class="num">${targetCell}</td>
          <td>${pill(s)}</td></tr>`;
        if (open) {
          const split = db.divisions.map(d => {
            const r = k.fn(ix, fy, { ...f, division: d.id });
            return `<span>${d.name}<b>${valueText(k, r, true)}</b></span>`;
          }).join('');
          row += `<tr class="detail"><td colspan="5"><div><b>Formula:</b> ${esc(k.formula)}</div>
            <div><b>This selection:</b> ${esc(cur.note)}.${t != null && k.dir ? ` Target is ${k.dir === 'down' ? 'a maximum' : 'a minimum'}.` : ''}</div>
            <div class="split">${split}</div></td></tr>`;
        }
        return row;
      }).join('');
    }).join('');
    $('defs').innerHTML = E.KPIS.map(k => `<dt>${k.name}</dt><dd>${esc(k.formula)}</dd>`).join('');
  }

  function recordsFor(fy, f) {
    const q = state.search.trim().toLowerCase();
    const divs = new Map(db.divisions.map(d => [d.id, d.name]));
    return db.employees.filter(e => E.match(e, f) && e.hire_date <= fy.end && (e.exit_date == null || e.exit_date >= fy.start))
      .filter(e => !q || `${e.full_name} ${e.title} ${e.exit_theme || ''} ${divs.get(e.division_id)}`.toLowerCase().includes(q))
      .sort((a, b) => b.hire_date - a.hire_date)
      .map(e => ({ ...e, division: divs.get(e.division_id) }));
  }
  function renderRecords(fy, f) {
    const rows = recordsFor(fy, f);
    const pages = Math.max(1, Math.ceil(rows.length / PAGE));
    state.page = Math.min(state.page, pages - 1);
    const slice = rows.slice(state.page * PAGE, state.page * PAGE + PAGE);
    $('emp-table').querySelector('tbody').innerHTML = slice.length ? slice.map(e => `<tr>
      <td>${e.id}</td><td>${esc(e.full_name)}</td><td>${esc(e.division)}</td><td>${esc(e.title)}</td><td>${e.emp_type}</td>
      <td title="${C.iso(e.hire_date)}">${C.ethLabel(e.hire_date)}</td>
      <td title="${C.iso(e.probation_end)}">${e.probation_end ? C.ethLabel(e.probation_end) : '–'}</td>
      <td title="${C.iso(e.exit_date)}">${e.exit_date && e.exit_date <= fy.end ? C.ethLabel(e.exit_date) + ` (${e.exit_type})` : '–'}</td>
      <td>${e.exit_date && e.exit_date <= fy.end ? esc(e.exit_theme || '–') : '–'}</td></tr>`).join('')
      : '<tr><td colspan="9" class="empty">No matching employees.</td></tr>';
    $('page-info').textContent = `${rows.length ? state.page * PAGE + 1 : 0}–${Math.min(rows.length, (state.page + 1) * PAGE)} of ${int(rows.length)}`;
    $('prev').disabled = state.page === 0;
    $('next').disabled = state.page >= pages - 1;
  }

  function downloadCSV() {
    const fy = C.fiscalYear(state.efy);
    const rows = recordsFor(fy, filters());
    const cols = ['id', 'full_name', 'division', 'title', 'emp_type', 'hire_date', 'probation_end', 'exit_date', 'exit_type', 'regretted', 'exit_theme'];
    const cell = v => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [cols.join(',')].concat(rows.map(e => cols.map(c =>
      cell(['hire_date', 'probation_end', 'exit_date'].includes(c) ? C.iso(e[c]) : e[c])).join(',')));
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = `employees_EFY${state.efy}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ---------- wiring ---------- */
  function initControls() {
    $('f-efy').innerHTML = YEARS.map(y => `<option value="${y}">EFY ${y} (${y + 7}/${String(y + 8).slice(2)})</option>`).join('');
    $('f-efy').value = state.efy;
    $('f-div').innerHTML = '<option value="">All divisions</option>' + db.divisions.map(d => `<option value="${d.id}">${d.name}</option>`).join('');
    $('f-div').value = state.division || '';
    $('f-type').value = state.type || '';
    $('f-seed').value = state.seed;

    $('f-efy').onchange = e => { state.efy = Number(e.target.value); state.page = 0; render(); };
    $('f-div').onchange = e => { state.division = e.target.value ? Number(e.target.value) : null; state.page = 0; render(); };
    $('f-type').onchange = e => { state.type = e.target.value || null; state.page = 0; render(); };
    $('regen').onclick = () => {
      const typed = Number($('f-seed').value);
      state.seed = typed && typed !== state.seed ? typed : Math.floor(Math.random() * 99999) + 1;
      $('f-seed').value = state.seed; state.page = 0; load(); render();
    };
    $('search').oninput = e => { state.search = e.target.value; state.page = 0; renderRecords(C.fiscalYear(state.efy), filters()); };
    $('prev').onclick = () => { state.page--; renderRecords(C.fiscalYear(state.efy), filters()); };
    $('next').onclick = () => { state.page++; renderRecords(C.fiscalYear(state.efy), filters()); };
    $('csv').onclick = downloadCSV;
    $('reset-targets').onclick = () => { state.targets = {}; store.set('hrkpi.targets', {}); render(); };

    $('lifecycle').addEventListener('click', e => {
      const b = e.target.closest('[data-goto]'); if (!b) return;
      state.open.add(b.dataset.goto); render();
      const row = $('kpi-' + b.dataset.goto);
      row.scrollIntoView({ behavior: 'smooth', block: 'center' }); row.focus({ preventScroll: true });
    });
    const tb = $('kpi-table').querySelector('tbody');
    const toggle = tr => { const id = tr.dataset.id; state.open.has(id) ? state.open.delete(id) : state.open.add(id); render(); };
    tb.addEventListener('click', e => { if (e.target.closest('input')) return; const tr = e.target.closest('tr.kpi'); if (tr) toggle(tr); });
    tb.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('tr.kpi')) { e.preventDefault(); toggle(e.target); } });
    tb.addEventListener('change', e => {
      const id = e.target.dataset.target; if (!id) return;
      const v = e.target.value.trim();
      state.targets[id] = v === '' ? null : Number(v);
      store.set('hrkpi.targets', state.targets); render();
    });

    const saved = store.get('hrkpi.theme', null);
    if (saved) document.documentElement.dataset.theme = saved;
    const isDark = () => document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark'
      : matchMedia('(prefers-color-scheme: dark)').matches;
    const label = () => { $('theme').textContent = isDark() ? 'Light mode' : 'Dark mode'; };
    label();
    $('theme').onclick = () => { const t = isDark() ? 'light' : 'dark'; document.documentElement.dataset.theme = t; store.set('hrkpi.theme', t); label(); };

    let rt; window.addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(() => renderCharts(C.fiscalYear(state.efy), filters()), 150); });
  }

  load();
  initControls();
  render();
})(window.HRKPI);
