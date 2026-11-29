/*
 * HR KPI engine - mirrors backend/kpi_engine.py.
 * Every KPI: fn(ix, fy, f) -> { value, ...detail }
 *   ix = index built from the database (buildIndex)
 *   fy = fiscal year object from cal.fiscalYear(N)
 *   f  = { division: id | null, type: 'permanent' | 'temporary' | null }
 */
(function (NS) {
  'use strict';
  const C = NS.cal;

  function buildIndex(db) {
    const emp = new Map(db.employees.map(e => [e.id, e]));
    const pos = new Map(db.positions.map(p => [p.id, p]));
    const occupants = new Map();
    for (const e of db.employees) {
      if (!occupants.has(e.position_id)) occupants.set(e.position_id, []);
      occupants.get(e.position_id).push(e);
    }
    const payrollByPeriod = new Map();
    for (const p of db.payroll) {
      if (!payrollByPeriod.has(p.period)) payrollByPeriod.set(p.period, []);
      payrollByPeriod.get(p.period).push(p);
    }
    return { db, emp, pos, occupants, payrollByPeriod };
  }

  const match = (row, f) => (f.division == null || row.division_id === f.division) &&
    (f.type == null || row.emp_type === f.type);
  const pct = (n, d) => (d ? (100 * n) / d : null);
  const active = (e, day) => e.hire_date <= day && (e.exit_date == null || e.exit_date > day);
  const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  /* ---------- building blocks ---------- */
  function headcountOn(ix, day, f) {
    let n = 0; for (const e of ix.db.employees) if (match(e, f) && active(e, day)) n++; return n;
  }
  function avgHeadcount(ix, fy, f) {
    return fy.monthEnds.reduce((s, d) => s + headcountOn(ix, d, f), 0) / fy.monthEnds.length;
  }
  function exitsIn(ix, fy, f, pred = () => true) {
    return ix.db.employees.filter(e => match(e, f) && e.exit_date != null &&
      e.exit_date >= fy.start && e.exit_date <= fy.end && pred(e));
  }
  function openPositions(ix, day, f) {
    return ix.db.positions.filter(p => match(p, f) && p.approved_date <= day &&
      (p.closed_date == null || p.closed_date > day)).map(p => {
      const occ = ix.occupants.get(p.id) || [];
      const filled = occ.some(e => active(e, day));
      const exits = occ.filter(e => e.exit_date != null && e.exit_date <= day).map(e => e.exit_date);
      return { p, filled, vacantSince: exits.length ? Math.max(...exits) : p.approved_date };
    });
  }
  function staffCost(ix, fy, f) {
    let payroll = 0;
    for (const k of fy.keys) for (const p of ix.payrollByPeriod.get(k) || []) {
      const e = ix.emp.get(p.employee_id);
      if (match(e, f)) payroll += p.gross + p.allowances + p.overtime + p.employer_pension + p.bonus + p.benefits;
    }
    let training = 0;
    for (const t of ix.db.training) if (t.train_date >= fy.start && t.train_date <= fy.end && match(ix.emp.get(t.employee_id), f)) training += t.cost;
    return { payroll, training, total: payroll + training };
  }
  function revenue(ix, fy, f) {
    const keys = new Set(fy.keys);
    return ix.db.revenue.filter(r => keys.has(r.period) && (f.division == null || r.division_id === f.division))
      .reduce((s, r) => s + r.amount, 0);
  }
  function filledReqs(ix, fy, f) {
    return ix.db.requisitions.filter(r => r.offer_accepted_date != null && r.offer_accepted_date >= fy.start &&
      r.offer_accepted_date <= fy.end && match(ix.pos.get(r.position_id), f));
  }
  function reviewsDue(ix, fy, f) {
    return ix.db.reviews.filter(r => r.due_date >= fy.start && r.due_date <= fy.end && match(ix.emp.get(r.employee_id), f));
  }

  /* ---------- KPIs ---------- */
  const K = {};
  K.headcount_budget = (ix, fy, f) => {
    const rows = openPositions(ix, fy.end, f);
    const hc = headcountOn(ix, fy.end, f);
    return { value: pct(hc, rows.length), num: hc, den: rows.length,
      note: `${hc} people in post / ${rows.length} budgeted positions on ${C.iso(fy.end)}. Over 100% means over budget` };
  };
  K.exit_themes = (ix, fy, f) => {
    const ex = exitsIn(ix, fy, f, e => e.exit_theme != null);
    const counts = {};
    ex.forEach(e => { counts[e.exit_theme] = (counts[e.exit_theme] || 0) + 1; });
    const top = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    if (!top.length) return { value: null, label: null, note: 'No exit interviews recorded' };
    return { value: pct(top[0][1], ex.length), label: top[0][0],
      note: top.slice(0, 3).map(([t, n]) => `${t} ${n} (${pct(n, ex.length).toFixed(0)}%)`).join(', ') + ` of ${ex.length} exit interviews` };
  };
  K.vacancy_rate = (ix, fy, f) => {
    const rows = openPositions(ix, fy.end, f); const vacant = rows.filter(x => !x.filled).length;
    return { value: pct(vacant, rows.length), num: vacant, den: rows.length, note: `${vacant} vacant of ${rows.length} approved positions on ${C.iso(fy.end)}` };
  };
  K.vacancies_60 = (ix, fy, f) => {
    const n = openPositions(ix, fy.end, f).filter(x => !x.filled && fy.end - x.vacantSince > 60).length;
    return { value: n, note: `${n} positions vacant for more than 60 days` };
  };
  K.cost_per_head = (ix, fy, f) => {
    const c = staffCost(ix, fy, f), a = avgHeadcount(ix, fy, f);
    return { value: a ? c.total / a : null, num: c.total, den: a, note: `ETB ${fmtInt(c.total)} staff cost / ${a.toFixed(1)} average headcount` };
  };
  K.time_to_hire = (ix, fy, f) => {
    const days = filledReqs(ix, fy, f).map(r => r.offer_accepted_date - r.approved_date);
    const avg = days.length ? days.reduce((s, x) => s + x, 0) / days.length : null;
    return { value: median(days), note: `${days.length} hires, average ${avg == null ? '-' : avg.toFixed(1)} days` };
  };
  K.cost_per_hire = (ix, fy, f) => {
    const rows = filledReqs(ix, fy, f); const total = rows.reduce((s, r) => s + r.recruitment_cost, 0);
    return { value: rows.length ? total / rows.length : null, note: `ETB ${fmtInt(total)} recruitment spend / ${rows.length} hires` };
  };
  K.offer_acceptance = (ix, fy, f) => {
    const rows = filledReqs(ix, fy, f); const made = rows.reduce((s, r) => s + r.offers_made, 0);
    const acc = rows.reduce((s, r) => s + r.offers_accepted, 0);
    return { value: pct(acc, made), note: `${acc} accepted of ${made} offers made` };
  };
  K.retention_90 = (ix, fy, f) => {
    const cohort = ix.db.employees.filter(e => match(e, f) && e.hire_date + 90 >= fy.start && e.hire_date + 90 <= fy.end &&
      e.hire_date >= ix.db.meta.start + 1);
    const kept = cohort.filter(e => e.exit_date == null || e.exit_date > e.hire_date + 90).length;
    return { value: pct(kept, cohort.length), note: `${kept} of ${cohort.length} new hires still employed on day 90` };
  };
  K.probation_pass = (ix, fy, f) => {
    const cohort = ix.db.employees.filter(e => match(e, f) && e.probation_end != null && e.probation_end >= fy.start &&
      e.probation_end <= fy.end && e.hire_date >= ix.db.meta.start + 1);
    const failed = cohort.filter(e => e.exit_date != null && e.exit_date <= e.probation_end);
    const byCo = failed.filter(e => e.exit_type === 'involuntary').length;
    return { value: pct(cohort.length - failed.length, cohort.length),
      note: `${cohort.length - failed.length} of ${cohort.length} confirmed; ${byCo} let go, ${failed.length - byCo} resigned` };
  };
  K.goals_achieved = (ix, fy, f) => {
    const rows = reviewsDue(ix, fy, f).filter(r => r.completed_date != null);
    const met = rows.reduce((s, r) => s + r.goals_met, 0), tot = rows.reduce((s, r) => s + r.goals_total, 0);
    return { value: pct(met, tot), note: `${met} of ${tot} goals met across ${rows.length} completed reviews` };
  };
  K.reviews_on_time = (ix, fy, f) => {
    const rows = reviewsDue(ix, fy, f); const ok = rows.filter(r => r.completed_date != null && r.completed_date <= r.due_date).length;
    return { value: pct(ok, rows.length), note: `${ok} of ${rows.length} reviews completed by the due date` };
  };
  K.training_hours = (ix, fy, f) => {
    let h = 0; for (const t of ix.db.training) if (t.train_date >= fy.start && t.train_date <= fy.end && match(ix.emp.get(t.employee_id), f)) h += t.hours;
    const a = avgHeadcount(ix, fy, f);
    return { value: a ? h / a : null, note: `${fmtInt(h)} training hours / ${a.toFixed(1)} average headcount` };
  };
  K.promotion_rate = (ix, fy, f) => {
    const n = ix.db.promotions.filter(p => p.promo_date >= fy.start && p.promo_date <= fy.end && match(ix.emp.get(p.employee_id), f)).length;
    const a = avgHeadcount(ix, fy, f);
    return { value: pct(n, a), note: `${n} internal promotions / ${a.toFixed(1)} average headcount` };
  };
  K.turnover = (ix, fy, f) => {
    const a = avgHeadcount(ix, fy, f), ex = exitsIn(ix, fy, f), vol = ex.filter(e => e.exit_type === 'voluntary').length;
    return { value: pct(ex.length, a), note: `${ex.length} exits (${vol} voluntary) / ${a.toFixed(1)} average headcount` };
  };
  K.payroll_revenue = (ix, fy, f) => {
    if (f.type != null) return { value: null, note: 'Revenue cannot be split by contract type' };
    const c = staffCost(ix, fy, f), rev = revenue(ix, fy, f);
    return { value: pct(c.total, rev), note: `ETB ${fmtInt(c.total)} staff cost / ETB ${fmtInt(rev)} revenue` };
  };
  K.revenue_per_head = (ix, fy, f) => {
    if (f.type != null) return { value: null, note: 'Revenue cannot be split by contract type' };
    const rev = revenue(ix, fy, f), a = avgHeadcount(ix, fy, f);
    return { value: a ? rev / a : null, note: `ETB ${fmtInt(rev)} revenue / ${a.toFixed(1)} average headcount` };
  };
  K.regretted = (ix, fy, f) => {
    const a = avgHeadcount(ix, fy, f), n = exitsIn(ix, fy, f, e => e.regretted === 1).length;
    return { value: pct(n, a), note: `${n} regretted exits / ${a.toFixed(1)} average headcount` };
  };

  function fmtInt(n) { return Math.round(n).toLocaleString('en-US'); }

  /* ---------- registry ---------- */
  const STAGES = [
    { name: 'Workforce planning', sub: 'Headcount vs budget' },
    { name: 'Recruitment', sub: 'Requisition to offer' },
    { name: 'Onboarding', sub: 'Probation, first 90 days' },
    { name: 'Performance', sub: 'Goals, reviews, feedback' },
    { name: 'Learning and growth', sub: 'Training, promotions' },
    { name: 'Reward and retention', sub: 'Pay, benefits, engagement' },
    { name: 'Exit', sub: 'Resignation to clearance' },
  ];
  // core: the headline KPIs for each stage. Supporting KPIs add context in the scorecard.
  const KPIS = [
    { id: 'headcount_budget', stage: 'Workforce planning', name: 'Headcount vs budget', unit: '%', target: 95, dir: 'up', core: true,
      formula: 'People in post ÷ approved, budgeted positions × 100, on the last day of the year. Over 100% means over budget.' },
    { id: 'vacancy_rate', stage: 'Workforce planning', name: 'Vacancy rate', unit: '%', target: 10, dir: 'down', core: true,
      formula: 'Vacant approved positions ÷ approved positions × 100, measured on the last day of the year.' },
    { id: 'cost_per_head', stage: 'Workforce planning', name: 'Staff cost per head', unit: 'ETB', target: null, dir: 'down', core: true,
      formula: '(Gross + allowances + overtime + employer pension + bonus + benefits + training) ÷ average headcount.' },
    { id: 'vacancies_60', stage: 'Workforce planning', name: 'Vacancies open > 60 days', unit: 'count', target: 10, dir: 'down', core: false,
      formula: 'Vacant positions where days since the last occupant left (or since approval) > 60.' },
    { id: 'time_to_hire', stage: 'Recruitment', name: 'Time to hire', unit: 'days', target: 30, dir: 'down', core: true,
      formula: 'Median days from requisition approved to offer accepted, for hires closed in the year.' },
    { id: 'cost_per_hire', stage: 'Recruitment', name: 'Cost per hire', unit: 'ETB', target: 10000, dir: 'down', core: true,
      formula: 'Recruitment spend (ads, agency, interviews) on filled requisitions ÷ number of hires.' },
    { id: 'offer_acceptance', stage: 'Recruitment', name: 'Offer acceptance', unit: '%', target: 80, dir: 'up', core: true,
      formula: 'Offers accepted ÷ offers made, for requisitions filled in the year.' },
    { id: 'retention_90', stage: 'Onboarding', name: '90-day retention', unit: '%', target: 90, dir: 'up', core: true,
      formula: 'Of hires whose 90th day falls in the year, % still employed on day 90.' },
    { id: 'probation_pass', stage: 'Onboarding', name: 'Probation pass rate', unit: '%', target: 85, dir: 'up', core: true,
      formula: 'Of probations ending in the year (60 working days, Proclamation 1156/2019), % confirmed. Permanent staff only.' },
    { id: 'goals_achieved', stage: 'Performance', name: '% of goals achieved', unit: '%', target: 75, dir: 'up', core: true,
      formula: 'Goals met ÷ goals set, across completed reviews due in the year.' },
    { id: 'reviews_on_time', stage: 'Performance', name: 'Review completion on time', unit: '%', target: 90, dir: 'up', core: true,
      formula: 'Reviews completed on or before the due date ÷ reviews due in the year.' },
    { id: 'training_hours', stage: 'Learning and growth', name: 'Training hours per employee', unit: 'hours', target: 16, dir: 'up', core: true,
      formula: 'Training hours delivered in the year ÷ average headcount.' },
    { id: 'promotion_rate', stage: 'Learning and growth', name: 'Internal promotion rate', unit: '%', target: 5, dir: 'up', core: true,
      formula: 'Internal promotions in the year ÷ average headcount × 100.' },
    { id: 'turnover', stage: 'Reward and retention', name: 'Turnover rate', unit: '%', target: 20, dir: 'down', core: true,
      formula: 'All exits in the year ÷ average headcount × 100. Average headcount = mean of the 12 month-end counts.' },
    { id: 'payroll_revenue', stage: 'Reward and retention', name: 'Payroll as % of revenue', unit: '%', target: 22, dir: 'down', core: true,
      formula: 'Total staff cost (payroll, pension, benefits, training) ÷ revenue × 100. Not available when filtering by contract type.' },
    { id: 'revenue_per_head', stage: 'Reward and retention', name: 'Revenue per head', unit: 'ETB', target: null, dir: 'up', core: false,
      formula: 'Revenue ÷ average headcount.' },
    { id: 'regretted', stage: 'Exit', name: 'Regretted attrition', unit: '%', target: 6, dir: 'down', core: true,
      formula: 'Voluntary exits of people the company wanted to keep ÷ average headcount × 100.' },
    { id: 'exit_themes', stage: 'Exit', name: 'Exit interview themes', unit: 'theme', target: null, dir: null, core: true,
      formula: 'Most common reason given in exit interviews, as a share of voluntary leavers interviewed in the year.' },
  ];
  KPIS.forEach(k => { k.fn = K[k.id]; });

  function status(value, target, dir, tol = 0.1) {
    if (value == null || target == null) return 'none';
    const good = dir === 'down' ? value <= target : value >= target;
    if (good) return 'good';
    return Math.abs(value - target) / Math.max(Math.abs(target), 1e-9) <= tol ? 'warning' : 'critical';
  }

  /* ---------- series for charts ---------- */
  function monthlyHeadcount(ix, fy, f) {
    return fy.months.map((m, i) => ({ label: m.label, value: headcountOn(ix, fy.monthEnds[i], f) }));
  }
  function monthlyFlows(ix, fy, f) {
    return fy.months.map(m => {
      let hires = 0, exits = 0;
      for (const e of ix.db.employees) {
        if (!match(e, f)) continue;
        if (e.hire_date >= m.start && e.hire_date <= m.end) hires++;
        if (e.exit_date != null && e.exit_date >= m.start && e.exit_date <= m.end) exits++;
      }
      return { label: m.label, hires, exits };
    });
  }
  function byDivision(ix, fy, f, kpiId) {
    return ix.db.divisions.map(d => ({ id: d.id, label: d.name, value: K[kpiId](ix, fy, { ...f, division: d.id }).value }));
  }
  function exitThemes(ix, fy, f) {
    const counts = {};
    exitsIn(ix, fy, f, e => e.exit_theme != null).forEach(e => { counts[e.exit_theme] = (counts[e.exit_theme] || 0) + 1; });
    return Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value }));
  }

  NS.engine = { buildIndex, STAGES, KPIS, K, status, headcountOn, avgHeadcount, exitsIn, monthlyHeadcount,
    monthlyFlows, byDivision, exitThemes, match };
})(typeof window !== 'undefined' ? window.HRKPI : globalThis.HRKPI);
