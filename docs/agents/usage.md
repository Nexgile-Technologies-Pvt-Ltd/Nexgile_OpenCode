# Reports of what agents cost, by the month

For finance, who charges the cost of agents to departments, and for whoever wants to know what a month cost and for whom. A report has the use of a month by package, agent, workflow, release, model, person or program, cost centre or day, beside the month before. It is a page of the Console, a file with commas (CSV), and one route for a finance program.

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
```

Everything below `usage` can be left out. Without the part nothing here holds: nothing is counted, and its routes answer 404. The page **Cost** is then as before, with at most 92 days from the record of the runs.

## What is counted

Each call of a model and each use of a tool is added to the day on which it was, in the time zone of the area: tokens in (with those of the cache), those of them that came from the cache, tokens out, calls, calls without a price, tools, and the cost in US dollars to the last digit. The database does this itself, in the same transaction that writes the call into the [record](record.md). So a call is in the sums once, also when a program is killed in the middle, and also when several programs work at once.

- **A run counts once in a month**, with its first call of a model. A run over the end of a month is in both, each with what it used there. A run that asked no model costs nothing and is not in the count of runs.
- **For whom:** the person in whose name the run works, who started it by hand, or who writes in the [conversation](conversations.md); else the access key of the program that started it. What a time, an event or a test began belongs to nobody. A helper and a run that a step starts belong to whoever the run at the top is for.
- **A month that is over does not change any more.** The cost of a call is written down with the price of its day. A new price, another cost centre and another group count from then on.
- **Test runs count too**, because they cost money. They stand under "Times, events and tests".
- **A call without a price** adds nothing to the cost, and the report says how many there are. Put the price into the [settings](models.md).

The sums stay when the runs are deleted. When the part is switched on, the program counts what the record still has, from the newest to the oldest, beside its work: about a thousand events in half a second. Until it is through, the page says so and there is no file, because the file would look like all of it (409, `still_counting`).

There is one currency, the US dollar, because the [prices of the models](models.md) are in it.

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

**When nobody is to see what one person has used**, for example because the works council asks for it, write `byPerson: false`. Then all people are one line, from the first day on that there are sums, and this cannot be taken back for the past: who it was is not kept. Programs keep their names. An administrator can switch this off in the Console alone; to name people again takes a second one, and it cannot be done in the Console when the file says `false`.

**Somebody who has left** becomes a number, such as "Gone: person 41", in all months: at once when an administrator says that the person [has left](runtime.md#when-somebody-leaves), and within an hour when their account was closed. Nobody can say later who it was. The sums stay as they are.

A report has no text of a case, no name of a customer and no run. Each line of the page says what a run cost on average, and what the same line cost in the month before.

## From a number to its runs

In an area with the [new part](runtime.md#new-parts-of-an-area) `runs`, each number of runs on the page opens the [list of these runs](console.md#finding-runs-by-everything), with the filter for the line and its month: the agent, the workflow, the model, the person or the program, or the cost centre. The page of the days does the same. Whoever opens it sees the runs that they may see.

- The list has the runs that **began** in this time. A run that began on the last day of October and asked a model again in November costs something in both months, and stands in the list of October.
- A run whose [record is deleted](record.md) after its time still stands in the list, without what it did.
- Three lines open nothing, because no filter can ask for them: people who are not named, what times, events and tests used for nobody, and steps without an agent. Their runs are in the list of **All together**.

## When one package calls another one

What a run uses in a flow or an agent of [another package](other-packages.md) stands in the line of the package that was called, and once in the total. The report by package shows it at both all the same:

| Package | US dollars | Beside it |
| --- | --- | --- |
| New offers | 4.10 | Beside this, in Credit check (1.20) |
| Credit check | 3.00 | Of this, for New offers (1.20) |

Together they cost 7.10. When the credit check calls a third package, that stands at both packages above it. A run for another package counts as a run of its own.

## The file

**Save as CSV** on the page gives the report as it stands there, in the language of the page. Between the cells and in the numbers stand the signs of the region of your computer, so [your spreadsheet](console.md#a-file-in-your-spreadsheet) opens it with numbers in it: `4,5` and semicolons in Germany or France, `4.5` and commas in the United States. There is no line with the total. A name that a spreadsheet would take for a formula begins with `'`.

## For finance programs

`GET /api/v1/areas/<area>/usage` with an access key of the role `costs`, which begins with `nxc_`. An administrator makes it under **People and keys**. It can read this one route and do nothing else, so it can stand in the settings of another program.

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

The month that runs is not over: `isOver` in the JSON says so. Fetch a month from its first day after on, and once more on the third: a call that began at midnight can be written down a moment later.

## For whoever runs the Runtime

- **Size.** One row for each day, agent, model, person and release that there was, eight at the most when many run at once. A month with 1.2 million runs is read in under a second.
- **Time.** Each call that is written down takes about one millisecond more.
- **Where it is.** [The tables](database.md) `usage_areas`, `usage_lines`, `usage_days`, `usage_runs` and `usage_gone`. They are in each [backup](restore.md).
- **Switched off again**, the counting goes on so that no month has a hole, and nobody sees it. Months still go when they are too old, and so do the names of people who left.
- **In the log:** `usage_counts_the_old_record` when it begins with the old record, `usage_cleaned` when days or names went, `usage_not_looked_at` when the database did not answer. It tries again after 30 seconds.
