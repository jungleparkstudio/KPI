"""
HR KPI engine
=============
One function per KPI, all computed from a single HR database.
Runs on SQLite as-is; the SQL is plain and ports to PostgreSQL / MySQL / SQL Server.

Every KPI function takes the same filters:
    start, end        -> period (datetime.date), inclusive
    division_id       -> None = whole group
    emp_type          -> None = all, 'permanent' or 'temporary'

Run `python kpi_engine.py` to build a demo database and print a KPI report.
Same KPI definitions as the browser demo (assets/engine.js).
"""

import sqlite3
import random
from datetime import date, timedelta
from statistics import median

# ---------------------------------------------------------------------------
# 1. CONFIG
# ---------------------------------------------------------------------------
EMPLOYER_PENSION_RATE = 0.11      # private-sector employer share; confirm with finance
VACANCY_AGING_DAYS = 60           # "stuck" vacancy threshold
EARLY_RETENTION_DAYS = 90

# ---------------------------------------------------------------------------
# 2. SCHEMA  (the data every KPI depends on)
# ---------------------------------------------------------------------------
SCHEMA = """
CREATE TABLE divisions (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL);

-- An approved, budgeted seat. Vacancy = open position with no active employee.
CREATE TABLE positions (
    id INTEGER PRIMARY KEY,
    division_id INTEGER NOT NULL REFERENCES divisions(id),
    title TEXT NOT NULL,
    emp_type TEXT NOT NULL CHECK (emp_type IN ('permanent','temporary')),
    approved_date DATE NOT NULL,
    closed_date DATE);                         -- NULL = still budgeted

CREATE TABLE employees (
    id INTEGER PRIMARY KEY,
    full_name TEXT NOT NULL,
    division_id INTEGER NOT NULL REFERENCES divisions(id),
    position_id INTEGER REFERENCES positions(id),
    emp_type TEXT NOT NULL CHECK (emp_type IN ('permanent','temporary')),
    hire_date DATE NOT NULL,
    probation_end DATE,
    exit_date DATE,                            -- NULL = still employed
    exit_type TEXT CHECK (exit_type IN ('voluntary','involuntary')),
    regretted INTEGER DEFAULT 0,               -- 1 = we wanted to keep them
    exit_theme TEXT);                          -- from exit interview

CREATE TABLE requisitions (
    id INTEGER PRIMARY KEY,
    position_id INTEGER NOT NULL REFERENCES positions(id),
    approved_date DATE NOT NULL,
    offers_made INTEGER DEFAULT 0,
    offers_accepted INTEGER DEFAULT 0,
    offer_accepted_date DATE,                  -- NULL = not filled yet
    recruitment_cost REAL DEFAULT 0);          -- ads, agency, interview costs (ETB)

CREATE TABLE payroll (
    employee_id INTEGER NOT NULL REFERENCES employees(id),
    period TEXT NOT NULL,                      -- 'YYYY-MM'
    gross REAL, allowances REAL, overtime REAL,
    employer_pension REAL, bonus REAL, benefits REAL,
    PRIMARY KEY (employee_id, period));

CREATE TABLE reviews (
    employee_id INTEGER NOT NULL REFERENCES employees(id),
    cycle TEXT NOT NULL,
    due_date DATE NOT NULL,
    completed_date DATE,
    goals_total INTEGER, goals_met INTEGER,
    PRIMARY KEY (employee_id, cycle));

CREATE TABLE training (
    employee_id INTEGER NOT NULL REFERENCES employees(id),
    train_date DATE NOT NULL, hours REAL, cost REAL);

CREATE TABLE promotions (
    employee_id INTEGER NOT NULL REFERENCES employees(id),
    promo_date DATE NOT NULL);

CREATE TABLE revenue (
    division_id INTEGER NOT NULL REFERENCES divisions(id),
    period TEXT NOT NULL, amount REAL,
    PRIMARY KEY (division_id, period));

CREATE INDEX ix_emp_dates ON employees(hire_date, exit_date);
CREATE INDEX ix_pay_period ON payroll(period);
"""

# ---------------------------------------------------------------------------
# 3. HELPERS
# ---------------------------------------------------------------------------
def d(s):
    return date.fromisoformat(s) if isinstance(s, str) else s


def ethiopian_fy(fy_start_year):
    """Ethiopian fiscal year runs Hamle 1 - Sene 30, i.e. ~8 July to 7 July."""
    return date(fy_start_year, 7, 8), date(fy_start_year + 1, 7, 7)


def month_ends(start, end):
    """Last day of each month in [start, end]; final entry is `end` if mid-month."""
    out, y, m = [], start.year, start.month
    while True:
        nxt = date(y + (m == 12), m % 12 + 1, 1)
        last = nxt - timedelta(days=1)
        if last >= end:
            out.append(end)
            return out
        if last >= start:
            out.append(last)
        y, m = nxt.year, nxt.month


def periods(start, end):
    """'YYYY-MM' strings covering the period (for payroll / revenue tables)."""
    return sorted({f"{x.year:04d}-{x.month:02d}" for x in month_ends(start, end)})


def emp_filter(division_id, emp_type, alias="e"):
    sql, params = "", []
    if division_id is not None:
        sql += f" AND {alias}.division_id = ?"; params.append(division_id)
    if emp_type is not None:
        sql += f" AND {alias}.emp_type = ?"; params.append(emp_type)
    return sql, params


def pct(num, den):
    return round(100.0 * num / den, 1) if den else None


def add_working_days(start, n, holidays=frozenset(), rest_day=6):
    """Labour Proclamation 1156/2019 art. 11: probation <= 60 *working* days from day one.
    rest_day uses Python weekday(): 6 = Sunday. Public holidays are skipped."""
    day = start
    counted = 1 if (start.weekday() != rest_day and start not in holidays) else 0
    while counted < n:
        day += timedelta(days=1)
        if day.weekday() != rest_day and day not in holidays:
            counted += 1
    return day


# Fixed-date Ethiopian public holidays (Gregorian). Movable feasts (Fasika, Siklet,
# Eid al-Fitr, Eid al-Adha, Mawlid) change every year - add them from the official list.
def ethiopian_fixed_holidays(year):
    fixed = [(1, 7), (1, 19), (3, 2), (5, 1), (5, 5), (5, 28), (9, 11), (9, 27)]
    return {date(year, m, dd) for m, dd in fixed}


# ---------------------------------------------------------------------------
# 4. BUILDING BLOCKS (reused by many KPIs)
# ---------------------------------------------------------------------------
def headcount_on(db, day, division_id=None, emp_type=None):
    """Active on `day` = hired on/before day AND (no exit OR exit after day)."""
    f, p = emp_filter(division_id, emp_type)
    sql = f"""SELECT COUNT(*) FROM employees e
              WHERE e.hire_date <= ? AND (e.exit_date IS NULL OR e.exit_date > ?) {f}"""
    return db.execute(sql, [day.isoformat(), day.isoformat(), *p]).fetchone()[0]


def avg_headcount(db, start, end, division_id=None, emp_type=None):
    """Average of month-end headcounts - more accurate than (opening+closing)/2."""
    pts = month_ends(start, end)
    return sum(headcount_on(db, x, division_id, emp_type) for x in pts) / len(pts)


def exits_in(db, start, end, division_id=None, emp_type=None, extra=""):
    f, p = emp_filter(division_id, emp_type)
    sql = f"""SELECT COUNT(*) FROM employees e
              WHERE e.exit_date BETWEEN ? AND ? {f} {extra}"""
    return db.execute(sql, [start.isoformat(), end.isoformat(), *p]).fetchone()[0]


def open_positions(db, day, division_id=None, emp_type=None):
    """Positions approved and still budgeted on `day`, with occupancy flag."""
    f, p = emp_filter(division_id, emp_type, alias="pos")
    sql = f"""
      SELECT pos.id, pos.approved_date,
             (SELECT COUNT(*) FROM employees e
               WHERE e.position_id = pos.id AND e.hire_date <= :d
                 AND (e.exit_date IS NULL OR e.exit_date > :d)) AS filled,
             (SELECT MAX(e.exit_date) FROM employees e
               WHERE e.position_id = pos.id AND e.exit_date <= :d) AS last_exit
      FROM positions pos
      WHERE pos.approved_date <= :d AND (pos.closed_date IS NULL OR pos.closed_date > :d)
      {f.replace('?', ':p' )}"""
    # bind named + positional filters safely
    named = {"d": day.isoformat()}
    for i, v in enumerate(p):
        sql = sql.replace(":p", f":p{i}", 1); named[f"p{i}"] = v
    return db.execute(sql, named).fetchall()


# ---------------------------------------------------------------------------
# 5. KPIs  - stage by stage, following the HR lifecycle
# ---------------------------------------------------------------------------

# --- Workforce planning ----------------------------------------------------
def headcount_vs_budget(db, start, end, division_id=None, emp_type=None):
    """People in post / approved budgeted positions, on `end`. Over 100% = over budget."""
    rows = open_positions(db, end, division_id, emp_type)
    hc = headcount_on(db, end, division_id, emp_type)
    return {"value": pct(hc, len(rows)), "unit": "%", "in_post": hc, "budgeted": len(rows)}


def vacancy_rate(db, start, end, division_id=None, emp_type=None):
    """Vacant approved positions / total approved positions, measured on `end`."""
    rows = open_positions(db, end, division_id, emp_type)
    vacant = [r for r in rows if r[2] == 0]
    return {"value": pct(len(vacant), len(rows)), "unit": "%",
            "vacant": len(vacant), "approved": len(rows)}


def vacancies_over_60_days(db, start, end, division_id=None, emp_type=None):
    """Vacant positions where days since vacated (or approved) > threshold."""
    rows = open_positions(db, end, division_id, emp_type)
    aged = 0
    for _id, approved, filled, last_exit in rows:
        if filled:
            continue
        vacant_since = d(last_exit) if last_exit else d(approved)
        if (end - vacant_since).days > VACANCY_AGING_DAYS:
            aged += 1
    return {"value": aged, "unit": "positions"}


def staff_cost(db, start, end, division_id=None, emp_type=None):
    f, p = emp_filter(division_id, emp_type)
    per = periods(start, end)
    ph = ",".join("?" * len(per))
    sql = f"""SELECT COALESCE(SUM(gross+allowances+overtime+employer_pension+bonus+benefits),0)
              FROM payroll pr JOIN employees e ON e.id = pr.employee_id
              WHERE pr.period IN ({ph}) {f}"""
    payroll = db.execute(sql, [*per, *p]).fetchone()[0]
    sql_t = f"""SELECT COALESCE(SUM(t.cost),0) FROM training t
                JOIN employees e ON e.id = t.employee_id
                WHERE t.train_date BETWEEN ? AND ? {f}"""
    train = db.execute(sql_t, [start.isoformat(), end.isoformat(), *p]).fetchone()[0]
    return payroll, train


def cost_per_head(db, start, end, division_id=None, emp_type=None):
    """(payroll + benefits + pension + training) / average headcount."""
    payroll, train = staff_cost(db, start, end, division_id, emp_type)
    ahc = avg_headcount(db, start, end, division_id, emp_type)
    return {"value": round((payroll + train) / ahc) if ahc else None, "unit": "ETB",
            "total_cost": round(payroll + train), "avg_headcount": round(ahc, 1)}


# --- Recruitment -----------------------------------------------------------
def _filled_reqs(db, start, end, division_id, emp_type):
    f, p = emp_filter(division_id, emp_type, alias="pos")
    sql = f"""SELECT r.approved_date, r.offer_accepted_date, r.recruitment_cost,
                     r.offers_made, r.offers_accepted
              FROM requisitions r JOIN positions pos ON pos.id = r.position_id
              WHERE r.offer_accepted_date BETWEEN ? AND ? {f}"""
    return db.execute(sql, [start.isoformat(), end.isoformat(), *p]).fetchall()


def time_to_hire(db, start, end, division_id=None, emp_type=None):
    """Days from requisition approved to offer accepted. Median resists outliers."""
    rows = _filled_reqs(db, start, end, division_id, emp_type)
    days = [(d(b) - d(a)).days for a, b, *_ in rows]
    return {"value": median(days) if days else None, "unit": "days (median)",
            "average": round(sum(days) / len(days), 1) if days else None, "hires": len(days)}


def cost_per_hire(db, start, end, division_id=None, emp_type=None):
    rows = _filled_reqs(db, start, end, division_id, emp_type)
    total = sum(r[2] for r in rows)
    return {"value": round(total / len(rows)) if rows else None, "unit": "ETB", "hires": len(rows)}


def offer_acceptance_rate(db, start, end, division_id=None, emp_type=None):
    """Offers accepted / offers made, for requisitions closed in the period."""
    rows = _filled_reqs(db, start, end, division_id, emp_type)
    made, acc = sum(r[3] for r in rows), sum(r[4] for r in rows)
    return {"value": pct(acc, made), "unit": "%", "offers": made}


# --- Onboarding ------------------------------------------------------------
def early_retention_90(db, start, end, division_id=None, emp_type=None):
    """Of people hired whose day-90 falls in the period, % still employed on day 90."""
    f, p = emp_filter(division_id, emp_type)
    lo = (start - timedelta(days=EARLY_RETENTION_DAYS)).isoformat()
    hi = (end - timedelta(days=EARLY_RETENTION_DAYS)).isoformat()
    sql = f"SELECT hire_date, exit_date FROM employees e WHERE hire_date BETWEEN ? AND ? {f}"
    rows = db.execute(sql, [lo, hi, *p]).fetchall()
    kept = sum(1 for h, x in rows
               if x is None or d(x) > d(h) + timedelta(days=EARLY_RETENTION_DAYS))
    return {"value": pct(kept, len(rows)), "unit": "%", "cohort": len(rows)}


def probation_pass_rate(db, start, end, division_id=None, emp_type=None):
    """Of probations ending in the period, % where the employee was still there."""
    f, p = emp_filter(division_id, emp_type)
    sql = f"""SELECT probation_end, exit_date FROM employees e
              WHERE probation_end BETWEEN ? AND ? {f}"""
    rows = db.execute(sql, [start.isoformat(), end.isoformat(), *p]).fetchall()
    passed = sum(1 for pe, x in rows if x is None or d(x) > d(pe))
    return {"value": pct(passed, len(rows)), "unit": "%", "cohort": len(rows)}


# --- Performance -----------------------------------------------------------
def _reviews(db, start, end, division_id, emp_type):
    f, p = emp_filter(division_id, emp_type)
    sql = f"""SELECT r.due_date, r.completed_date, r.goals_total, r.goals_met
              FROM reviews r JOIN employees e ON e.id = r.employee_id
              WHERE r.due_date BETWEEN ? AND ? {f}"""
    return db.execute(sql, [start.isoformat(), end.isoformat(), *p]).fetchall()


def goals_achieved(db, start, end, division_id=None, emp_type=None):
    """Sum of goals met / sum of goals set, completed reviews only."""
    rows = [r for r in _reviews(db, start, end, division_id, emp_type) if r[1]]
    return {"value": pct(sum(r[3] for r in rows), sum(r[2] for r in rows)), "unit": "%"}


def review_completion_on_time(db, start, end, division_id=None, emp_type=None):
    rows = _reviews(db, start, end, division_id, emp_type)
    on_time = sum(1 for due, done, *_ in rows if done and d(done) <= d(due))
    return {"value": pct(on_time, len(rows)), "unit": "%", "reviews_due": len(rows)}


# --- Learning and growth ---------------------------------------------------
def training_hours_per_employee(db, start, end, division_id=None, emp_type=None):
    f, p = emp_filter(division_id, emp_type)
    sql = f"""SELECT COALESCE(SUM(t.hours),0) FROM training t
              JOIN employees e ON e.id = t.employee_id
              WHERE t.train_date BETWEEN ? AND ? {f}"""
    hrs = db.execute(sql, [start.isoformat(), end.isoformat(), *p]).fetchone()[0]
    ahc = avg_headcount(db, start, end, division_id, emp_type)
    return {"value": round(hrs / ahc, 1) if ahc else None, "unit": "hours"}


def internal_promotion_rate(db, start, end, division_id=None, emp_type=None):
    f, p = emp_filter(division_id, emp_type)
    sql = f"""SELECT COUNT(*) FROM promotions pr JOIN employees e ON e.id = pr.employee_id
              WHERE pr.promo_date BETWEEN ? AND ? {f}"""
    n = db.execute(sql, [start.isoformat(), end.isoformat(), *p]).fetchone()[0]
    return {"value": pct(n, avg_headcount(db, start, end, division_id, emp_type)), "unit": "%"}


# --- Reward and retention --------------------------------------------------
def turnover_rate(db, start, end, division_id=None, emp_type=None):
    """All exits / average headcount. Also split voluntary vs involuntary."""
    ahc = avg_headcount(db, start, end, division_id, emp_type)
    total = exits_in(db, start, end, division_id, emp_type)
    vol = exits_in(db, start, end, division_id, emp_type, "AND e.exit_type='voluntary'")
    return {"value": pct(total, ahc), "unit": "%", "exits": total,
            "voluntary_pct": pct(vol, ahc)}


def payroll_pct_revenue(db, start, end, division_id=None, emp_type=None):
    if emp_type is not None:      # revenue can't be split by contract type
        return {"value": None, "unit": "%"}
    payroll, train = staff_cost(db, start, end, division_id, emp_type)
    per = periods(start, end)
    ph = ",".join("?" * len(per))
    sql = f"SELECT COALESCE(SUM(amount),0) FROM revenue WHERE period IN ({ph})"
    params = list(per)
    if division_id is not None:
        sql += " AND division_id = ?"; params.append(division_id)
    rev = db.execute(sql, params).fetchone()[0]
    return {"value": pct(payroll + train, rev), "unit": "%"}


def revenue_per_head(db, start, end, division_id=None, emp_type=None):
    if emp_type is not None:
        return {"value": None, "unit": "ETB"}
    per = periods(start, end)
    ph = ",".join("?" * len(per))
    sql = f"SELECT COALESCE(SUM(amount),0) FROM revenue WHERE period IN ({ph})"
    params = list(per)
    if division_id is not None:
        sql += " AND division_id = ?"; params.append(division_id)
    rev = db.execute(sql, params).fetchone()[0]
    ahc = avg_headcount(db, start, end, division_id, emp_type)
    return {"value": round(rev / ahc) if ahc else None, "unit": "ETB"}


# --- Exit ------------------------------------------------------------------
def regretted_attrition(db, start, end, division_id=None, emp_type=None):
    ahc = avg_headcount(db, start, end, division_id, emp_type)
    n = exits_in(db, start, end, division_id, emp_type, "AND e.regretted = 1")
    return {"value": pct(n, ahc), "unit": "%", "regretted_exits": n}


def exit_themes(db, start, end, division_id=None, emp_type=None):
    f, p = emp_filter(division_id, emp_type)
    sql = f"""SELECT exit_theme, COUNT(*) FROM employees e
              WHERE exit_date BETWEEN ? AND ? AND exit_theme IS NOT NULL {f}
              GROUP BY exit_theme ORDER BY 2 DESC"""
    rows = db.execute(sql, [start.isoformat(), end.isoformat(), *p]).fetchall()
    return {"value": rows[:3], "unit": "top themes"}


# ---------------------------------------------------------------------------
# 6. REGISTRY + TARGETS  (drives dashboards and RAG status)
# ---------------------------------------------------------------------------
# (stage, name, function, target, direction)  direction: 'up' = higher is better
KPIS = [
    ("Workforce planning", "Headcount vs budget",        headcount_vs_budget,          95, "up"),
    ("Workforce planning", "Vacancy rate",               vacancy_rate,                 10, "down"),
    ("Workforce planning", "Staff cost per head",        cost_per_head,              None, "down"),
    ("Workforce planning", "Vacancies > 60 days",        vacancies_over_60_days,       10, "down"),
    ("Recruitment",        "Time to hire",               time_to_hire,                 30, "down"),
    ("Recruitment",        "Cost per hire",              cost_per_hire,             10000, "down"),
    ("Recruitment",        "Offer acceptance",           offer_acceptance_rate,        80, "up"),
    ("Onboarding",         "90-day retention",           early_retention_90,           90, "up"),
    ("Onboarding",         "Probation pass rate",        probation_pass_rate,          85, "up"),
    ("Performance",        "% of goals achieved",        goals_achieved,               75, "up"),
    ("Performance",        "Review completion on time",  review_completion_on_time,    90, "up"),
    ("Learning & growth",  "Training hrs / employee",    training_hours_per_employee,  16, "up"),
    ("Learning & growth",  "Internal promotion rate",    internal_promotion_rate,       5, "up"),
    ("Reward & retention", "Turnover rate",              turnover_rate,                20, "down"),
    ("Reward & retention", "Payroll as % of revenue",    payroll_pct_revenue,          22, "down"),
    ("Reward & retention", "Revenue per head",           revenue_per_head,           None, "up"),
    ("Exit",               "Regretted attrition",        regretted_attrition,           6, "down"),
    ("Exit",               "Exit interview themes",      exit_themes,                None, None),
]


def rag(value, target, direction, tolerance=0.10):
    """Green = meets target, Amber = within 10%, Red = worse."""
    if target is None or value is None or not isinstance(value, (int, float)):
        return "-"
    good = value <= target if direction == "down" else value >= target
    if good:
        return "GREEN"
    gap = abs(value - target) / target if target else 1
    return "AMBER" if gap <= tolerance else "RED"


def run_all(db, start, end, division_id=None, emp_type=None):
    out = []
    for stage, name, fn, target, direction in KPIS:
        res = fn(db, start, end, division_id, emp_type)
        out.append({"stage": stage, "kpi": name, **res, "target": target,
                    "status": rag(res["value"], target, direction)})
    return out


# ---------------------------------------------------------------------------
# 7. DEMO DATA + REPORT
# ---------------------------------------------------------------------------
def seed_demo(db, seed=7):
    rnd = random.Random(seed)
    global HOLIDAYS
    HOLIDAYS = set().union(*(ethiopian_fixed_holidays(y) for y in range(2023, 2027)))
    divs = [(1, "Duty-free"), (2, "Electronics"), (3, "Real estate")]
    db.executemany("INSERT INTO divisions VALUES (?,?)", divs)
    themes = ["Pay", "Manager", "Career growth", "Workload", "Relocation"]
    pid = eid = 0
    base = date(2023, 7, 8)
    for div_id, _ in divs:
        for _ in range(rnd.randint(40, 70)):
            pid += 1
            etype = "temporary" if rnd.random() < 0.3 else "permanent"
            approved = base + timedelta(days=rnd.randint(0, 600))
            db.execute("INSERT INTO positions VALUES (?,?,?,?,?,NULL)",
                       (pid, div_id, "Role", etype, approved.isoformat()))
            cursor = approved
            # a position may have several occupants over time
            while cursor < date(2025, 7, 7):
                req_days = rnd.randint(10, 75)
                accepted = cursor + timedelta(days=req_days)
                if accepted > date(2025, 7, 7) or rnd.random() < 0.08:
                    db.execute("INSERT INTO requisitions (position_id, approved_date, offers_made,"
                               " offers_accepted, recruitment_cost) VALUES (?,?,?,?,?)",
                               (pid, cursor.isoformat(), rnd.randint(0, 2), 0, rnd.randint(2000, 9000)))
                    break
                offers = rnd.choice([1, 1, 1, 2, 3])
                db.execute("INSERT INTO requisitions (position_id, approved_date, offers_made,"
                           " offers_accepted, offer_accepted_date, recruitment_cost) VALUES (?,?,?,?,?,?)",
                           (pid, cursor.isoformat(), offers, 1, accepted.isoformat(),
                            rnd.randint(3000, 25000)))
                eid += 1
                hire = accepted + timedelta(days=rnd.randint(7, 21))
                prob_end = add_working_days(hire, 60, HOLIDAYS)
                exit_d = exit_t = theme = None
                regretted = 0
                if rnd.random() < 0.35:
                    exit_d = hire + timedelta(days=rnd.randint(20, 700))
                    if exit_d > date(2025, 7, 7):
                        exit_d = None
                if exit_d:
                    exit_t = "voluntary" if rnd.random() < 0.7 else "involuntary"
                    regretted = int(exit_t == "voluntary" and rnd.random() < 0.4)
                    theme = rnd.choice(themes) if exit_t == "voluntary" else None
                db.execute("INSERT INTO employees VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                           (eid, f"Employee {eid}", div_id, pid, etype, hire.isoformat(),
                            prob_end.isoformat(), exit_d and exit_d.isoformat(),
                            exit_t, regretted, theme))
                # payroll: one row per month employed
                gross = rnd.randint(8000, 45000)
                m = date(hire.year, hire.month, 1)
                stop = exit_d or date(2025, 7, 7)
                while m <= stop:
                    allow = gross * 0.15
                    db.execute("INSERT INTO payroll VALUES (?,?,?,?,?,?,?,?)",
                               (eid, f"{m.year:04d}-{m.month:02d}", gross, allow,
                                rnd.choice([0, 0, gross * 0.05]),
                                gross * EMPLOYER_PENSION_RATE, 0, 600))
                    m = date(m.year + (m.month == 12), m.month % 12 + 1, 1)
                # reviews twice a year, training, promotions
                for cyc, due in (("FY24-H2", date(2024, 1, 31)), ("FY25-H1", date(2024, 7, 31)),
                                 ("FY25-H2", date(2025, 1, 31)), ("FY26-H1", date(2025, 7, 31))):
                    if hire < due - timedelta(days=90) and (exit_d is None or exit_d > due):
                        late = rnd.random() < 0.2
                        done = due + timedelta(days=rnd.randint(1, 30) if late else -rnd.randint(0, 10))
                        tot = rnd.randint(3, 6)
                        db.execute("INSERT INTO reviews VALUES (?,?,?,?,?,?)",
                                   (eid, cyc, due.isoformat(), done.isoformat(), tot,
                                    rnd.randint(max(0, tot - 3), tot)))
                for _ in range(rnd.randint(0, 3)):
                    td = hire + timedelta(days=rnd.randint(5, 400))
                    if td < stop:
                        db.execute("INSERT INTO training VALUES (?,?,?,?)",
                                   (eid, td.isoformat(), rnd.choice([4, 8, 16]), rnd.randint(1500, 8000)))
                if rnd.random() < 0.07:
                    db.execute("INSERT INTO promotions VALUES (?,?)",
                               (eid, (hire + timedelta(days=rnd.randint(200, 500))).isoformat()))
                if exit_d is None:
                    break
                cursor = exit_d
        # revenue per division per month
        for per in periods(date(2023, 7, 8), date(2025, 7, 7)):
            db.execute("INSERT INTO revenue VALUES (?,?,?)",
                       (div_id, per, rnd.randint(4_000_000, 9_000_000)))
    db.commit()


def fmt(v):
    if isinstance(v, list):
        return ", ".join(f"{t} ({n})" for t, n in v) or "-"
    if v is None:
        return "-"
    return f"{v:,.1f}" if isinstance(v, float) else f"{v:,}"


def print_report(rows, title):
    print(f"\n{title}\n" + "-" * len(title))
    print(f"{'Stage':<19} {'KPI':<27} {'Value':>14} {'Unit':<16} {'Target':>7}  Status")
    for r in rows:
        print(f"{r['stage']:<19} {r['kpi']:<27} {fmt(r['value']):>14} {r['unit']:<16} "
              f"{fmt(r['target']):>7}  {r['status']}")


if __name__ == "__main__":
    db = sqlite3.connect(":memory:")
    db.executescript(SCHEMA)
    seed_demo(db)
    fy_start, fy_end = ethiopian_fy(2024)          # FY 2017 E.C. = 8 Jul 2024 - 7 Jul 2025
    print_report(run_all(db, fy_start, fy_end), "Group - FY 2024/25 (2017 E.C.)")
    print_report(run_all(db, fy_start, fy_end, division_id=1), "Duty-free division")
    print_report(run_all(db, fy_start, fy_end, emp_type="temporary"), "Temporary staff only")
