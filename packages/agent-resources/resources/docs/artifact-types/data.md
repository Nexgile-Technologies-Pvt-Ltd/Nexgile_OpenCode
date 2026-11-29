# Data artifacts (`data`)

A `data` artifact is a dashboard of numbers to watch: build times, costs, test results, sales. It shows KPIs, charts and tables drawn from data, and can stay live: its numbers update when its data store is written by a schedule or by the agent.

Choose `data` only when the numbers will change: a source the dashboard is refreshed from, a file the person keeps, or data the agent keeps writing ("I will update it every Monday"). Figures given once (in the message, a pasted table) are not a `data` artifact, even when the request says "dashboard": make an `html` page on a designed template (`create_artifact { type: "html", template: "dashboard-analytics" }`, or `dashboard-executive`, `dashboard-operations`, `kpi-cards`), or an `app` when the person will filter or change what it shows (`create_artifact { type: "app", template: "dashboard-interactive" }`).

## Content format

Dashboard JSON. The app draws it: KPI tiles, charts with values on hover, legend toggles, a **View data** table per chart and PNG, SVG and CSV downloads. Every chart in the app (dashboards, slide and design chart elements) uses the same renderer and palette, so you write no HTML, CSS or chart code. In a chat reply, the same JSON in a `dashboard` fenced block draws the dashboard inline.

```json
{
  "title": "Build health",
  "style": "terminal",
  "kicker": "CI",
  "description": "The last 6 runs of the main pipeline.",
  "period": "Runs #101 to #106",
  "asOf": "2026-11-19T09:40:00Z",
  "tiles": [
    { "kind": "kpi", "label": "Median build", "table": "runs", "column": "minutes", "agg": "avg", "unit": "min", "delta": "-12%", "goodWhen": "down", "variant": "sparkline", "trendColumn": "minutes", "source": "ci-export.json", "asOf": "2026-11-19T09:40:00Z" },
    { "kind": "kpi", "label": "Failed runs", "table": "runs", "column": "failed", "agg": "sum", "delta": "+1", "goodWhen": "down", "source": "ci-export.json" },
    { "kind": "chart", "id": "trend", "chart": "line", "title": "Build time per run", "takeaway": "Builds got 3 minutes faster after the cache change.", "table": "runs", "x": "run", "y": ["minutes"], "xLabel": "Run", "yLabel": "Minutes", "unit": "min", "source": "ci-export.json" },
    { "kind": "table", "title": "Runs", "table": "runs", "source": "ci-export.json" }
  ],
  "data": {
    "tables": {
      "runs": { "columns": ["run", "minutes", "failed"], "rows": [["#101", 14.2, 0], ["#102", 13.8, 1], ["#103", 11.1, 0]] }
    },
    "series": {
      "queue": [{ "t": "09:00", "v": 42 }, { "t": "09:05", "v": 38 }]
    }
  }
}
```

- **`style`**: one of the design styles (`studio`, `editorial`, `executive`, `midnight`, `aurora`, `bold`, `paper`, `terminal`, `botanical`, `sunset`, `nordic`, `mono`). The dashboard takes its colours, fonts, corners and shadows, in light and dark, and keeps every contrast rule. Pick the one that suits the subject and the reader (`executive` for a board, `terminal` for CI, `studio` for a product), not the same one every time. A name that is no style draws the app's own look, and the check reports it.
- **`brand`**: the app adds it when a design system is in force for the folder (its colours, fonts and corners, light and dark) and draws it over the `style`, so the design system still wins. Leave it out and leave it in place in later versions; the save's result says when it was added.
- **The header band**: with a `style`, or any of `kicker` (a short line above the title), `period` (what the numbers cover: "Jul – Sep 2026", "Last 30 days") and `asOf` (ISO 8601, shown as "Updated …"), the dashboard opens with a band holding the title, the `description` and those. They may also go under `"header": { … }`.
- **Tiles**, drawn in order; consecutive KPIs share a row.
  - `kpi`: a `label` and either a `value` (number or short text) or `table` + `column` + `agg` (`last`, `first`, `sum`, `avg`, `min`, `max`, `count`); optional `unit`, `delta`, `note`. A currency `unit` goes before the number and a magnitude after it (`"$K"` shows `$420K`, `"%"` shows `4.6%`); any other unit is a word after it (`"min"`). The delta is green when it is good news and red when not: a rise is good unless `"goodWhen": "down"` (costs, churn, errors, build time).
    - `variant`: `plain` (the default), `accent` (the card on the accent colour: one per row at most, for the figure that matters), `sparkline` (a trend line under the figure: `trend` as numbers oldest first, or `trendColumn` of the KPI's table, or the KPI's own `column`) or `progress` (a bar against `target`, with an optional `targetLabel`). `trend` alone makes a sparkline and `target` alone a progress card.
  - `chart`: `chart` is `bar`, `line`, `area`, `scatter`, `pie`, `donut` or `stacked-bar`. Bind it to a table with `x` (the column for the labels) and `y` (one column per series), or to a data-store series with `"series": "<name>"`. It may also carry its own `labels` and `series: [{ "name", "values" }]`. Give it `title`, `takeaway`, `xLabel`, `yLabel` and `unit`.
  - `table`: `table` and optional `columns` and `title`.
- **Where the numbers come from**: every tile takes `source` (the command, file or query) and `asOf` (ISO 8601). They show as a source line under the tile or KPI group.
- **`data.tables`**: `{ "columns": [...], "rows": [[...], ...] }`, or rows written as objects keyed by column. **`data.series`**: time series of `{ "t", "v" }` points. `write_artifact_data` and refresh schedules append points to a series, and an open dashboard redraws.

## Rules

- **Every number comes from a source you ran or read in this task**: a command, a file or a tool result. Never write a number you estimated, remembered or made up, and no example data in a dashboard of the person's own figures.
- **No delta, target, comparison or trend the person did not give**: "+3% vs September", "above the 6.8% target" or "vs Q2" needs that figure from the request or a source; without one, leave `delta`, `target` and `trend` out. A takeaway says only what is true of every number shown ("rose every week" only if no week fell).
- **Every figure the person gave is on the dashboard**, as given: a KPI, a table row or a chart point for each one ("conversion rate 3.2%" is a KPI or a row, not left out because the others filled the row).
- **A number worked out from other numbers** (a total, a rate, an average) is worked out by a command over the source, or by a KPI's `agg` over the table, not in your head.
- **Say where each number comes from and when**: `source` and `asOf` on each KPI group, chart and table.
- **Summary before detail**: KPI tiles first, only when those figures are the point, then the chart that explains them, then the table behind it.
- **At most 4 KPIs in a row**: a fifth one goes in another row (put another tile between them).
- **Every chart has a title and a takeaway**: the title names what is measured; the takeaway is the one sentence a reader should leave with ("Team grows fastest", not "Signups chart").
- **No more than 8 series in a chart**: group the rest into "Other", or split the chart.
- **Labelled axes with units** on every chart that has axes (`xLabel`, `yLabel`, `unit`); pies and donuts have none.
- **No colours of your own unless they come from the design system**: the app's palette keeps 3:1 against the paper in light and dark, and colours it cannot read that well are dropped.
- **A source that fails gives no number**: say so in a KPI's `note` or the dashboard's `description` ("npm test stopped before it reported: exit code 1").
- **No personal details** (names, e-mail addresses) unless the person asked for them; count or group them instead.

The app checks the style name, KPI row, title, takeaway, series and axes rules, and that each figure in the person's request is shown, on every version and returns what it finds; fix each finding with an update.

## Examples

### 1. Build health

Tiles for median build time, failure rate and queue time over the last 50 runs (from the CI's JSON export), a line chart of build time per run, and a table of the slowest jobs with their median duration.

### 2. Cloud cost this month

Tiles for spend to date, forecast and change from last month (from the billing CSV the person attached), a stacked bar chart by service per week, and a table of the top 10 resources by cost.

### 3. Test suite status

Tiles for passed, failed and skipped (from the test runner's JSON reporter), a bar chart of the slowest 10 files, and a table of the failures with file, test name and first line of the error.
