# Agents, their limits and their cost

What an operator asks first: which agents are there, who answers for each, does something hold it, what does it cost, and how near is its limit. The pages of the [Console](console.md) and the routes here answer from the same tables that the [gateway](gateway.md), the [stops](stops.md) and the [record](record.md) use, so there is no second count that could differ.

Builders, operators, auditors and administrators may read all of this. Nobody changes anything here: agents come with a [release](releases.md), and [stops.md](stops.md) says how to stop one.

| Request | Answers |
| --- | --- |
| `GET /api/v1/areas/<area>/agents` | The agents of the active releases, and those of older releases with runs that are still open. `search` looks for words in the name, the package and the person who answers for it, `only` takes `problems`, `stopped` or `limits` (at least 80 % of one is used), `from` and `limit` (100, at most 200) give a page |
| `GET /api/v1/areas/<area>/agents/<package>/<agent>` | One agent: its tools with what each may change, the approvals and limits, how much of each limit is used now, and its last 20 actions of 30 days |
| `GET /api/v1/areas/<area>/costs?from=2027-03-01&to=2027-03-31` | What the calls of models cost: in all, and by day, agent, workflow and model. Of today without days, and of 92 days at most |
| `GET /api/v1/areas/<area>/costs/beside-runs?from=2027-03-01&to=2027-03-31` | What models cost [beside the runs](usage.md#beside-the-runs), such as judges and checks of texts, by what they were asked for. Of today without days |

## What each word means

| Field | Means |
| --- | --- |
| `state` | `stopped`: a stop of the agent, its release, its model, the area or each of its workflows holds it. `partly_stopped`: a tool, a connection or one of several workflows is stopped, or its reserve model answers. `stops` names them |
| `today` | The runs in which it asked a model today, and the cost of these calls |
| `openRuns` | Open runs of the workflows in which it works. It may not have its turn in each of them |
| `used` of a limit | What is reserved and spent in the window of now. For a limit of each workflow or each person: of the one who has used the most. Null for a limit of each case |
| `isRefused` of a tool | No policy of the package allows it, whatever the input is. Whether one call is allowed, the policies decide when it comes |

`problems` has the worst one first:

| Code | What to do |
| --- | --- |
| `unknown_results` | Nobody can say whether an action of it happened. Look into the business system and write it down in the [inbox](console.md#a-result-that-nobody-knows) |
| `paused`, `sponsor_gone`, `no_sponsor` | [Name somebody who answers for it](identities.md) |
| `no_access` | It uses a connection that nobody has given it: [identities.md](identities.md) |
| `base_closed` | People who may write to it may not search in a [knowledge base](knowledge-bases.md#who-may-do-what) in which it searches with their rights (`access: person`), so it finds nothing there for them. `closedBases` says which base and which roles, and the page leads an administrator to the form that lets them in |
| `no_model` | The settings have no [model](models.md) for its role |
| `limit_full`, `limit_near` | All of a limit is used, or 80 % of it. A limit is part of the package: a new release changes it |
| `no_price` | It used a model today without a price, so its cost is not whole. Write the [price](models.md) into the settings |

## The cost

A call of a model stands in the record with its tokens and with the price of that moment, in US dollars. The sum adds these. So a price that changes at noon changes no call from before, and the numbers are those of the record, to the last digit. Calls of [tests](test-sets.md) in a Runtime count too.

- **A day** begins at midnight in the time zone of the area, wherever the reader is. The two days of the year with 23 and 25 hours are one day each.
- **A call without a price** is not free. It is counted in `callsWithoutPrice`, and the Console says so beside the sum.
- After the records of old runs were [deleted](record.md), their cost is gone too. The [reports by the month](usage.md) keep the sums for years.

A package limits what one step and one case may cost, and a limit of an action counts what the action does. What an area, a package, an agent, a person or an access key may use in an hour, a day, a week or a month is said by a [budget](budgets.md).

Measured on one machine with two million events of which 200,000 are calls of models: a month in 1 second, 90 days in 1.6 seconds. With 2,000 agents a page of the list comes within a second (`agents.integration.ts` checks it).
