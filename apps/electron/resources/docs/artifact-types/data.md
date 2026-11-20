# Data artifacts (`data`)

A `data` artifact is a dashboard of numbers to watch: build times, costs, test results, sales. It shows KPIs, charts and tables drawn from data, and can stay live: its numbers update when its data store is written by a schedule or by the agent.

Choose `data` when the numbers will change: a source the dashboard is refreshed from, a file the person keeps, or data the agent keeps writing. A dashboard or KPI cards from figures given once (in the message, a pasted table) look better as an `html` page on a designed template (`create_artifact { type: "html", template: "dashboard-analytics" }`, or `dashboard-executive`, `dashboard-operations`, `kpi-cards`).

## Content format

Dashboard JSON. The app draws it: KPI tiles, charts with values on hover, legend toggles, a **View data** table per chart and PNG, SVG and CSV downloads. Every chart in the app (dashboards, slide and design chart elements) uses the same renderer and palette, so you write no HTML, CSS or chart code. In a chat reply, the same JSON in a `dashboard` fenced block draws the dashboard inline.

```json
{
  "title": "Build health",
  "description": "The last 6 runs of the main pipeline.",
  "tiles": [
    { "kind": "kpi", "label": "Median build", "table": "runs", "column": "minutes", "agg": "avg", "unit": "min", "delta": "-12%", "source": "ci-export.json", "asOf": "2026-11-19T09:40:00Z" },
    { "kind": "kpi", "label": "Failed runs", "table": "runs", "column": "failed", "agg": "sum", "source": "ci-export.json" },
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

- **Tiles**, drawn in order; consecutive KPIs share a row.
  - `kpi`: a `label` and either a `value` (number or short text) or `table` + `column` + `agg` (`last`, `first`, `sum`, `avg`, `min`, `max`, `count`); optional `unit`, `delta` (a leading `+` or `-` colours it), `note`.
  - `chart`: `chart` is `bar`, `line`, `area`, `scatter`, `pie`, `donut` or `stacked-bar`. Bind it to a table with `x` (the column for the labels) and `y` (one column per series), or to a data-store series with `"series": "<name>"`. It may also carry its own `labels` and `series: [{ "name", "values" }]`. Give it `title`, `takeaway`, `xLabel`, `yLabel` and `unit`.
  - `table`: `table` and optional `columns` and `title`.
- **Where the numbers come from**: every tile takes `source` (the command, file or query) and `asOf` (ISO 8601). They show as a source line under the tile or KPI group.
- **`data.tables`**: `{ "columns": [...], "rows": [[...], ...] }`, or rows written as objects keyed by column. **`data.series`**: time series of `{ "t", "v" }` points. `write_artifact_data` and refresh schedules append points to a series, and an open dashboard redraws.

## Rules

- **Every number comes from a source you ran or read in this task**: a command, a file or a tool result. Never write a number you estimated, remembered or made up, and no example data in a dashboard of the person's own figures.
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

The app checks the KPI row, title, takeaway, series and axes rules on every version and returns what it finds; fix each finding with an update.

## Examples

### 1. Build health

Tiles for median build time, failure rate and queue time over the last 50 runs (from the CI's JSON export), a line chart of build time per run, and a table of the slowest jobs with their median duration.

### 2. Cloud cost this month

Tiles for spend to date, forecast and change from last month (from the billing CSV the person attached), a stacked bar chart by service per week, and a table of the top 10 resources by cost.

### 3. Test suite status

Tiles for passed, failed and skipped (from the test runner's JSON reporter), a bar chart of the slowest 10 files, and a table of the failures with file, test name and first line of the error.
