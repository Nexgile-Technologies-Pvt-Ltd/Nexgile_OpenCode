# Measurements: targets from what today's system really does

"The new system shall be as fast as the old one." Nobody knows how fast the old one is, so nobody can say later whether that
was met. IMP-8 starts the other way round: you bring what was measured, choose how much better or worse the new system may be,
and get a requirement with both numbers:

> WHEN the nightly run starts at 22:00 with 1,200,000 records THEN THE payroll SHALL finish by 06:00 (today, November 2026:
> 04:50 on average, 05:25 on the worst day, 30 November 2026)

Open a project's **Features** and choose **What was measured** (`…/specs/<KEY>/measurements`). **Choose quality targets** has a
link to the page too.

**What it does not do:** Nexgile measures nothing in your system and asks no scheduler. You export the values with your own
tools. It also never proposes a margin: that number is a decision, and the field for it is empty until a person fills it in.

## What to measure

The page lists it for each kind of system (batch processing, web shop, API and so on), with the reason. **Download a file to
fill in** gives you a CSV file with one line for each.

Take **a whole month with its end**, at best the busiest one: runs often take longest at the end of a month. When no month's
end is in the values, the page says so on each one.

## The file

| Column | What it has |
| --- | --- |
| `name` | What was measured: `Nightly run: end`. The part before the colon is the thing, the part after it is what was measured of it |
| `value` | A number, a time of day (`05:25`) or a duration (`7:25`) |
| `unit` | See below |
| `period` | A day (`2026-11-30`), an hour of it (`2026-11-30 10:00`), a month (`2026-11`), or from one day to another (`2026-11-01 to 2026-11-30`). For a run past midnight: the day it started, the same one for its start, its end and its records |
| `source` (may be left out) | Where the value comes from: `Control-M` |

```csv
name,value,unit,period,source
Nightly run: start,22:00,time,2026-11-30,Control-M
Nightly run: end,05:25,time,2026-11-30,Control-M
Nightly run: records,1200000,records,2026-11-30,Control-M
Search: answer time,640,ms,2026-11-30,Web server
```

- **Units** are kept as one: 300 ms and 0.3 s are the same value. Known are durations (`ms`, `s`, `min`, `h`, `hh:mm:ss`,
  `hh:mm`, `mm:ss`), times of day (`time`), sizes (`MB`, `GB`, `TB`, `GiB`), numbers of something (`records`, `orders`,
  `calls`, `million`), numbers in a time (`calls/h`, `requests per second`) and percent. Common German and French words work
  too. A unit that is not known is refused with its line, and so are two kinds of unit under one name.
- **Places of 100**: with 20 values or more the page works out how long 95 of 100 took. When your tool gives only that number,
  put it into the name: `Search: answer time p95`.
- The first line names the columns, in any order. The separator can be a comma, a semicolon or a tab. Fill the file
  in with Excel and save it as CSV or as a workbook (`.xlsx`), with up to 50,000 rows and 200 names. Say when a CSV file writes
  numbers as `1.234,5`; where your browser's language does so, that is chosen already, and the file to fill in has semicolons, as
  your Excel expects. A workbook keeps its numbers and days without such a question.
- A day with slashes, such as `11/05/2026`, is read only when another day of the file shows which number is the month
  (`11/30/2026`). Else write `2026-11-05`.
- A time of day, and a length of time, may also stand there as `10:00:00 PM`, as a spreadsheet in America saves it: `7:30:00 AM` in `hh:mm`
  is seven and a half hours.
- **Nothing about people.** A column that is not in the table, and a cell that looks like an email address, are refused with
  the line and the column. A name of a person can still slip through: leave it out.

**Check the file** shows what it comes to, and how that differs from the values before, and keeps nothing. **Import** keeps the
average, the worst value with its day and the places of 100 of each name. The rows themselves are not kept. The same rows
again change nothing. A project has up to 200 imported files.

### Ready queries

Each writes the file above. Put your own names and days in. The PostgreSQL, web server and Prometheus ones were tried on
made-up data; those for SQL Server and Oracle follow the makers' descriptions of the tables and were not run.

**PostgreSQL**: the size of the database, and how much arrived each day (`psql --csv -c "…" > measurements.csv`).

```sql
select 'Database' as name, round(pg_database_size(current_database()) / 1e9, 3) as value, 'GB' as unit, current_date as period, 'PostgreSQL' as source;

select 'Orders' as name, count(*) as value, 'orders' as unit, created_at::date as period, 'PostgreSQL' as source
from orders where created_at >= date '2026-11-01' and created_at < date '2026-12-01'
group by created_at::date order by period;
```

**A web server's log**: nginx with `log_format timing '$time_iso8601 $request_time $request_method $uri';`. The first command
writes how long 95 of 100 answers took on each day, the second how many calls came in each hour.

```sh
awk '$4 == "/search" { print substr($1, 1, 10), $2 }' timing.log | sort -k1,1 -k2,2n | awk '
  function out() { if (n) printf "Search: answer time p95,%s,s,%s,nginx\n", v[int((n * 95 + 99) / 100)], day }
  BEGIN { print "name,value,unit,period,source" }
  $1 != day { out(); day = $1; n = 0 }
  { v[++n] = $2 }
  END { out() }' > measurements.csv
awk '$4 == "/search" { n[substr($1, 1, 13)]++ }
  END { for (h in n) { t = h; sub("T", " ", t); print "Search: calls," n[h] ",calls/h," t ":00,nginx" } }' timing.log | sort >> measurements.csv
```

**Prometheus**: 95 of 100 answers for each day, from a histogram. A value at midnight is that of the day before.

```sh
curl -sG "$PROMETHEUS/api/v1/query_range" --data-urlencode 'start=2026-11-02T00:00:00Z' --data-urlencode 'end=2026-12-01T00:00:00Z' --data-urlencode 'step=1d' \
  --data-urlencode 'query=histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket{handler="/search"}[1d])))' |
  jq -r '["name","value","unit","period","source"], (.data.result[0].values[] | ["Search: answer time p95", .[1], "s", (.[0] - 86400 | todate[:10]), "Prometheus"]) | @csv' > measurements.csv
```

**SQL Server Agent**: start and end of each run of a job
([`sysjobhistory`](https://learn.microsoft.com/en-us/sql/relational-databases/system-tables/dbo-sysjobhistory-transact-sql)).

```sql
with runs as (
  select j.name, datetimefromparts(h.run_date / 10000, h.run_date % 10000 / 100, h.run_date % 100, h.run_time / 10000, h.run_time % 10000 / 100, h.run_time % 100, 0) as started,
    h.run_duration / 10000 * 3600 + h.run_duration % 10000 / 100 * 60 + h.run_duration % 100 as seconds
  from msdb.dbo.sysjobs j join msdb.dbo.sysjobhistory h on h.job_id = j.job_id
  where j.name = 'Nightly run' and h.step_id = 0 and h.run_status = 1 and h.run_date between 20261101 and 20261130)
select name + ': start' as name, convert(char(8), started, 108) as value, 'time' as unit, convert(char(10), started, 23) as period, 'SQL Server Agent' as source from runs
union all
select name + ': end', convert(char(8), dateadd(second, seconds, started), 108), 'time', convert(char(10), started, 23), 'SQL Server Agent' from runs;
```

**Oracle Scheduler**
([`ALL_SCHEDULER_JOB_RUN_DETAILS`](https://docs.oracle.com/en/database/oracle/oracle-database/19/refrn/ALL_SCHEDULER_JOB_RUN_DETAILS.html)),
with `set markup csv on` in SQL*Plus:

```sql
select 'Nightly run: start' as name, to_char(actual_start_date, 'HH24:MI:SS') as value, 'time' as unit, to_char(actual_start_date, 'YYYY-MM-DD') as period, 'Oracle Scheduler' as source
from all_scheduler_job_run_details where job_name = 'NIGHTLY_RUN' and status = 'SUCCEEDED' and actual_start_date >= date '2026-11-01'
union all
select 'Nightly run: end', to_char(actual_start_date + run_duration, 'HH24:MI:SS'), 'time', to_char(actual_start_date, 'YYYY-MM-DD'), 'Oracle Scheduler'
from all_scheduler_job_run_details where job_name = 'NIGHTLY_RUN' and status = 'SUCCEEDED' and actual_start_date >= date '2026-11-01';
```

**Another scheduler** (Control-M, Tivoli, Automic, cron): export its history of runs, and rename the columns in a spreadsheet.

### From a script

The same import works with an API token that has the scope `specs:write` ([../cloud/api-tokens.md](../cloud/api-tokens.md)).
The person needs a role that writes the project's tests; a service token needs the role Admin.

```sh
curl --fail-with-body -X POST -H "Authorization: Bearer $NEXGILE_TOKEN" -H 'Content-Type: text/csv' --data-binary @measurements.csv \
  "https://<your address>/api/v1/orgs/$ORG/spec-projects/$PROJECT/measurements/imports?decimal=point"
```

`check=true` only looks and keeps nothing. A refused file answers 400 `validation_failed` with `details.reason`, the `column` and
the `row`, never a value of the file.

### From the plan of a night batch

When the project has the [plan of its batch jobs](batch-jobs.md), its page hands the usual durations and the latest ends over with one
button, as `PAYCALC: usual duration` and `PAYCALC: latest end`. No file is needed.

## Targets with a margin

**Suggest targets** lists the values that can have one. For each you choose:

- **the margin**: percent of today's value, or minutes for a time of day. 20 allows 20% more than today, 0 as much as today, -10
  asks for 10% less;
- **what it is about**, when the name in the file is a code (`PAYRUN01`: "the pay run"), and **what will measure it**, such as a
  load test.

You see the whole criterion before anything is suggested, in the document's language (English, German or French). A word that
cannot be tested ("the fast search") is said at its row. When a run starts and how much it works through comes from its other
names (`Nightly run: start`, `Nightly run: records`).

The limit starts from what is measured of the worst case, so that today's system would keep it with a margin of 0: the worst day
for the end or the length of a run, 95 of 100 for an answer time. The values of today stay in the sentence in brackets.

A spec that has a target from the same measurement already does not get a second one: its criterion gets the new values, and
keeps its number, its note and what it calls things. The dialog names that criterion.

The targets are a suggestion in the spec's requirements, below the heading **Quality targets** ([quality-targets.md](quality-targets.md)).
Somebody accepts or rejects them like any other. One set at a time: while one waits, another is refused.

**Ask the agent** opens the agent with the built-in skill [Quality targets](skills.md#quality-targets). It reads the values with
[`list_measurements`](mcp.md), asks for each margin on a card, and suggests your answers with
[`suggest_measured_targets`](mcp.md). It cannot pass a sentence or a measured value of its own. Asked in the project's
constraints, it asks for no margin: it says what was measured and that the requirements of a spec take these targets.

## A second file

Import the same names again after a change. The page says for each one how it differs: "Slower by 18%", "40 minutes later". Red is
only what got worse by 5% or 15 minutes and more.

**A requirement that was set from a measurement keeps it as its [source](sources.md)**, with the values it was set with. When the
new ones are that much worse, or beyond its limit, it is one of the [sources to check](sources.md#sources-to-check), with both
values beside each other. **Still right** takes the new values as its source; the sentence in the document stays as it is until
somebody changes it. **Ask the agent for a change**, or **Suggest targets** with another margin, writes the new values into the
sentence; once that is accepted, they are its source.

**The limit is the one that the criterion says.** Whoever changes `by 05:45` to `by 05:30` changes the target: the page and the
next file go by the new limit, also in another unit (`within 2 hours`). A criterion that somebody wrote in words of their own
does not say its limit to a program: the page then shows the one it was set with, and says that the words are others now.

Deleting a file takes its values off the page. Requirements that were set from them keep what they were set from.

## Targets for numbers of the company map

A requirement can name a number of [the company map](terms.md#the-value-of-a-number) as its target: "the number returns paid on time SHALL stay above 95 %". While the map is on, **What was measured** lists these requirements
with the target of each, a minute or two after they were written. **Ask for its value** asks the sources with your rights and says whether the target is reached, before the release and again after it. Nobody has to bring a file for it, and nothing of the answer is
kept. Who may not ask databases sees the targets without the button, and who may not see a number does not see its line.

## Results

**Results** (`…/specs/<KEY>/results`, and `…/specs/results` for all projects of the organisation) has nothing to do with the files
above. It answers, for a month, a quarter or a year, what somebody asks who pays for the work: how long does it take, how much comes
back, how much is tested, what do agents cost. Each number is compared with the period before, has a small line of twelve months, and
opens the list of what it was counted from.

| Number | How it is counted |
| --- | --- |
| **From the first text to agreed** | The days from the moment a requirements document or a bug report was made to the first time its phase was approved in this period. The middle value: half took less, half took more |
| **From agreed to merged** | For each item finished in this period: the days from the last approval of its requirements before the merge to the merge of its last pull request. The middle value. Items without approved requirements or without a merged pull request are left out, and the page says how many |
| **Sent back or opened again** | Of the items that came to review or were finished in this period, those that went back a step or were opened again. An item that came back three times is counted once |
| **Criteria with a passed test at release** | Of the acceptance criteria in the last release frozen in this period, those with a test whose last run had passed on that day. Criteria marked "not now" are left out |
| **Differences found before release** | Of the [differences](drift-checks.md) between code and documents found in this period, those that were found before a release that had them was frozen. The others were found too late. "Not a difference" and code that was never merged are left out. What a [comparison with old documents](old-specs.md) found and nobody has decided yet is older than every release, so it does not count here: the project's card says how many there are today, and the list behind it has a link to them |
| **Agents, for each finished item** | What the agents cost in this period (chats, jobs, runs, tests), divided by the items finished in it. The cost comes from the prices of the models; work of a model of your own without a price is not in it, and the page says so |

- **Too little says nothing.** With fewer than five of what a number is counted from, the page says "Not enough yet, from 5 finished
  items on" and shows no number. Differences are counted from the first one on. When agents worked and no cost is known, it says
  "Cost not known", never 0.
- **Work that was finished before the project was planned here is in none of these numbers.** [What is taken over](work-items.md#correct-it-and-take-it-over)
  from the history of the code never counts as work of today: not here, not in the progress of a project, a phase or a programme, not on the home page and in no weekly
  report. An item that somebody opens again counts from that day. What it cost to read the history is left out too, and stands on its own page.
- **A period is one of the calendar, in UTC.** The small line has a point for each of the last twelve months; for a quarter or a year each point is the
  quarter or the year that ends with that month. A period that is not over can still change.
- **For the organisation** the same six numbers stand over all projects that you see as a whole, and below them each project with its own.
- **Save as PDF** makes one page to hand on, with the period, when it was made and how each number is counted. **Copy as text** puts
  the same words on the clipboard.

**People are not measured.** No number, list, file or answer of the API names a person, and none can be split by person. Results are
about projects: a manager who wants to compare people will not find it here.

Everybody who sees the whole project sees its results, also a viewer. Guests, and people who see only a part of a project, do not.

## Who may what

| | Viewer, Commenter | Editor and up |
| --- | --- | --- |
| Read the page | yes | yes |
| Import and delete a file (`tests.write`) | no | yes |
| Suggest targets (`document.suggest`) | Commenter: yes | yes |

Guests see none of it. While the kill switch `specs.measurements` is off, everything can be read, nothing can be imported,
deleted or suggested, and no requirement is shown as one to check
([../runbooks/kill-switches.md](../runbooks/kill-switches.md#specsmeasurements)).

For developers: `packages/spec-model/src/{measurement-values,measurements,measured-targets}.ts` calculate and write the sentences,
`apps/platform-api/src/specs/measurements/` keeps and compares ([README](../../apps/platform-api/README.md#measurements)).
A plan of batch jobs hands its usual durations and latest ends over through the same service, `importMeasurements`
([batch-jobs.md](batch-jobs.md#the-times-as-measurements)). The six numbers of [Results](#results) are counted in
`apps/platform-api/src/specs/results/counts.ts`; `packages/shared/src/specs/project-results.ts` says them in words, for the page, the copied
text and the PDF alike.
