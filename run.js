/* Smoke + correctness tests. Run: node tests/run.js */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.join(__dirname, '..', 'assets');
for (const f of ['ethiopian.js', 'data.js', 'engine.js']) vm.runInThisContext(fs.readFileSync(path.join(root, f), 'utf8'), { filename: f });
const { cal: C, generate, engine: E } = globalThis.HRKPI;

let failures = 0;
const check = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) failures++; };

// Calendar
check(C.iso(C.fromEthiopian(2017, 1, 1)) === '2024-09-11', 'Enkutatash 2017 E.C. = 2024-09-11');
check(C.iso(C.fiscalYear(2017).start) === '2024-07-08' && C.iso(C.fiscalYear(2017).end) === '2025-07-07', 'EFY 2017 = 8 Jul 2024 - 7 Jul 2025');
check(C.fiscalYear(2017).months.length === 12, 'EFY has 12 reporting months (Pagume folded into Nehase)');
let bad = 0;
for (let n = C.dayFromYMD(2000, 1, 1); n < C.dayFromYMD(2035, 1, 1); n++) { const e = C.toEthiopian(n); if (C.fromEthiopian(e.year, e.month, e.day) !== n) bad++; }
check(bad === 0, 'Gregorian <-> Ethiopian round trip, 2000-2035');
const hol = C.holidaySet(2024, 2025);
const pe = C.addWorkingDays(C.dayFromYMD(2024, 7, 8), 60, hol);
let wd = 0; for (let d = C.dayFromYMD(2024, 7, 8); d <= pe; d++) if (C.weekday(d) !== 0 && !hol.has(d)) wd++;
check(wd === 60, `Probation from 2024-07-08 ends ${C.iso(pe)} = exactly 60 working days`);

// Data + KPIs
const t0 = Date.now();
const db = generate(2017);
const ix = E.buildIndex(db);
console.log(`generated ${db.employees.length} employees, ${db.payroll.length} payroll rows in ${Date.now() - t0} ms`);
check(generate(2017).employees.length === db.employees.length, 'Generator is deterministic for a seed');

for (const N of [2016, 2017, 2018]) {
  const fy = C.fiscalYear(N);
  const t1 = Date.now();
  const rows = E.KPIS.map(k => ({ k, r: k.fn(ix, fy, { division: null, type: null }) }));
  console.log(`\nEFY ${N}  (${Date.now() - t1} ms)`);
  for (const { k, r } of rows) console.log(`  ${k.name.padEnd(30)} ${r.value == null ? '-' : r.value.toFixed(1).padStart(12)}  ${E.status(r.value, k.target, k.dir)}`);
  check(rows.every(({ r }) => r.value == null || Number.isFinite(r.value)), `EFY ${N}: all KPI values finite`);
  const hc = E.headcountOn(ix, fy.end, { division: null, type: null });
  const parts = db.divisions.reduce((s, d) => s + E.headcountOn(ix, fy.end, { division: d.id, type: null }), 0);
  check(hc === parts, `EFY ${N}: division headcounts sum to group (${hc})`);
  const types = ['permanent', 'temporary'].reduce((s, t) => s + E.headcountOn(ix, fy.end, { division: null, type: t }), 0);
  check(hc === types, `EFY ${N}: permanent + temporary = group`);
}

// Hand-check turnover on a tiny database
const tiny = { divisions: [{ id: 1, name: 'A' }], positions: [], requisitions: [], payroll: [], reviews: [], training: [], promotions: [], revenue: [],
  meta: { start: 0 }, employees: [] };
const fy = C.fiscalYear(2017);
for (let i = 1; i <= 10; i++) tiny.employees.push({ id: i, division_id: 1, position_id: i, emp_type: 'permanent', hire_date: fy.start - 400,
  exit_date: i <= 2 ? fy.end - 5 : null, exit_type: i <= 2 ? 'voluntary' : null, regretted: i === 1 ? 1 : 0 });
const tix = E.buildIndex(tiny);
const tv = E.K.turnover(tix, fy, { division: null, type: null }).value;
const avgHc = (11 * 10 + 8) / 12; // 10 staff at 11 month-ends, 8 at the last one
check(Math.abs(tv - 200 / avgHc) < 1e-9, `Hand check: 2 exits / avg headcount ${avgHc.toFixed(2)} = ${(200 / avgHc).toFixed(2)}% (got ${tv.toFixed(2)})`);
const rg = E.K.regretted(tix, fy, { division: null, type: null }).value;
check(Math.abs(rg - 100 / avgHc) < 1e-9, `Hand check: 1 regretted exit = ${(100 / avgHc).toFixed(2)}% (got ${rg.toFixed(2)})`);

console.log(failures ? `\n${failures} FAILED` : '\nAll tests passed');
process.exit(failures ? 1 : 0);
