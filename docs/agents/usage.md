# Reports of the use of agents, and what they cost

For finance, who charges the cost of agents to departments, and for whoever wants to know what a month cost and for whom. A report has the use of any days by package, agent, workflow, release, model, person or program, cost centre, day, week or month, or by two of them, beside the days before: runs, people, tokens and cost, how fast agents were, how many runs failed or asked a person, and the time that they save. It is [a page of the Console](#the-page), a file for a spreadsheet, and a route for a finance program.

This part is off until an administrator [turns it on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or the settings file names it for an area:

```yaml
areas:
  finance:
    features: [usage, settings]   # "settings": administrators change what stands below in the Console
    usage:
      months: 24                  # how long the sums stay, 1 to 120
      byPerson: true              # false: nobody sees what one person has used
      costCentres:
        - { id: "4711", title: Customer service, groups: [service-team] }
        - { id: "4712", title: Accounts }
      costCentre: "4712"          # for everything that no other rule says something about
      costCentreFrom: order.cost_centre
      saves:                      # how much of a person's time something saves
        - { package: helpdesk, agent: answers, minutes: 6 }       # each conversation with this agent
        - { package: refund, workflow: refund, minutes: 12 }      # each run of this workflow that ends well
```

Everything below `usage` can be left out. Without the part nothing here holds: nothing is counted, and its routes answer 404. The page **Cost** is then as before, with at most 92 days from the record of the runs.

## What is counted

Each call of a model and each use of a tool is added to the day on which it was, in the time zone of the area: tokens in (with those of the cache), those of them that came from the cache, tokens out, calls, calls without a price, tools, and the cost in US dollars to the last digit. The database does this itself, in the same transaction that writes the call into the [record](record.md). So a call is in the sums once, also when a program is killed in the middle, and also when several programs work at once.

- **A run counts once in a month**, with its first call of a model. A run over the end of a month is in both, each with what it used there. A run that asked no model costs nothing and is not in the count of runs.
- **For whom:** the person in whose name the run works, who started it by hand, or who writes in the [conversation](conversations.md); else the access key of the program that started it. What a time, an event or a test began belongs to nobody. A helper and a run that a step starts belong to whoever the run at the top is for.
- **The overview and the page of the agents** say from these numbers what each agent did and cost today, and so does the route `costs.list`. So they are there at once, however many runs a day has, and what a day has cost stays when its runs are deleted.
- **A month that is over does not change any more.** The cost of a call is written down with the price of its day. A new price, another cost centre and another group count from then on.
- **Test runs count too**, because they cost money. They stand under "Times, events and tests".
- **A call without a price** adds nothing to the cost, and the report says how many there are. Put the price into the [settings](models.md).

The sums stay when the runs are deleted. When the part is switched on, the program counts what the record still has, from the newest to the oldest, beside its work: about a thousand events in half a second. All areas begin within moments of the start, and then the old record of one after the other is counted. Before an area has begun, its reports answer 503 with `still_counting`, and the page Use says so and asks again by itself. Until it is through, the page says so and there is no file, because the file would look like all of it (409, `still_counting`).

There is one currency, the US dollar, because the [prices of the models](models.md) are in it.

### Beside the runs

A model is also asked when no agent is at work: by a judge that looks at runs that are over, for a page of a scan, or to see whether a text is about a topic. That is not in the reports and in no [budget](budgets.md), because it belongs to no run, to nobody and to no cost centre. But the vendor of the model wants money for it. So the page **Cost** says below its numbers, under **Beside the runs**, how much it was in the same days and what for:

| Line | What asks |
| --- | --- |
| Checks of texts | Whether a text is about a [topic](content-checks.md), or against a [rule in words](checks-by-a-model.md), also within a run |
| Judges of the quality | The [sample of each day](quality.md), rounds of judging, and what cases have in common |
| Whether an agent still answers | The question of a [sign of life](connect-studio.md) |
| Questions about runs | What people [ask about runs](run-questions.md) |
| Pages | Pages of scans and photos that [a model reads](files.md) |
| Knowledge bases | Drafts, [facts in documents](knowledge-facts.md), and which knowledge base a question is about |
| What agents remember | Which entries of the [memory](memory.md) say the same |
| Texts of other programs | The checks that [other programs ask for](checks-for-programs.md) |
| Findings | Which findings have something in common, when [Studio](connect-studio.md) asks |
| Tests of the models | Whether [a model still works](models.md) |
| Texts and questions for the search by meaning | The model that [turns texts into numbers](search.md#a-model-of-a-vendor), and the one that sorts what was found |
| Translations | What waits for somebody, [in their own language](approvals.md#in-another-language) |

- **The runs and this together are what the area used of its models.** What a whole test run or a simulation uses for which Studio starts a program of its own stands with its result in Studio.
- **Checks by rules in words** are the one thing that two places say: the page of a run has them in the cost of the run, because its limits count them, and the page Cost has them here.
- It is counted with each answer, from the day on which the Runtime got the version that can do it. The sums stay as long as those of the reports, and 24 months in an area without the part. A call is missing only when the database does not answer at that moment: then the log says `cost_beside_runs_not_counted`. Those of the search wait for the database in the memory of the program.
- Programs ask `GET /api/v1/areas/<area>/costs/beside-runs?from=2027-03-01&to=2027-03-31`.

### Beside the bill of the maker

At the end of a month, the maker of a model sends a bill, and somebody wants to know whether it is right. The reports above cannot answer that: they follow the runs, in the days of the area, and a bill follows an account, in days of its own. So the page **Cost** has a link, **Compare with the bill of the maker** (`areas/<area>/cost/bill`). It is there in every area, with or without the part. Choose the month, and each [connection](models.md) has a card:

| On the card | On the bill |
| --- | --- |
| Tokens read, from the cache, into the cache, written | Each of them has a line of its own, because each has its own price |
| Searches | Models that sort are paid for each search. One with more than a hundred texts, or with long ones, counts as several |
| Pictures | Those of models that make [pictures](pictures.md) |
| The days | They end where the maker ends them: at midnight in UTC, and at Google at midnight in California |

**Every question that went out is in it**, whoever asked it: runs, tests, everything of [beside the runs](#beside-the-runs), and questions whose answer nobody waited for, such as the ones of a run that was canceled. Questions that the maker does not charge are not in it ([who charges what](models.md#a-question-without-an-answer)). **Save as CSV** has a line for each model and each day.

What can still differ stands on the page, as far as it can know it:

| The page says | Why |
| --- | --- |
| The maker said no numbers for 3 calls | The numbers come with the last piece of an answer. One that broke off has none, and then the highest that it can have used counts. So the bill is lower, never higher |
| 1 question got no answer in time | It is not counted here. A maker that has read it can charge it |
| 88 calls have no price | The sum is too low, and the line of the model says it too. Write a price to it on the page Models or in the settings. It counts from then on |
| Other areas ask with the same account | What they use is on the same bill. Whoever sees those areas finds it there |
| Counted from 4 Jan 2027 on | The Runtime counts by account since the version that can do it |

Nobody can see here what other programs use with the same account, which discounts, credits and taxes a contract has, and what a maker writes down late: in Azure, a call can come onto the bill [three days later](https://learn.microsoft.com/en-us/azure/cost-management-billing/costs/understand-cost-mgt-data).

- **Sums by the account** stay as long as those of the reports, and 24 months in an area without the part. They have no text, no name and no run.
- A program asks `GET /api/v1/areas/<area>/costs/by-account?month=2027-01`, and with `format=csv` it gets the file. With `language=de` the file is for people: German headings, a semicolon and a comma.
- While the database does not answer, the sums wait in the memory of the program. When it ends before the database is back, they are lost. When the database refuses them, the log says `cost_by_account_not_counted` with the number of calls.
- The rules of the makers were read on 2 January 2027 and tried against made-up makers that write a bill by these rules. Nobody here has laid it beside a real bill yet.

## Cost centres

Each run gets its cost centre when it begins, and keeps it. The first of these that says something counts:

1. **The case**: `costCentreFrom` names the field in the input of the workflow, such as `cost_centre` or `order.cost_centre`. What stands there counts only when it is the `id` of one of `costCentres`. So a text from outside cannot invent one.
2. **A group of the person** in the [sign-in service](runtime.md#who-may-do-what): the first cost centre in the list with one of the groups.
3. **`costCentre`** of the area.

A run that a step starts has the cost centre of the run at the top. A program that starts runs says the cost centre in the input.

## Who sees it

| Who | Sees |
| --- | --- |
| Administrators and auditors of the area | Everything, also by person |
| Builders and operators | Everything but persons: neither the report by person nor the one with everything at once (403, `people`) |
| An access key of the role `costs` | The same as an administrator, and nothing else in the Runtime |
| Everybody else | Nothing |

**When nobody is to see what one person has used**, for example because the works council asks for it, write `byPerson: false`. Then all people are one line, from the first day on that there are sums, and this cannot be taken back for the past: who it was is not kept. Programs keep their names. An administrator can switch this off in the Console alone; to name people again takes a second one, and it cannot be done in the Console when the file says `false`. The same switch counts for the numbers above the runs, for files of runs, for limits and for rechecks: [what the program shows of single people](single-people.md) has all of it, for a talk with a works council.

**Somebody who has left** becomes a number, such as "Gone: person 41", in all months: at once when an administrator says that the person [has left](runtime.md#when-somebody-leaves), and within an hour when their account was closed. Nobody can say later who it was. The sums stay as they are.

A report has no text of a case, no name of a customer and no run.

## From a number to its runs

In an area with the [new part](runtime.md#new-parts-of-an-area) `runs`, each number of runs on the page opens the [list of these runs](console.md#finding-runs-by-everything), with the filter for the line, the one above it, and the days: the agent, the workflow, the release, the model, the person or the program, or the cost centre. The page of the days does the same. Whoever opens it sees the runs that they may see.

- The list has the runs that **began** in this time. A run that began on the last day of October and asked a model again in November costs something in both months, and stands in the list of October.
- A run whose [record is deleted](record.md) after its time still stands in the list, without what it did.
- Some lines open nothing, because no filter can ask for them: people who are not named, what times, events and tests used for nobody, steps without an agent, and an agent within a workflow of another package. Their runs are in the list of **All together**.

## The page

The page **Cost** of the Console begins with this month by agent, beside the days of the month before. Above the table stands what the report is about, and each choice is at once in the table and in the address. So a link that somebody sends shows the same, and "back" goes one choice back.

| Field | Is |
| --- | --- |
| Time | A time with a name, such as **Last quarter**, one month, or **Two days…**. [Any days](#any-days) says which days that are, and they stand above the table |
| beside | The time before, the same days a year ago, or nothing. The runs and the cost say by how many per cent they changed. Whoever puts the pointer on it, or hears the page, gets the number of before |
| by, then | One grouping, and a second one within it. A line opens and shows what is in it; the first one is open. **Person** is there for administrators and auditors. **Choice of a connection** says what the runs with each of [several accounts](connection-choices.md) cost |
| Columns | Nine of twenty stand there, until somebody chooses others. The browser remembers them, and they stand in the address |

- People do not add up. When they stand in two lines, **All together** says how many are in both.
- **Save as Excel** and **Save as CSV** give the report [as a file](#the-file). **For programs** has the address of this report for a [finance program](#for-finance-programs). A time with a name stays a name in it, so a program that asks for `last_month` always gets the last one.
- The [limits](budgets.md) stand below the table, and above it when one of them holds something back.
- An address from before, such as `?month=2026-12&by=person`, shows what it always showed. **The cost day by day** has a chart of at most 92 days.

## Any days

A month is what finance charges. Whoever answers for an agent wants its last week or its last year, and more than its cost. The route [`usage.report`](#a-report-for-any-days) has reports for any days that the area still keeps:

- **The time** is a name (`today`, `yesterday`, `this_week`, `last_week`, `7_days`, `30_days`, `90_days`, `this_month`, `last_month`, `this_quarter`, `last_quarter`, `6_months`, `12_months`), a month of the calendar, or any two days. All of it is in the time zone of the area. A week begins on Monday, also the one over New Year. What is called "this" and "last so many days" ends today; `6_months` and `12_months` are this month and the five or eleven before it.
- **Beside it** stands the time before, or the same days a year ago. A month until the 12th stands beside the month before until its 12th, a quarter that runs beside as much of the one before, and a week beside the days of the week a year ago with the same names. When the days beside are older than what the area keeps, nothing stands there.
- **By one thing or by two**, such as by cost centre and then by agent. What adds up does so to the last digit: the agents of a cost centre are what the cost centre has, and the cost centres are the total. People do not add up, because one person can use two agents; times and shares do not either.

| Column | Is |
| --- | --- |
| Runs | Those that asked a model |
| Runs, also without a model | All that began in these days |
| Conversations | Those that began in these days |
| People | For how many people and programs agents have asked models. None when the area names nobody |
| Tokens; tokens in, from the cache, out, for thinking | As in [What is counted](#what-is-counted). Those for thinking are part of those out, and only vendors that tell them have any. They are counted since migration 0202: the answer names the day (`thinkingSince`) |
| Cost | In US dollars |
| Cost of a run, part of the cost | The cost divided by the runs that asked a model, and how much of the cost of the whole report it is |
| Middle time, average time, 95 of 100 | How long runs worked that are over, without the time in which they waited for a person. The middle one: half of them were faster. The middle and the 95 of 100 are at most one hundredth more than they were |
| First word | How long people waited for the first word of an answer, the middle one |
| Failed | Runs that failed, of all of them |
| Asked a person | Runs that waited for a person at least once, of all of them |
| Score | What the [judges](quality.md) gave, from 1 to 5 |
| Time saved | Minutes that the settings of the area name in `saves`, times the conversations with an agent or the runs of a workflow that ended well. Nobody can measure this, so without `saves` there is none |

**When does a run count?** In a report for one month of the calendar, or for the part of it until today, a run counts as above: in each month in which it asked a model, so the number is the one that finance knows. In all other reports, and in those by week and by month, it counts once, on the day on which it began. The columns about time, errors and conversations always look at the runs that began in these days. Cost and tokens stand on the day on which they were used, in every report.

**A report that takes long.** A report over twelve months with five million runs takes some seconds. One with a line for each of thousands of people and each of their agents can take longer than anybody waits for one answer. Then the answer is 202 with `isBeingMade`, and you ask for the same again after the seconds in `retry-after`: it is made only once. It is kept for two minutes after it is done.

## Reports by themselves

A report can go out by itself, each Monday or on the first of a month: by email with its file to people, or to the address of a program. It holds what the page would show at that moment, by the time zone of the area. A report is a [setting of the area](area-settings.md), `reports.<name>`, so it has versions, a reason for each change and, where the area asks for it, a second administrator. It can stand in the settings file too:

```yaml
areas:
  finance:
    features: [usage]
    reports:
      week:
        title: Cost centres of the week
        what: { time: last_week, beside: before, by: cost_centre, then: agent }
        each: monday
        at: "07:00"
        to: { by: email, roles: [auditor], people: [mia@example.com], as: xlsx, language: en }
      month:
        what: { time: last_month, by: cost_centre }
        each: month
        to: { by: webhook, address: "https://finance.example.com/use", secret: { named: finance-reports } }
```

| Field | Is |
| --- | --- |
| `title` | What it is called. Without it: what it is by, such as "Use by cost centre and agent" |
| `what` | The time by its name, what stands beside it, one or two groupings, and the columns, as in [Any days](#any-days). A report has no fixed days: it would say the same each time |
| `each`, `at` | `monday` or `month` (its first day), and the time of the day in the time zone of the area: `07:00` without it. Where the clock leaves out this hour, it goes out right after it |
| `to` with `by: email` | Everybody with one of these `roles`, and these `people` by their address: at most 50. `as` is `xlsx` (as without it) or `csv`, `language` is `en` (as without it) or `de`, for the email and for the file |
| `to` with `by: webhook` | The `address` of a program, and the [secret of the area](named-secrets.md) that signs each call |
| `on` | `false`: it waits, and nothing is sent |

- **Only to people who may see it.** Administrators, auditors, builders and operators see the use of an area. What single people have used is for administrators and auditors alone, so a report by person goes to no other role. A page refuses an address of somebody who may not see the report. On each day it is asked once more, right before it goes out: whoever has lost the role gets nothing, the record of the area says so, and when nobody is left or a named address is not here any more, the page Problems says it.
- **It goes out once.** Several programs work together, and one of them sends it. When a program is killed in the middle, another one goes on after a quarter of an hour. Where that happened at the very moment of sending, an email or a call can arrive a second time: then it has the same number (`Message-ID`, or `webhook-id`), so mail programs and your program can tell.
- **A new one does not go out at once**, and neither does one whose time somebody has changed: at the next Monday, or the next first of a month. After weeks in which no program ran, only the last one goes out.
- **A [stop](stops.md) does not hold it back.** A stop ends the work of agents. A report is for people, who want to know then more than ever what was used until the stop. An administrator switches a report off with **It goes out**.
- **When it cannot be sent**, it is tried again after 1, 5 and 15 minutes, and after 1, 3, 6 and 12 hours. Then the page Problems says why. An answer such as 404 or a mailbox that does not exist ends it at once. While the record from before is still being counted, it waits: half a report would look like a whole one.
- **The email** has the runs, the conversations, the people, the cost, the failed runs and the time saved of the whole report as text, a link to the same days on the page, and the file. A file of more than 10 MB is not sent: the email says that it is on the page.
- What the people of an area have used can be a matter for your works council, also when it goes out by itself. See [Who sees it](#who-sees-it).

**The call of a program** is a `POST` with JSON, signed as [each call of the Runtime](programs.md#a-call-when-something-happens) by the rules of Standard Webhooks:

```json
{
  "type": "usage.report",
  "timestamp": "2027-01-01T06:00:00.000Z",
  "data": {
    "area": "finance", "report": "month", "from": "2026-12-01", "to": "2026-12-31", "by": "cost_centre", "then": null, "currency": "USD", "isTest": false,
    "csv": "from,to,cost_centre,cost_centre_title,runs,…",
    "link": "https://agents.example.com/api/v1/areas/finance/usage/report?from=2026-12-01&to=2026-12-31&by=cost_centre&format=csv"
  }
}
```

`csv` is the file with commas for a program, as [below](#a-report-for-any-days). Above 1 MB it is `null`: fetch it from `link` with an access key of the role `costs`. Answer with a status from 200 to 299 within 20 seconds, and do the work after it.

**On the page Use**, the card **Reports by themselves** below the table has a row for each report: what stands in it, when it goes out next, to whom, and what became of the last one. Administrators and auditors see the names, everybody else sees how many people get it. An administrator makes one with **+ Report**: the form begins with what the page shows now, of days that are over. A click on the name of a report opens the same form for a change.

- **Send it now** sends the report as it stands in the form, also before anybody has kept it: an email goes to you alone, a program gets the call marked as a test.
- For the address of a program, **Make a new secret** makes the value up and shows it once. Give it to the program: it checks each call with it. This needs the part `connections` in the area. Without it, write the name of a secret that the settings file has.
- **Keep** asks for a reason, for the [list of changes](area-settings.md). Nothing goes out at that moment. With **It goes out** a report waits without being lost, and **Take the report away** ends it.
- Reports of the settings file stand in the same list. Where the file has `locked: [reports]`, no page changes them.

Two routes are for the page: `usage.planned` says which reports there are, when each goes out next and what became of the last one, and `usage.send_planned` sends one now, also one that nobody has saved yet. An email then goes to whoever presses alone, and a program gets it with `isTest`.

## All Runtimes together

Studio has the same report over all connected Runtimes of an organisation: [Reports for any days](all-runtimes.md#reports-for-any-days). It holds what the administrators
of each area let Studio know, and without them only runs, failed runs, cost and scores.

## When one package calls another one

What a run uses in a flow or an agent of [another package](other-packages.md) stands in the line of the package that was called, and once in the total. The report by package shows it at both all the same:

| Package | US dollars | Beside it |
| --- | --- | --- |
| New offers | 4.10 | Beside this, in Credit check (1.20) |
| Credit check | 3.00 | Of this, for New offers (1.20) |

Together they cost 7.10. When the credit check calls a third package, that stands at both packages above it. A run for another package counts as a run of its own.

## The file

**Save as CSV** and **Save as Excel** on the page give the report as it stands there: with its columns, in the language of the page, and with the runs and the cost of the days beside it in columns of their own. By two things there is a row for each of the finest lines, so a column that adds up has the whole. In the file for Excel, amounts are numbers and days are days. In a file with commas, between the cells and in the numbers stand the signs of the region of your computer, so [your spreadsheet](console.md#a-file-in-your-spreadsheet) opens it with numbers in it: `4,5` and semicolons in Germany or France, `4.5` and commas in the United States. There is no line with the total. A name that a spreadsheet would take for a formula begins with `'`.

## For finance programs

`GET /api/v1/areas/<area>/usage` with an access key of the role `costs`, which begins with `nxc_`. An administrator makes it under **People and keys**. It can read this route and [the one for any days](#a-report-for-any-days) and do nothing else, so it can stand in the settings of another program.

```sh
curl -H "Authorization: Bearer nxc_…" \
  "https://agents.example.com/api/v1/areas/finance/usage?month=2026-12&by=all&format=csv"
```

| Parameter | Is |
| --- | --- |
| `month` | `2026-12`. Without it, the month that runs now. A month that was not yet is refused (400), and one that is not kept any more too (404, `too_old`) |
| `by` | `agent` (as without it), `package`, `workflow`, `release`, `model`, `person`, `cost_centre`, `day`, or `all`: a line for each of these at once, without the day |
| `format` | `json` (as without it) or `csv` |
| `language` | Only for a file that a person opens: `en` or `de`. Leave it out for a program |
| `separator` | What stands between two cells: `comma`, `semicolon` (and `4,5`) or `semicolon_point` (and `4.5`). Without it a comma, and in a file in German a semicolon |

Without `language` the names of the columns never change: `month`, the ones of the grouping such as `payer_kind`, `payer_id`, `payer`, `cost_centre` or `agent`, and then `runs`, `model_calls`, `model_calls_without_price`, `tokens_in`, `tokens_cached`, `tokens_out`, `tool_calls`, `cost_usd`. A report by `package` has `cost_usd_for_others` and `cost_usd_in_others` behind them, which are in no sum. A new column comes at the end. The file is UTF-8, with a comma and a point unless `separator` says otherwise, and quotation marks as RFC 4180 has them.

### A report for any days

`GET /api/v1/areas/<area>/usage/report`, with the same key and the same rights:

```sh
curl -H "Authorization: Bearer nxc_…" \
  "https://agents.example.com/api/v1/areas/finance/usage/report?time=last_quarter&by=cost_centre&then=agent&format=csv"
```

| Parameter | Is |
| --- | --- |
| `time`, `month`, or `from` and `to` | [Which days](#any-days). One of the three; without any, this month. Both days of `from` and `to` are in the report, and it ends today at the latest. Days that are not kept any more are left out in JSON (`isCut`) and refused for a file (404, `too_old`) |
| `beside` | `none` (as without it), `before` or `year_ago`. In JSON, and in a file that a person opens: there the runs and the cost of those days stand in columns of their own |
| `by`, `then` | `agent` (as without it), `package`, `workflow`, `release`, `model`, `person`, `cost_centre`, `day`, `week`, `month`; `then` is a second one within each line |
| `columns` | For JSON and for a file that a person opens, with commas between them: `runs`, `all_runs`, `talks`, `people`, `tokens`, `tokens_in`, `tokens_cached`, `tokens_out`, `tokens_thinking`, `cost`, `cost_per_run`, `cost_share`, `middle_time`, `average_time`, `p95_time`, `first_word`, `failed`, `waited`, `score`, `time_saved` |
| `format` | `json` (as without it), `csv` or `xlsx` |
| `language`, `separator` | As above |

A file with commas without `language` is for a program and never changes its form, whatever `columns` says: `from`, `to`, the columns of `by` and of `then` such as `cost_centre`, `cost_centre_title`, `agent_package`, `agent`, `agent_title`, and then `runs`, `model_calls`, `model_calls_without_price`, `tokens_in`, `tokens_cached`, `tokens_out`, `tokens_thinking`, `tool_calls`, `cost_usd`, `people`, `all_runs`, `conversations`, `runs_failed`, `runs_waited`, `middle_ms`, `average_ms`, `p95_ms`, `first_word_ms`, `score`, `saved_minutes`. Each of the finest lines is one row, so the sum of a column that adds up is the total. An empty cell means that nobody knows it, and 0 that it was none. A new column comes at the end.

JSON has at most 5,000 lines, the dearest first, and says how many more there are (`more`). A file has all of them.

The month that runs is not over: `isOver` in the JSON says so. Fetch a month from its first day after on, and once more on the third: a call that began at midnight can be written down a moment later.

## For whoever runs the Runtime

- **Size.** One row for each day, agent, model, person and release that there was, eight at the most when many run at once. A month with 1.2 million runs is read in under a second.
- **Reports for any days** with a million runs in a year take 1.5 to 3 seconds on a machine with four processors, and with 5 million 6 to 8 seconds, also by person and agent. While three of them take longer than eight seconds, a program begins no other one: whoever asks hears that others wait (503, `reports_wait`).
- **Time.** Each call that is written down takes about one millisecond more.
- **Where it is.** [The tables](database.md) `usage_areas`, `usage_lines`, `usage_days`, `usage_runs` and `usage_gone`. They are in each [backup](restore.md).
- **Switched off again**, the counting goes on so that no month has a hole, and nobody sees it. Months still go when they are too old, and so do the names of people who left.
- **Reports by themselves** are looked for every 30 seconds by each program: `use_report_times` says when each is due, and `use_report_sends` to whom one went. They are not sent while an area [waits after a restore](restore.md). Emails go through the mail server of the [settings](runtime.md), 60 of one report at a time.
- **In the log:** `report_sent`, `report_not_sent` with why, and `report_not_made` for those that go out by themselves; `usage_counts_the_old_record` when it begins with the old record, `usage_cleaned` when days or names went, `usage_not_looked_at` when the database did not answer. It tries again after 30 seconds.
