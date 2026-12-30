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

An area for tests has a line only when something ran in it in these days, because that can cost money too. Its runs and its cost are in the sums, its agents are not in "Agents at work". An area that the settings of a Runtime do not have any more keeps its line while its days
count. A Runtime that was not heard for five minutes keeps its last numbers and says when it was heard last.

**A number that is missing says why.** "Not known": the Runtime was not heard yet, or its version does not tell this number. "Kept back": the settings of the
Runtime say so. Neither is ever shown as 0, and the sums say how many lines are not in them.

Two lists stand below:

- **Agents that nobody answers for**: where each of them works, and who signed the last release of its project. That is the person to ask.
  An agent of a package that was not released in Studio has no project here, so nobody can be named for it: ask whoever looks after its Runtime.
- **Behind the newest release**: each package of which a place runs an older release than the newest one for real work, and each Runtime that does not have the
  newest [content rules](content-rules.md). Areas for tests are left out, because they try what comes.

**Save as CSV** gives a file with one row for each Runtime and area, with the same numbers and the same words where a number is missing, written as
[your spreadsheet](../specs/work-item-views.md#a-table-in-your-spreadsheet) takes it. The [record](../cloud/audit-log.md) says who took it.

## From a number to its runs

Studio has no run. When the settings of a Runtime say `studio.tellsConsole: true`, its numbers here are links: they open the same area in the Console of that
Runtime, in a new tab, with the runs of these days, the failed ones, those that wait, the agents or the cost. Behind 0 is nothing, so it is no link. Whoever opens it signs in there and sees what
their role there may see. In an area without the [new part](new-parts.md) `runs` the list has all runs of that state, not only those of these days.

Without the setting the numbers are plain, and Studio does not know the address: the name of a server inside a company does not go out by itself.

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
budget; and for each agent when it worked last. With `studio.tellsConsole: true` also the address of its Console. These are ids of areas, packages and agents, days, times and numbers. The messages have no field for a text, and
Studio refuses a text in the place of an id.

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
| `cost` | What the models cost |
| `waiting` | The runs that wait for people, and since when |
| `quality` | What judges said |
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
