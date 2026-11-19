# Data artifacts (`data`)

A `data` artifact is a dashboard of numbers to watch: build times, costs, test results, sales. It shows KPIs, charts and tables drawn from data, and can stay live: its numbers update when its data store is written by a schedule or by the agent.

## Content format

A dashboard page: one standalone HTML document that keeps the page contract (see the artifacts guide), with its numbers held in the artifact's data store and read through the data bridge (`~/.nexgile/docs/pages.md`), and charts drawn with the kit's chart library.

## Rules

- **Every number comes from a source you ran or read in this task**: a command, a file or a tool result. Never write a number you estimated, remembered or made up, and no example data in a dashboard of the person's own figures.
- **A number worked out from other numbers** (a total, a rate, an average) is worked out by a command over the source, not in your head.
- **Say where each number comes from and when**: a source line under each chart or KPI group with the command, file or query, and the time it was read (`<time datetime="…">`).
- **Summary before detail**: 3 to 6 KPI tiles at the top only when those figures are the point, then the chart that explains them, then the table behind it.
- **State shown by form**: a status pill or a severity stripe for anything that needs attention; semantic colours (good, warning, critical) kept apart from the accent.
- **Charts to scale** from the kit's chart library, colours from the page's chart tokens, with a caption and the numbers also in a table.
- **A source that fails gives no number**: say so where its figures would be ("npm test stopped before it reported: exit code 1").
- **No personal details** (names, e-mail addresses) unless the person asked for them; count or group them instead.

## Examples

### 1. Build health

Tiles for median build time, failure rate and queue time over the last 50 runs (from the CI's JSON export), a line chart of build time per run, and a table of the slowest jobs with their median duration.

### 2. Cloud cost this month

Tiles for spend to date, forecast and change from last month (from the billing CSV the person attached), a stacked bar chart by service per week, and a table of the top 10 resources by cost.

### 3. Test suite status

Tiles for passed, failed and skipped (from the test runner's JSON reporter), a bar chart of the slowest 10 files, and a table of the failures with file, test name and first line of the error.
