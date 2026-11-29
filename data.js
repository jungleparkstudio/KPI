/*
 * Demo data generator. Produces the same tables as backend/kpi_engine.py:
 * divisions, positions, employees, requisitions, payroll, reviews, training,
 * promotions, revenue. Seeded, so the same seed always gives the same company.
 *
 * Story built into the data: a new recruitment process launched in EFY 2018,
 * so time to hire and review completion improve versus EFY 2017.
 */
(function (NS) {
  'use strict';
  const C = NS.cal;

  function rng(seed) {                       // mulberry32
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const DIVISIONS = [
    { id: 1, name: 'Duty-free', positions: 170, temp: 0.35, attrition: 0.24, early: 0.10,
      fill: [20, 75], salary: [9000, 32000], revPerHead: 230000, otRate: 0.03,
      themes: { Workload: 4, Pay: 3, 'Shift hours': 3, Manager: 2, 'Career growth': 1 } },
    { id: 2, name: 'Electronics', positions: 360, temp: 0.20, attrition: 0.17, early: 0.07,
      fill: [18, 65], salary: [8000, 38000], revPerHead: 165000, otRate: 0.02,
      themes: { Pay: 4, 'Career growth': 4, Manager: 2, Relocation: 1 } },
    { id: 3, name: 'Real estate', positions: 110, temp: 0.12, attrition: 0.10, early: 0.05,
      fill: [25, 90], salary: [10000, 55000], revPerHead: 190000, otRate: 0.0,
      themes: { 'Career growth': 3, Pay: 2, Relocation: 2, Manager: 1 } },
    { id: 4, name: 'Manufacturing', positions: 1250, temp: 0.40, attrition: 0.19, early: 0.12,
      fill: [12, 50], salary: [5500, 26000], revPerHead: 115000, otRate: 0.08,
      themes: { Pay: 5, Workload: 3, Commute: 3, Manager: 2, Relocation: 1 } },
  ];
  const TITLES = {
    1: ['Sales associate', 'Cashier', 'Shift supervisor', 'Store manager', 'Stock controller'],
    2: ['Sales executive', 'Technician', 'Warehouse clerk', 'Dealer manager', 'Accountant'],
    3: ['Property officer', 'Facility technician', 'Leasing manager', 'Security supervisor'],
    4: ['Machine operator', 'Line supervisor', 'Quality inspector', 'Maintenance technician', 'Store keeper'],
  };
  const FIRST = ['Abebe', 'Almaz', 'Bethlehem', 'Dawit', 'Eyerusalem', 'Fikirte', 'Getachew', 'Hana',
    'Kebede', 'Liya', 'Meron', 'Mekdes', 'Nahom', 'Rahel', 'Samuel', 'Selam', 'Tewodros', 'Tigist',
    'Yonas', 'Zewdu', 'Hirut', 'Biniam', 'Kalkidan', 'Mulugeta', 'Saba', 'Abel', 'Ruth', 'Henok',
    'Lidya', 'Yared', 'Aster', 'Bereket', 'Feven', 'Gelila', 'Haile', 'Mahlet', 'Robel', 'Sara'];

  function pickWeighted(r, weights) {
    const entries = Object.entries(weights);
    let t = r() * entries.reduce((s, [, w]) => s + w, 0);
    for (const [k, w] of entries) { t -= w; if (t <= 0) return k; }
    return entries[0][0];
  }
  const between = (r, a, b) => Math.round(a + r() * (b - a));

  function generate(seed = 2017) {
    const r = rng(seed);
    const W0 = C.fiscalYear(2014).start;            // history starts EFY 2014 (Jul 2021)
    const PAY0 = C.fiscalYear(2015).start;          // payroll / revenue kept from EFY 2015
    const WE = C.fiscalYear(2018).end;              // data runs to end of EFY 2018 (Jul 2026)
    const NEW_PROCESS = C.fiscalYear(2018).start;   // improved recruitment from EFY 2018
    const holidays = C.holidaySet(2014, 2027);

    const db = { divisions: DIVISIONS.map(d => ({ id: d.id, name: d.name })), positions: [],
      employees: [], requisitions: [], payroll: [], reviews: [], training: [], promotions: [],
      revenue: [], meta: { seed, start: W0, end: WE, payrollStart: PAY0 } };
    let pid = 0, eid = 0, rid = 0;

    function hire(div, pos, hireDay, viaReq) {
      eid += 1;
      const type = pos.emp_type;
      const probation = type === 'permanent' ? C.addWorkingDays(hireDay, 60, holidays) : null;
      let exit = null, exitType = null, regretted = 0, theme = null;
      const early = div.early * (type === 'temporary' ? 1.5 : 1);
      const u = r();
      if (viaReq && u < early) {                                   // leaves in first 90 days
        exit = hireDay + between(r, 8, 85); exitType = 'voluntary';
      } else if (viaReq && type === 'permanent' && u < early + 0.05) { // fails probation
        exit = probation; exitType = 'involuntary';
      } else {
        const rate = div.attrition * (type === 'temporary' ? 1.4 : 1);
        exit = hireDay + 100 + Math.round(-Math.log(1 - r()) / rate * 365);
        exitType = r() < 0.78 ? 'voluntary' : 'involuntary';
      }
      if (exit > WE) { exit = null; exitType = null; }
      if (exitType === 'voluntary') {
        regretted = r() < 0.35 ? 1 : 0;
        theme = r() < 0.85 ? pickWeighted(r, div.themes) : null;
      }
      const name = `${FIRST[Math.floor(r() * FIRST.length)]} ${FIRST[Math.floor(r() * FIRST.length)]}`;
      const emp = { id: eid, full_name: name, division_id: div.id, position_id: pos.id, title: pos.title,
        emp_type: type, hire_date: hireDay, probation_end: probation, exit_date: exit,
        exit_type: exitType, regretted, exit_theme: theme,
        base_salary: between(r, div.salary[0], div.salary[1]) };
      db.employees.push(emp);
      return emp;
    }

    for (const div of DIVISIONS) {
      for (let i = 0; i < div.positions; i++) {
        pid += 1;
        const isNew = r() < 0.15;
        const approved = isNew ? W0 + between(r, 0, WE - W0 - 60) : W0 - between(r, 200, 2500);
        const pos = { id: pid, division_id: div.id, title: TITLES[div.id][Math.floor(r() * TITLES[div.id].length)],
          emp_type: r() < div.temp ? 'temporary' : 'permanent', approved_date: approved, closed_date: null };
        db.positions.push(pos);

        let cursor;
        if (!isNew) {                                            // seat already occupied in Jul 2021
          const e = hire(div, pos, approved + between(r, 0, Math.max(1, W0 - approved - 1)), false);
          if (e.exit_date == null) continue;
          cursor = e.exit_date;
        } else cursor = approved;

        while (cursor < WE) {
          rid += 1;
          const reqApproved = cursor + between(r, 0, 12);
          let fillDays = between(r, div.fill[0], div.fill[1]);
          if (reqApproved >= NEW_PROCESS) fillDays = Math.round(fillDays * 0.72);
          const accepted = reqApproved + fillDays;
          const cost = between(r, 2500, 9000) + (r() < 0.1 ? between(r, 25000, 60000) : 0);
          if (r() < 0.04 && reqApproved < WE) {                 // seat cancelled -> position closed
            db.requisitions.push({ id: rid, position_id: pos.id, approved_date: reqApproved, offers_made: 0,
              offers_accepted: 0, offer_accepted_date: null, recruitment_cost: Math.round(cost / 3) });
            pos.closed_date = reqApproved + between(r, 20, 60);
            break;
          }
          if (accepted > WE) {                                   // still open at end of data
            db.requisitions.push({ id: rid, position_id: pos.id, approved_date: reqApproved,
              offers_made: r() < 0.4 ? 1 : 0, offers_accepted: 0, offer_accepted_date: null,
              recruitment_cost: Math.round(cost / 2) });
            break;
          }
          const offers = r() < 0.72 ? 1 : (r() < 0.7 ? 2 : 3);
          db.requisitions.push({ id: rid, position_id: pos.id, approved_date: reqApproved, offers_made: offers,
            offers_accepted: 1, offer_accepted_date: accepted, recruitment_cost: cost });
          const start = accepted + between(r, 7, 30);
          if (start > WE) break;
          const e = hire(div, pos, start, true);
          if (e.exit_date == null) break;
          cursor = e.exit_date;
        }
      }
    }

    /* payroll, reviews, training, promotions */
    const months = C.monthsBetween(PAY0, WE);
    const fyList = [2015, 2016, 2017, 2018].map(C.fiscalYear);
    for (const e of db.employees) {
      const div = DIVISIONS[e.division_id - 1];
      const last = e.exit_date == null ? WE : e.exit_date;
      if (last < PAY0) continue;
      for (const mo of months) {
        if (mo.end < e.hire_date || mo.start > last) continue;
        const days = Math.min(mo.end, last) - Math.max(mo.start, e.hire_date) + 1;
        const frac = Math.min(1, days / (mo.end - mo.start + 1));
        const years = Math.max(0, C.fiscalYearOf(mo.start) - C.fiscalYearOf(e.hire_date));
        const gross = Math.round(e.base_salary * Math.pow(1.08, years) * frac);
        const bonus = (mo.m === 1 && e.emp_type === 'permanent' && r() < 0.5) ? Math.round(gross * 0.5) : 0;
        db.payroll.push({ employee_id: e.id, period: mo.key, gross,
          allowances: Math.round(gross * 0.15), overtime: Math.round(gross * div.otRate * r() * 2),
          employer_pension: e.emp_type === 'permanent' ? Math.round(gross * 0.11) : 0,
          bonus, benefits: Math.round(600 * frac) });
      }
      for (const fy of fyList) {
        const improved = fy.efy >= 2018 ? 0.1 : 0;
        for (const [cycle, due] of [[`EFY${fy.efy}-mid`, C.fromEthiopian(fy.efy, 5, 30)], [`EFY${fy.efy}-end`, fy.end]]) {
          if (e.hire_date > due - 90 || (e.exit_date != null && e.exit_date <= due) || e.emp_type === 'temporary') continue;
          const onTime = r() < 0.72 + improved + (e.division_id === 3 ? 0.08 : 0);
          const done = onTime ? due - between(r, 0, 14) : (r() < 0.85 ? due + between(r, 3, 45) : null);
          const total = between(r, 3, 6);
          let met = 0; for (let g = 0; g < total; g++) if (r() < 0.68 + improved / 2) met++;
          db.reviews.push({ employee_id: e.id, cycle, due_date: due, completed_date: done,
            goals_total: total, goals_met: done == null ? null : met });
        }
        if (e.hire_date <= fy.end && (e.exit_date == null || e.exit_date >= fy.start)) {
          const sessions = Math.floor(r() * (e.emp_type === 'permanent' ? 4 : 2) + (fy.efy >= 2018 ? 0.4 : 0));
          for (let s = 0; s < sessions; s++) {
            const lo = Math.max(fy.start, e.hire_date), hi = Math.min(fy.end, last);
            if (hi <= lo) break;
            const hours = [4, 8, 8, 16, 24][Math.floor(r() * 5)];
            db.training.push({ employee_id: e.id, train_date: between(r, lo, hi), hours, cost: hours * between(r, 250, 600) });
          }
          if (e.emp_type === 'permanent' && r() < 0.07 && e.hire_date < fy.start - 180) {
            const hi = Math.min(fy.end, last);
            if (hi > fy.start) db.promotions.push({ employee_id: e.id, promo_date: between(r, fy.start, hi) });
          }
        }
      }
    }

    /* revenue: driven by active headcount with seasonality (Meskerem, Tahsas peaks) */
    for (const div of DIVISIONS) {
      for (const mo of months) {
        let hc = 0;
        for (const e of db.employees) if (e.division_id === div.id && e.hire_date <= mo.end && (e.exit_date == null || e.exit_date > mo.end)) hc++;
        const season = [1, 4].includes(mo.m) ? 1.18 : (mo.m === 10 ? 0.92 : 1);
        db.revenue.push({ division_id: div.id, period: mo.key,
          amount: Math.round(hc * div.revPerHead * season * (0.9 + r() * 0.2)) });
      }
    }
    return db;
  }

  NS.generate = generate;
  NS.DIVISIONS = DIVISIONS;
})(typeof window !== 'undefined' ? window.HRKPI : globalThis.HRKPI);
