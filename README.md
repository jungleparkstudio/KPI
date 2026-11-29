# HR KPI dashboard (demo)

An end-to-end HR KPI model for Ethiopian companies, covering the full employee lifecycle:
planning → recruitment → onboarding → performance → learning → retention → exit.

It runs entirely in the browser with generated demo data, so it can be hosted for free on
GitHub Pages. No server, no database, no build step.

**What it does**

- An HR lifecycle view: 7 stages from workforce planning to exit, each with its headline KPIs
- 18 HR KPIs calculated live, each with its formula, target, status and change on last year
- Ethiopian fiscal year (Hamle 1 to Sene 30) with Ethiopian month labels; dates shown in both calendars
- Probation counted as **60 working days** from day one (Labour Proclamation 1156/2019, art. 11), skipping Sundays and public holidays
- Filters by fiscal year, division and permanent vs temporary staff
- Drill-down: click any KPI to see the calculation and the split by division
- Editable targets (saved in your browser), employee records with search and CSV export
- Light and dark mode, works on mobile
- The same calculations in Python (`backend/kpi_engine.py`) for when you connect real data

## Put it on GitHub Pages (5 minutes)

1. Create a new repository on GitHub, for example `hr-kpi-demo` (public, or private on a paid plan).
2. Upload the contents of this folder (drag and drop on the repository page, or use git):
   ```bash
   git init
   git add .
   git commit -m "HR KPI demo"
   git branch -M main
   git remote add origin https://github.com/<your-username>/hr-kpi-demo.git
   git push -u origin main
   ```
3. In the repository go to **Settings → Pages**. Under *Build and deployment* choose
   **Deploy from a branch**, branch **main**, folder **/ (root)**, then **Save**.
4. After a minute the site is live at `https://<your-username>.github.io/hr-kpi-demo/`.

Links keep the current view, for example `?efy=2017&division=1&type=temporary&seed=2017`,
so you can send someone a specific view.

## Run it locally

Just open `index.html` in a browser. To run the tests:

```bash
node tests/run.js              # calendar, probation, KPI and hand-calculated checks
python backend/kpi_engine.py   # Python engine on its own demo data
```

## Project layout

```
index.html            page layout
assets/ethiopian.js   Ethiopian calendar, fiscal year, holidays, working-day probation
assets/data.js        seeded demo-data generator (same tables as the Python schema)
assets/engine.js      KPI engine: one function per KPI + targets registry
assets/charts.js      dependency-free SVG charts with tooltips
assets/app.js         filters, tiles, scorecard, records, CSV export
assets/styles.css     light/dark theme
backend/kpi_engine.py schema + KPI functions in SQL/Python for a real database
tests/run.js          automated checks
```

## The data model

| Table | Key fields | Feeds |
|---|---|---|
| divisions | id, name | every filter |
| positions | division, contract type, approved date, closed date | vacancy rate, vacancy age |
| employees | hire date, probation end, exit date, exit type, regretted, exit reason | headcount, turnover, retention, probation |
| requisitions | approved date, offers made/accepted, offer accepted date, cost | time to hire, cost per hire, offer acceptance |
| payroll | period, gross, allowances, overtime, employer pension, bonus, benefits | cost per head, staff cost % of revenue |
| reviews | due date, completed date, goals set/met | goals achieved, reviews on time |
| training | date, hours, cost | training hours, cost per head |
| promotions | date | internal promotion rate |
| revenue | division, period, amount | staff cost % of revenue, revenue per head |

**The KPIs are only as good as the dates.** Requisition approved, offer accepted, hire,
probation end and exit must be recorded every time.

## KPI definitions

The app follows the HR lifecycle. Each stage has its headline KPIs; two supporting KPIs add context.

| Stage | Focus | KPI | Formula |
|---|---|---|---|
| 1. Workforce planning | Headcount vs budget | Headcount vs budget | People in post ÷ approved budgeted positions × 100 (over 100% = over budget) |
| | | Vacancy rate | Vacant approved positions ÷ approved positions × 100, on the last day of the year |
| | | Staff cost per head | (Payroll + benefits + employer pension + training) ÷ average headcount |
| | | *Vacancies open > 60 days* (supporting) | Vacant positions where days since the last person left (or since approval) > 60 |
| 2. Recruitment | Requisition to offer | Time to hire | Median days from requisition approved to offer accepted |
| | | Cost per hire | Recruitment spend on filled requisitions ÷ hires |
| | | Offer acceptance | Offers accepted ÷ offers made |
| 3. Onboarding | Probation, first 90 days | 90-day retention | Of hires whose 90th day falls in the year, % still employed on day 90 |
| | | Probation pass rate | Of probations (60 working days) ending in the year, % confirmed |
| 4. Performance | Goals, reviews, feedback | % of goals achieved | Goals met ÷ goals set, completed reviews |
| | | Review completion on time | Reviews done by the due date ÷ reviews due |
| 5. Learning and growth | Training, promotions | Training hours per employee | Training hours ÷ average headcount |
| | | Internal promotion rate | Promotions ÷ average headcount × 100 |
| 6. Reward and retention | Pay, benefits, engagement | Turnover rate | Exits ÷ average headcount × 100 |
| | | Payroll as % of revenue | Total staff cost ÷ revenue × 100 |
| | | *Revenue per head* (supporting) | Revenue ÷ average headcount |
| 7. Exit | Resignation to clearance | Regretted attrition | Regretted voluntary exits ÷ average headcount × 100 |
| | | Exit interview themes | Most common exit reason, as a share of leavers interviewed |

Average headcount is the mean of the 12 month-end headcounts. A person is counted on a day if
hired on or before it and not yet exited.

## Before using real data

- **Demo only:** names and figures are randomly generated. Do not load real employee data into a
  public GitHub Pages site; real HR data belongs on an internal server with access control.
- Confirm the employer pension rate, allowances and targets with finance and HR.
- Update the movable public holidays (Fasika, Siklet, Eid al-Fitr, Eid al-Adha, Mawlid) every year
  in `assets/ethiopian.js` and `backend/kpi_engine.py`.
- To connect a real system, point `backend/kpi_engine.py` at your HR/ERP database (the SQL works on
  SQLite, PostgreSQL and MySQL with minor changes) and export the results for the dashboard.

## License

MIT. See `LICENSE`.
