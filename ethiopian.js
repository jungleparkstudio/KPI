/*
 * Ethiopian calendar + fiscal-year helpers.
 * All dates in this app are integer "day numbers": days since 1970-01-01 (UTC).
 * Ethiopian fiscal year (EFY) N runs Hamle 1 of year N-1 to Sene 30 of year N
 * (about 8 July to 7 July). Pagume (month 13) is folded into Nehase for reporting.
 */
(function (NS) {
  'use strict';
  const EPOCH = 1724221;      // Julian Day Number of Meskerem 1, year 1 (Amete Mihret)
  const UNIX_JDN = 2440588;   // Julian Day Number of 1970-01-01

  const MONTHS = ['Meskerem', 'Tikimt', 'Hidar', 'Tahsas', 'Tir', 'Yekatit', 'Megabit',
    'Miyazya', 'Ginbot', 'Sene', 'Hamle', 'Nehase', 'Pagume'];

  function dayFromYMD(y, m, d) { return Math.floor(Date.UTC(y, m - 1, d) / 864e5); }
  function dayFromISO(s) { const [y, m, d] = s.split('-').map(Number); return dayFromYMD(y, m, d); }
  function iso(n) { return n == null ? '' : new Date(n * 864e5).toISOString().slice(0, 10); }
  function weekday(n) { return new Date(n * 864e5).getUTCDay(); } // 0 = Sunday

  function fromEthiopian(y, m, d) {
    return EPOCH + 365 * (y - 1) + Math.floor(y / 4) + 30 * m + d - 31 - UNIX_JDN;
  }
  function toEthiopian(n) {
    let y = new Date(n * 864e5).getUTCFullYear() - 8;
    while (n >= fromEthiopian(y + 1, 1, 1)) y++;
    while (n < fromEthiopian(y, 1, 1)) y--;
    const o = n - fromEthiopian(y, 1, 1);
    return { year: y, month: Math.floor(o / 30) + 1, day: (o % 30) + 1 };
  }
  function ethLabel(n) {
    if (n == null) return '';
    const e = toEthiopian(n);
    return `${MONTHS[e.month - 1]} ${e.day}, ${e.year}`;
  }

  /* Reporting month: Ethiopian month, Pagume folded into Nehase. */
  function monthKey(y, m) { return `${y}-${String(m).padStart(2, '0')}`; }
  function reportingMonthOf(n) {
    const e = toEthiopian(n);
    return { y: e.year, m: e.month === 13 ? 12 : e.month };
  }
  function monthStart(y, m) { return fromEthiopian(y, m, 1); }
  function monthEnd(y, m) { return m === 12 ? fromEthiopian(y + 1, 1, 1) - 1 : fromEthiopian(y, m, 30); }
  function nextMonth(y, m) { return m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 }; }

  /* All reporting months overlapping [start, end]. */
  function monthsBetween(start, end) {
    const out = [];
    let { y, m } = reportingMonthOf(start);
    while (monthStart(y, m) <= end) {
      out.push({ key: monthKey(y, m), y, m, start: monthStart(y, m), end: monthEnd(y, m),
        label: MONTHS[m - 1].slice(0, 3) });
      ({ y, m } = nextMonth(y, m));
    }
    return out;
  }

  /* Ethiopian fiscal year N. */
  function fiscalYear(N) {
    const start = fromEthiopian(N - 1, 11, 1);
    const end = fromEthiopian(N, 10, 30);
    const months = monthsBetween(start, end);
    return { efy: N, start, end, months, keys: months.map(x => x.key),
      monthEnds: months.map(x => Math.min(x.end, end)),
      label: `EFY ${N}`, gregorian: `${iso(start).slice(0, 7)} to ${iso(end).slice(0, 7)}` };
  }
  function fiscalYearOf(n) { return reportingMonthOf(n).m >= 11 ? toEthiopian(n).year + 1 : toEthiopian(n).year; }

  /* Public holidays. Fixed-date ones are generated; movable feasts are a demo list
     (dates approximate) - HR must update this list every year. */
  const MOVABLE = ['2021-04-30', '2021-05-02', '2021-05-13', '2021-07-20', '2021-10-19',
    '2022-04-22', '2022-04-24', '2022-05-02', '2022-07-09', '2022-10-08',
    '2023-04-14', '2023-04-16', '2023-04-21', '2023-06-28', '2023-09-27',
    '2024-05-03', '2024-05-05', '2024-04-10', '2024-06-16', '2024-09-15',
    '2025-04-18', '2025-04-20', '2025-03-30', '2025-06-06', '2025-09-04',
    '2026-04-10', '2026-04-12', '2026-03-20', '2026-05-27', '2026-08-25'];
  function holidaySet(fromYear, toYear) {
    const s = new Set(MOVABLE.map(dayFromISO));
    for (let y = fromYear; y <= toYear; y++) {
      [[1, 7], [1, 19], [3, 2], [5, 1], [5, 5], [5, 28]].forEach(([m, d]) => s.add(dayFromYMD(y, m, d)));
      const ey = y - 7;                          // Ethiopian year starting in Sep of y
      s.add(fromEthiopian(ey, 1, 1));            // Enkutatash
      s.add(fromEthiopian(ey, 1, 17));           // Meskel
    }
    return s;
  }

  /* Labour Proclamation 1156/2019 art. 11: probation <= 60 working days from day one.
     Rest day: Sunday. Public holidays are not working days. */
  function addWorkingDays(start, n, holidays) {
    let day = start, counted = (weekday(start) !== 0 && !holidays.has(start)) ? 1 : 0;
    while (counted < n) {
      day += 1;
      if (weekday(day) !== 0 && !holidays.has(day)) counted += 1;
    }
    return day;
  }

  NS.cal = { MONTHS, dayFromYMD, dayFromISO, iso, weekday, fromEthiopian, toEthiopian, ethLabel,
    monthKey, reportingMonthOf, monthStart, monthEnd, monthsBetween, fiscalYear, fiscalYearOf,
    holidaySet, addWorkingDays };
})(typeof window !== 'undefined' ? (window.HRKPI = window.HRKPI || {}) : (globalThis.HRKPI = globalThis.HRKPI || {}));
