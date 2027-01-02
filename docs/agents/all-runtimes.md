# All Runtimes on one page

"What works, what does it cost, and who answers for it?" A company with a few connected [Runtimes](connect-studio.md) finds that on Studio's first page
under **All Runtimes** (`/o/<organisation>/studio/all-runtimes`). The numbers come from each Runtime. No text of a case does.

The page came with the [switch](new-parts.md) `studio.gaps.obs`. While it is off, the page and its email are not there. The numbers that Runtimes tell are
taken all the same, so the page has them when it is switched on.

## What it shows

Choose the days on top: today, or the last 7, 30, 90 or 365. The address keeps the choice, so a link to the page shows the same days to somebody else.

| On top | |
| --- | --- |
| Runtimes | How many there are, how many are not reached, and how many are not connected yet or any more |
| Agents at work | In areas for real work, and how many of them are new in these days |
| Runs, Failed, Cost | The sums of the lines below. A line under them says how that compares with as many days before |

**The comparison takes whole days only**, up to yesterday. The day that is not over yet would make every comparison look like less work. "−0.3 points" at
the failed ones means: 1.7 of 100 runs failed before, and 1.4 now.

Then comes one line for each Runtime and area:

| Column | What it says |
| --- | --- |
| Unit | The [unit](units.md) that the Runtime belongs to. Only where the company has units |
| Agents | How many agents the active packages of the area have |
| Runs, Failed | Runs that began in these days, and how many of 100 failed. More than 5 are marked |
| Waits for people | Runs that wait for a person now, and since when the oldest does |
| Cost | What the models cost. Below it the [budget](budgets.md) of the area, when it has one |
| Quality | The mean of what [judges](judges.md) said of the runs that they scored, from 1 to 5. Below 4 it is marked |
| Answers for it | The people and roles that [answer for the agents](agents-list.md) of this area, whoever answers for the most first |

An area for tests has a line only when something ran in it in these days, because that can cost money too. Its runs and its cost are in the sums, its agents are not in "Agents at work".

**Runs for tests are in none of these numbers**, in no area: what the tests of a package or of a draft did is no work. A run that another run started is a part of that one, so its
cost counts, and it is no run of its own. The [reports for any days](#reports-for-any-days) have both, where an area lets Studio know its use, so their numbers can be higher for the same days.

An area that the settings of a Runtime do not have any more keeps its line while its days
count. A Runtime that was not heard for five minutes keeps its last numbers and says when it was heard last.

**A number that is missing says why.** "Not known": the Runtime was not heard yet, or its version does not tell this number. "Kept back": the settings of the
Runtime say so. Neither is ever shown as 0, and the sums say how many lines are not in them.

Two lists stand below:

- **Agents that nobody answers for**: where each of them works, and who signed the last release of its project. That is the person to ask.
  An agent of a package that was not released in Studio has no project here, so nobody can be named for it: ask whoever looks after its Runtime.
- **Behind the newest release**: each package of which a place runs an older release than the newest one for real work, and each Runtime that does not have the
  newest [content rules](content-rules.md). Areas for tests are left out, because they try what comes.

**Save as CSV** gives a file with one row for each Runtime and area, with the same numbers and the same words where a number is missing, written as
[your spreadsheet](../specs/work-item-views.md#a-table-in-your-spreadsheet) takes it. Its times are by the clock
of your computer, and the heading says which: `Last heard (Europe/Berlin)`. With more than 5,000 lines the page and the name of the file say how many there are. The [record](../cloud/audit-log.md) says who took it.

## From a number to its runs

Studio has no run. When the settings of a Runtime say `studio.tellsConsole: true`, its numbers here are links: they open the same area in the Console of that
Runtime, in a new tab, with the runs of these days, the failed ones, those that wait, the agents or the cost. Behind 0 is nothing, so it is no link. Whoever opens it signs in there and sees what
their role there may see. In an area without the [new part](new-parts.md) `runs` the list has all runs of that state, not only those of these days.

Without the setting the numbers are plain, and Studio does not know the address: the name of a server inside a company does not go out by itself.

## Reports for any days

Press **Reports for any days** on the page. `/o/<organisation>/studio/all-runtimes/use` answers "what did the agents of all Runtimes cost in the last quarter, by
cost centre and then by agent, and how fast were they?". It is the report that [each Runtime has for one area](usage.md#any-days), over all of them.
The tab beside it, [who builds](who-builds.md), is about the people who make the agents.

- **The time**: today, yesterday, this and last week, the last 7, 30 and 90 days, this and last month and quarter, the last 6 and 12 months, or two days. The names
  go by the time zone of the organisation. A run counts on the day on which it began, in the time zone of its area.
- **Compared with** the time before, the year before, or nothing.
- **By** Runtime, area, unit, package, agent, workflow, release, model, person, cost centre, day, week or month, **then by** a second one. A run with two agents, or
  with two models, stands in the lines of both and once in the sum. So two of agent, workflow, release and model never go together: which agent used which model
  says the Console of the Runtime.
- **Columns**: runs, conversations, people, tokens, cost, times, errors, runs that asked a person, scores and saved time. The browser remembers them, and they are
  in the files too.
- **A file** for a spreadsheet, with commas or for Excel. The [record](../cloud/audit-log.md) says who took it, and for which days.

The address keeps everything but the columns, so a link shows the same report to somebody else, of what they may see.

Middle, average and 95 of 100 come from sums of rough times, as in a Runtime: at most one of 100 beside the exact ones. The mean of two means never stands here.

### What a Runtime tells for it

By itself, only [what the page above has](#what-a-runtime-tells-and-what-it-keeps-back): runs, failed runs, cost and scores of each package, without runs for tests and
with the cost alone of a run that another run started. The report says "Not told" for all else, and names the areas below **What some areas do not tell**. An administrator of an area
decides what more leaves the network, in the Console under **Studio**, **What Studio gets to know of the use**, with a reason, or in the settings file as [`tellsUse`](area-settings.md#which-settings):

| `tellsUse` | Studio gets for each day |
| --- | --- |
| `no`, as without it | Nothing more |
| `numbers` | Conversations, tokens, times, runs that asked a person and saved time: by agent, workflow, release, model and cost centre |
| `people` | Also for whom it was: the name and the email address of each person, and the names of programs |

- **More than before needs a second administrator**, less holds at once. What the settings file says is the most that the page of the Console can allow. Every change stands
  in the [record of the area](record.md).
- **With `numbers`, Studio never gets a name**, nor anything else that tells two people apart. So the column People says "Not told": nobody can count a person once over several days without knowing who
  it is.
- **With `people`**, only an Owner or an Admin sees the lines of single people, in the page, the file and the route. In some countries a works council has to agree before a company looks at what single people do. Ask it before you choose this: [what the program shows of single people](single-people.md) is a page for that talk.
- **One day of an area has room for 20,000 lines**, and a person who works with one agent takes five of them. Where about 4,000 people or more work with the agents of one
  area on a day, that day comes without their names: its numbers are whole, and no person stands beside them.
- **No text leaves the Runtime**: no question, no answer, no title of a case. The messages have fields for ids, names, days, times and numbers, and Studio refuses all else.
- What `studio.keepsBack` names stays back here too.
- Less than before also counts for the days before: the Runtime sends those days again without it, and Studio keeps only the newest.

The Runtime sends whole days, about every five minutes and only those that changed. A day replaces what Studio had of it, so twice counts once. After you allow more, it sends the days
before as well, a few with each message, up to 400 days back.

### When something is missing

**Numbers are missing here** names each Runtime that was not heard for a part of these days, when it was heard last, and from which day on its numbers are not in the
report. They come as soon as it is back. Of a Runtime whose key was taken back they never come, and the report says that too. A number that nobody tells is "Not told", never 0, and stays empty
in a file.

### For finance programs

The same report with an [API token](../cloud/api-tokens.md) of somebody who sees it:

```sh
curl -H "Authorization: Bearer ngp_…" \
  "https://app.example.com/api/v1/orgs/<organisation>/studio/all-runtimes/use/file?time=last_quarter&by=cost_centre&then=agent"
```

`time`, or `from` and `to`; `beside` (`before`, `year_ago` or `nothing`), `by`, `then`; `as` (`csv` or `xlsx`). Without `separator`, the file is for a program and never changes its form: `from`, `to`, the columns of `by`
and `then`, and then those of [a Runtime's own file](usage.md#a-report-for-any-days), from `runs` to `saved_minutes`. A name that an area does not tell is `(not told)`, and a number that it does not tell is empty.
A new column comes at the end. `/use` instead of `/use/file` answers JSON, with at most 1,000 lines and 5,000 within them.

## The email on Mondays

Press **Email on Mondays**. Each Monday from 06:00 UTC you get the sums of the seven days until Sunday beside those of the week before, how many Runtimes are not
reached, how many agents nobody answers for and how many packages are behind. It is a setting of yours for this organisation, the same one as in your account under
**Notifications**. Nobody gets the email without it.

## Who sees what

Every member of the organisation can open the page. It has the Runtimes that they may see, without those of a [unit](units.md) that is shut to them, and without
the packages of a [project](project-members.md) that is shut to them. Each sum, the file and the email are of those alone. The page says so to everybody who is
not an Owner or Admin, also where nothing is left out, so nobody learns from it that there is such a project. What waits in an area and its budget are numbers of
the whole area.

## What a Runtime tells, and what it keeps back

About every five minutes, and only when something changed, a Runtime tells: for each day, area and package how many runs began and how they ended, what the
models cost, and how many runs a judge scored with the sum of the scores; for each area, how many runs wait for people and since when, and what is left of its
budget; and for each agent when it worked last. With `studio.tellsConsole: true` also the address of its Console, and [what programs can use](ready-code.md#in-studio) in each area. These are ids of areas, packages and agents, days, times and numbers. The messages have no field for a text, and
Studio refuses a text in the place of an id.
A case that [goes on as a new run](stops.md#cases-that-wait) after a repair began once and ends once.

The administrator of a Runtime decides in its settings what stays there:

```yaml
studio:
  address: https://app.example.com
  keepsBack: [cost, quality]
```

| Word | What Studio does not get |
| --- | --- |
| `runs` | How many runs began, and how they ended, but for the failed ones |
| `failed` | How many runs failed |
| `cost` | What the models cost, and the prices of those that judge [rules in words](checks-by-a-model.md) |
| `waiting` | The runs that wait for people, and since when |
| `quality` | What judges said, and [how often a model was right](checks-by-a-model.md#how-often-the-model-is-right) about each rule in words. The Runtime tells a digest of the rule and numbers, and no word of it |
| `budget` | The budget of each area, and what is left of it |
| `agents` | The numbers of each agent, when it worked last and [whether it answers](connect-studio.md#whether-an-agent-answers) |
| `proofs` | How many events of each kind the record of an area holds, in all and on each day, and how its settings stand, for the [ready sets of rules for laws and standards](rules-for-laws.md#what-proves-a-rule). Without a set in use, no Runtime tells them. Studio deletes what it had of them, so a [report for a time](rules-for-laws.md#the-report-for-a-time) says "not proven" |

It holds from the next start of the program. Studio then forgets the same numbers of the days before, too. Take a word out again, and the Runtime tells the days
that it still has.

**One exception.** When a [unit](units.md) has a budget for a month that counts this Runtime, the cost goes to Studio in spite of `cost`: no setting of one Runtime
takes its cost out of a budget that others decided. Studio uses it for that sum alone. The page, the file, the email and the page of the Runtime say "Kept
back", and the log of the Runtime has the line `studio_cost_counts`. The sum of the unit is shown to those who see the unit.

A Runtime counts from its first start with a `studio.address` in its settings, also before somebody connects it. What ran before that start is in no number here; the Console of the Runtime has it.

A Runtime that cannot reach Studio works on, and tells what happened when the line is back. Told twice counts once.

## Limits

An organisation connects at most 200 Runtimes. With 200 Runtimes, 1,000 areas and 90 days of numbers the page takes less than half a second on the server
(`many-runtimes.integration.ts`). It names 100 agents and 100 packages at most, and says how many more there are. Numbers are kept for 400 days.
