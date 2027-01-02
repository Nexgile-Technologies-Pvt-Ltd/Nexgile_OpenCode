# Budgets for an hour, a day, a week and a month

For whoever pays for the models. A budget says how much an area, a package, an agent, a person or an access key may use in an hour, a day, a week or a month, and what happens at its end: whatever is new waits, is refused with a sentence, goes one at a time, or somebody is told.

The Console calls them **limits**, and has a page of this name. In the settings file, in the API and in what somebody reads who is held back, the word is budget.

It limits what **begins**: a run, and with a budget [that is asked before each call](#before-each-call-of-a-model) also the next question to a model. A call that is on its way is never cut off, and nothing stops an agent in the middle of a booking. What one step and one case may cost at most is written in the package ([the budget of an agent](agent-step.md#limits), [one budget for several agents](teams.md#one-budget)).

This part is off until an administrator [turns it on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or the settings file names it for an area:

```yaml
areas:
  finance:
    features: [budgets, settings]   # "settings": administrators change budgets in the Console
    budgets:
      finance-day: { for: area, per: day, money: "20.00", atEnd: wait }
      help-desk: { for: agent, package: help-desk, agent: clerk, per: day, money: "5.00", atEnd: wait }
      each-person: { for: person, per: day, runs: 50, atEnd: refuse }
      shop: { for: access_key, per: any_60_minutes, tokens: 200000, atEnd: slow }
      interns: { for: package, package: trials, per: month, money: "0", atEnd: refuse, says: "Closed until March. Ask your lead for a room of your own." }
```

Without it nothing here holds: nothing waits, nothing is counted, and its page and routes are not there. Only [a budget of a unit](#what-a-budget-says) holds in every area.

## What a budget says

| Field | Means |
| --- | --- |
| `for` | `area`: everything in it. `package` with `package`: its runs. `agent` with `package` and `agent`: the runs that can ask this agent, and what it uses in them. `other_packages`: all packages without a budget of their own for the same time share this one. `person`, `access_key`: **each** of them has as much. With `person: <id>` or `key: <id>`, [one of them alone](#for-one-person-or-one-key-alone) |
| `per` | `hour`, `day`, `week` (from Monday) or `month`, of the calendar and in the time zone of the area. A day with 23 or 25 hours is one day. Or a [window that rolls](#hours-and-windows-that-roll): `any_60_minutes`, `any_24_hours`, `any_7_days` |
| `money`, `tokens` or `runs` | One of them. Money in US dollars, as text: `"20.00"`. Tokens: those that go to a model and those that come back. Runs: those that begin, without the ones that a step of a run starts. Zero [closes](#a-budget-of-zero-closes) |
| `atEnd` | `wait`: what is new waits and goes on by itself. `refuse`: it is refused with a sentence. `slow`: it goes one at a time. `warn`: nothing is held back |
| `asks` | `starts`: only a run that wants to begin asks the budget. `calls`: [each question to a model](#before-each-call-of-a-model) too. Left out: `starts` for a day, a week or a month, and `calls` for an hour, for a window that rolls and for `slow` |
| `says` | A sentence of at most 200 characters for whoever is held back, beside the reason |
| `tell` | Who gets an email when the budget is used up, whatever else happens then: `{ roles: [operator] }`, `{ people: [olivia@example.com] }`, or both. They hear once more when there is room again. It needs the part [`alerts`](alerts.md), which has other ways too |

A run counts for every budget that is about it, and begins when all of them have room. The name of a budget (`finance-day`) has small letters, digits and `-`. An area can have as many as it needs.

Whose budget a run uses:

- **A person**: the one in whose name the run works, or who started it by hand, or who writes in a [conversation](conversations.md). A run of a schedule or an event belongs to nobody.
- **An access key**: the program that started the run with it.
- **A helper, a run that a step starts, an answer that is tried again**: they count for the budgets of the run at the top, and for the agent that does the work.
- **An agent of another kit** at the [open door](open-door.md): its case counts as a run. The Runtime does not see its model, so there is no money and no tokens.

A package that is installed under another name has another budget. When it matters, write one for the area or for `other_packages`, which hold for every name.

### For one person or one key alone

`{ for: person, person: <id>, … }` and `{ for: access_key, key: <id>, … }` are for this one alone, under the number that the person or the key has in the area. Whoever has a budget of their own is not held by the one for each person or each key **in the same time and of the same kind** (money, tokens or runs), whichever of the two is larger. One of another length still holds beside it: with 50 runs a day for each person and 5 an hour for Mia alone, both hold for Mia. When somebody leaves the area or a key ends, their budget stays in the list until somebody takes it away.

### Hours, and windows that roll

An **hour** of the calendar begins at the full hour. A loop in a program that would use up the money of a month in one night uses up the money of an hour, and stops.

A window that **rolls** has no beginning at which everything is there again. "In any 24 hours" looks back from this moment: what was used leaves the window bit by bit, each use exactly 24 hours later, to the second. So nobody gets two limits within a few minutes, as around midnight. The hours of the clock count, also on the two days on which the clocks change.

The Runtime counts them to the second from the moment at which the first such budget is there, and takes the last seven days from the record.

### A budget of zero closes

With `money: "0"`, `tokens: 0` or `runs: 0` nothing begins, also no run that needs no model, and no time opens it again. Somebody can still [give more for once](#who-sees-it-and-who-gives-more). It needs `atEnd: refuse`, and in `says` the reason, which everybody reads who is refused.

**A budget of a unit** comes from Studio, where a [unit of the organisation](units.md#in-a-runtime) or the whole organisation may cost so much in a month. A Runtime whose settings take `rules` holds it beside its own, by the
same rules, and with what other Runtimes of the unit have used. New runs wait at its end. It has the name `studio:<unit>` and the word `unit` for `for`, and nobody changes it or gives more here: that is done in Studio (403 `of_unit`).

**A limit of a unit** for an hour, a day, a week, a month or a time that rolls comes from Studio too, in money, tokens or runs. Studio [divides it between the Runtimes](units.md#limits-over-several-runtimes), and this one holds its share before each
call of a model, for all its areas together. `share` of the budget says how large it is, what is used of it, and whether Studio can give more in a moment (`grows`).

## When a run may begin

Before a run begins, the Runtime **sets aside** the most that it may use: the `budget` and the `max_model_calls` of its agents say how much that is, with what tries, loops and helpers can add. What a run did not need is free again when it is over. While it waits for a person nothing is set aside.

A run begins when what is used, what is set aside and what it may use itself fit into the limit. So 1,000 starts at the same moment, also in several programs, never get more than there is.

- A run that may use more than the whole limit begins when nothing else is at work and something is left. Such a run can pass the limit, and it is the only one that does.
- Whoever comes while others wait for the same budget waits behind them. They begin in the order in which they came.
- A run that uses nothing of a budget never waits for it. Without a model it costs nothing.
- Runs that were at work when somebody switched this part on have nothing set aside. What they use counts.
- A call for which nobody knows a [price](models.md) counts with the price of the dearest model of the area. The page says how much of a budget that is.

## Before each call of a model

A run can be long: with a budget that asks only at the start, a loop inside one run goes on to the limits of its package. A budget with `asks: calls` is asked again before each call of a model, and before a model makes a picture.

A call goes when less is used than the limit, counting the calls that are on their way with the most that each can use. So at the end at most what was on its way goes beyond the limit, also with 200 calls at the same moment in several programs. When there is no room:

| `atEnd` | What happens |
| --- | --- |
| `wait` | The step waits before the call and goes on by itself when there is room, also after a stop of the program. Nothing is set aside for its run meanwhile. In a test it waits for a minute at most, and in a chat, where somebody looks at the page, for 20 seconds: then the step fails with `budget_over` |
| `slow` | Beyond the limit one call goes at a time, in the order in which they came. Nothing is refused, and a loop goes on slowly |
| `refuse` | A step that has not asked a model yet fails with `budget_over`, and its `on_failure` can answer it. A step that has begun is **not** cut: it comes to its end |

A run counts for `runs` when it begins, so a budget of runs has nothing to ask before a call. A model that judges the [quality](quality.md) of runs that are over, checks texts, or names what cases have in common is not asked by a run, and no budget counts it. The page **Cost** says [what that costs](usage.md#beside-the-runs).

When the database cannot be asked, no call goes unseen: the step tries again until it answers.

## What whoever starts a run gets

| `atEnd` | Answer | |
| --- | --- | --- |
| `wait` | 201, or 202 for an event, with the run and `waitsFor` | The run is there and stays in line: `GET …/runs/<run>` has the same in `budget`. It begins when a new day, week or month begins, when something is free again, or when an administrator gives more. Its [deadline](starts.md#limits-and-the-line) goes on |
| `slow` | 201 or 202 with `waitsFor`, when another run is at work | It begins when that one is over |
| `refuse` | 429 with the reason `budget_over`, `budget` and `Retry-After` | Nothing was started. Send the same again later |

```json
{ "error": { "code": "too_many", "reason": "budget_over",
  "message": "The budget of the package \"help-desk\" for today is used up. New runs can begin on 2027-01-05 at 00:00 (Europe/Berlin), or when an administrator gives more.",
  "budget": { "for": "package", "package": "help-desk", "per": "day", "until": "2027-01-04T23:00:00.000Z", "isHeld": false } } }
```

`isHeld` says that the budget is not used up, and only set aside for runs that are at work. Then something can be free in a minute. `isClosed` says that it is zero, `isSlow` that what comes goes one at a time, and `says` is the sentence of whoever made it.

### What a program reads

**A program reads its own limit from the headers.** When an access key has a budget of its own in tokens or runs, each answer to a start with this key has them, the successful ones too:

```http
HTTP/1.1 429 Too Many Requests
RateLimit-Limit: 600
RateLimit-Remaining: 0
RateLimit-Reset: 840
Retry-After: 840
```

`RateLimit-Reset` and `Retry-After` are seconds: until there is room again, or until the time that runs is over. The error has the same in `budget`: `own` with `what`, `limit` and `left`, and `seconds`. Seconds are right for a program with a wrong clock too. For a budget of others, for one in money, and for a day, a week or a month of somebody else, `Retry-After` is the moment, and there is no number. Our [libraries](program-libraries.md) wait as long as `Retry-After` says, and send the same again.

### Events, conversations and tries

An event that another system sends again starts its run then. A [ready connection](starts.md#something-that-happens-in-a-ready-connection) is asked again until its run has begun, and a schedule makes its start the next time. In a conversation the message stays with a sentence that it waits, or is not taken. A [try](try-a-draft.md) of a draft never waits: it is refused with the sentence. **Nobody who starts something reads an amount of others**, nor who has used how much: only of a budget that is their own, or that of their key, and there no money.

## When one package calls another one

A run can [call a flow or ask an agent of another package](other-packages.md). For the budgets, this call counts at both packages:

- **It asks the budget of the package that it calls**, and that of the agents there, as a start would. The caller's own budget was asked when its case began.
- **When there is no room,** a budget with `wait` lets the step wait, over a stop of the program too, and it goes on by itself. An agent of the caller does not wait: it hears that the other one has no room and goes on without it. So does a call in a [try](try-a-draft.md) or in a [conversation](conversations.md), where somebody sits there. With `refuse`, the step fails with `budget_over`, and its `on_failure` can answer it.
- **What it uses** counts for the budget of the package that is called and for that of the caller. For the area, a unit with both packages, the person and the access key it counts once.
- **Runs** count for the package that is called, and not once more for the area.

## Who sees it, and who gives more

`GET /api/v1/areas/<area>/budgets` answers builders, operators, auditors and administrators: each budget with whose it is alone (`whose`), its limit, whom it tells (`tell`), what is used, what is set aside, how many runs wait and since when. Of a budget for each person or each key, how many have used something, those for whom a run waits, the 20 who have used the most, and what each of them has now (`each.limit`). Builders and operators get of a budget for each person only those whom it holds back or who got more, and `each.unnamed` counts the others. In an area that [does not say what one person has used](single-people.md) this holds for everybody.

- **For good**: change the budget. It is a [setting of the area](area-settings.md) with the name `budgets.<name>`: administrators make, change and take away budgets with a reason, every change stands in a list, and there is a way back.
- **Only for now**: `POST …/budgets/<name>/more` gives more for the hour, the day, the week or the month that runs, or until a time (`ends`), with a reason. What rolls has no end, so there it always needs one, at most 31 days away. Administrators, signed in as a person. Runs and steps that wait go on at once. With `subject`, one person or one key alone gets it. The request says which limit and which end it has seen, so two administrators do not both give more without knowing of each other (409).

When the file has `locked: [budgets]`, nobody changes one in the Console or gives more. With `twoPeople: [budgets]`, another administrator agrees to each change, and nobody gives more alone.

At 80 % the page **Problems** of the Console says that a budget is nearly used up (`budget.near`), at 100 % that it is (`budget.used_up`). An [alert](alerts.md) sends both by email, to a chat or to a program: at the percent that it names, and once more when the budget is used up. The first run that a budget holds back stands in the [record](record.md) of the area (`budget.stopped`), and so does everything that somebody gives (`budget.given`).

A budget for an agent or a package stops nobody as long as the active release has no agent of this name, or the package is retired ([when an agent is gone](releases.md#when-an-agent-is-gone)). The page Problems says so (`budget.agent_gone`). Change the budget to the name that the agent has now.

## The page

The page **Limits** of the Console has them all, at `areas/<area>/limits`. Whoever sees the cost sees them. Administrators change them, when the area has the part [`settings`](area-settings.md) too. The page **Cost** shows the five that are reached or nearest to it, and leads there. So does the address `cost/budgets`, at which they stood before.

- **New limit** opens a box beside the list, at `?new=yes`: for whom, how much of what, in which time, and what happens at the limit. The box says how it has read the number. One switch asks before each question to a model too, one tells somebody by email. With zero it asks only why. **Keep** asks for a reason. The name comes from what was chosen: `help-desk-clerk-day`.
- **Each row** says for whom it is, the limit, the time, how full it is and what happens at the limit. The bar is amber from 80 % on and red at the limit, and the words below it say the same: `600 runs · used up, room again at 10:14`. One of zero is **closed**, with the reason. A row opens to who has used how much, what was given on top, by whom, until when and why, and what of it is a guess because nobody knows the price. `?open=<name>` is the address of an open row.
- **A limit that is reached** stands beside the list, on a phone above it: how many runs wait, how many wait in the middle, and when there is room again. **Give more** adds something for the time that runs now or until a time, with a reason. When somebody else was faster, nothing is given, and the card says what there is now. With more than three, those with the most waiting runs stand there, and the list has all. One that was closed on purpose is not among them.
- **More for once** has what was given and is there now, with the reason and by whom.
- **What a program hears** shows the answer that a program gets, with the numbers of a limit of this area for keys.
- **Change** and **Take it away** stand in the open row. Only one that was made in the Console can be taken away there. What stands in the settings file is taken away in the file.
- **Whoever starts a run** by hand reads on that page why nothing was started. A run that waits says on its own page whose budget it is and when it begins, without an amount. Afterwards the page names both times, when somebody started the run and when it began, and counts how long it took from the second one.

## What it counts

The sums come from the record of the runs, like the page **Cost**, so both say the same for the same days. What was used in the months before, and by whom, is in the [reports](usage.md). They are added up in the transaction that writes the call of a model down, once, also when a program is killed and another one goes on. When the part is switched on, the days since the first of the month before are counted from the record.

[The tables](database.md) keep days and what was given for 62 days, and hours, minutes and seconds for eight. A limit is for money, and no safety: what an agent may do is decided by its [approvals and limits](approvals.md).
