# Watch a number of the company map

Say once which value of a number is not good, and you hear of it when it comes: in the app, by email, in a channel, or by a task that begins to work on it.

Everybody can watch a number who may [ask the company map](company-map-ask.md) for it. The switch is the one of the map, `cloud.company_map`.

## Begin in one minute

1. Open the number in [the map](company-map-entries.md), and press **Watch this number**.
2. Say when it is not good, such as **falls under** 95.
3. Press **Try it now**. It asks the sources once and shows the value of now, and whether you would be told. Nobody is told by a try.
4. Say who hears it. At first that is only you.
5. Press **Watch**.

All your watches are on the page **Watched numbers** of the map, with the last value of each and what it did at each look. They stand by the name of their number.

## When it says something

| Choose | It tells when |
| --- | --- |
| **falls under** | the value is under the limit. Exactly the limit is not under it |
| **rises over** | the value is over the limit. Exactly the limit is not over it |
| **changes by more than** | the value is more than so many percent away from the one at the look before, up or down. The first look has nothing before it, so it says nothing |
| **has no value** | the sources answer, and there is nothing to count or something is divided by zero |

A value that is not there is never a fall: only **has no value** tells of it.

Where more than 2 % of its rows have no partner in another source, the email says so right behind the value: a number can fall because a system does not know its customers yet. Above 20 %
there is no value, and the message says why ([What stands with each answer](questions-over-several-sources.md#what-stands-with-each-answer)).

Where nobody filled the table last night, a number of yesterday falls to 0 too. The message says then up to which day its table goes ([Up to when a table goes](../agents/questions.md#up-to-when-a-table-goes)), so look there first.

**A source that is away is never a fall either.** It is asked again after 5, 10, 20, 40 and then every 60 minutes, for at most 12 hours and never into the next look. Then this look is left out, and you hear once that there was no answer. The next look comes at its usual time. A number that is looked at each hour says so only after a day without an answer. While a watch is paused nobody asks, so after a break this day begins anew, and so does the week of a table that nobody fills any more.

## The other choices

| Choice | What it does |
| --- | --- |
| **Over** | the days that the value is over: yesterday, the last 7 or 30 days, or everything that there is. The days end with yesterday, so that whole days are compared. A number that is looked at each hour has today in it. A number of the map without a day has one value, over everything |
| **Look** | each hour, on days of the week, or on one day of each month, at a time of your time zone |
| **Only after two times in a row** | one bad value alone says nothing. It is not there for a change, which is held against another value each time |
| **Only when there are at least … rows** | the percentage of 2 orders on a Sunday says nothing. With fewer rows nothing is told, and the value is not compared with the next one. Where a table ends and there is no row at all for a week, you hear once up to when it goes |
| **Then be silent for** | so many days nothing more is said, also when the value goes up and down over the limit in between. When it is still not good after that, you hear it once more, and the message says "still" |

Another limit, other days or a break begin anew: what was told before is forgotten. The looks of before stay in the list and are marked as looks with the limit of then.

## Who hears what

- **You** hear the name, the value, the limit, the value before, the days and the sources.
- **Other people** hear the same when they may ask for the number themselves. Who may not hears only that a number that you watch is not as it should be, and your name. Neither the name of the number nor its value is in the message. Beside each person whom you choose stands which of the two it is.
- **A channel** hears the name of the number and that it is under its limit, and never the value or the limit: nobody knows who reads there.
- **A task** begins to work, with the value in its words (see below).

What people may ask for is looked at when the message is written, and not when you chose them. Somebody who left the organisation hears nothing.

**That a number is not watched any more, or that its sources give no answer,** comes by email ten minutes later, and then as one email for all of them: one source that is away often stops many numbers. In the app they stand there at once, one line for each. That a number is not good is never held back.

**Where each person sees their own rows** of a source ([data-rows.md](data-rows.md)), a number has another value for each person. Such a number can be watched for yourself alone.

## A task that starts by it

A [task](start-a-task.md) can begin when a watched number is not good: choose it in the form of the watch, or open the task and add the start **A watched number is not as it should be**. Only your own watches can be chosen there.

The run gets these words: `title`, `entry`, `rule`, `value`, `unit`, `limit`, `before`, `from`, `to`, `sources`, `lookedAt`, `link`.

One fall starts the task once, also when a server is stopped in the middle. The [limits of the task](task-limits.md) hold as always: a task without money left waits with its start, and you hear of the fall all the same. Who sees the workspace of the task reads the value in its run.

When you take the watch out, the starts go with it that waited for it.

## Goals that the number measures

A [workstream](workstream-goals.md) can have a goal that a number of the map measures, such as "Returns paid on time over 95 % until the end of March". The page of the number shows each of them under your
watches: the value of the last round beside the target, since when, and in whose name it is asked. You see the goals of workspaces that you may open. A goal is set, changed and ended on its own page: press **Open the goal**.

The bar shows how much of the way is done, from the first value to the target.

## With whose rights it asks

With yours, at each look, and with the limits and the record of every other question of yours. Nobody else sees your watches, also no Owner.

It stops by itself, and tells you why, when

| Why | What to do |
| --- | --- |
| you may not ask for the number any more | Ask for the right, and let it go on |
| the number does not count in the map any more | Choose another one |
| **the number means something else now**: somebody approved another formula, condition, unit or object, or another place, key or column that it uses in its tables, or somebody said [by which clock a source writes its times](data-connections.md#times-without-a-zone). Another name, another right, or a column that it does not use is none | Look at the limit, and say that it still holds, or set another one |
| a source began to show each person their own rows, and others would hear the value | Watch it for yourself alone |

Another name, a better description or another person who is responsible does not stop it.

## For who runs it

Two jobs do the work. `company_map.number_due` writes down each minute which looks are due, each of them once. `company_map.number_look` asks the number, and writes what came of it together with the messages and the starts of tasks in one transaction. So a fall is told once, however many copies of platform-api run and wherever one of them is stopped. A look that was missed for more than 12 hours, because no server ran, is left out, and the last one that is not that old is made.

The tables are `company_map_number_watches`, `company_map_number_hears` and `company_map_number_looks` ([database.md](database.md)). A look keeps the value, the number of rows, the names of the sources and the days, for 180 days. No row of a source is kept.

In the audit log stand `company_map.watch_added`, `watch_changed`, `watch_removed`, `watch_told` and `watch_stopped`, with who and which number, and without a value or a limit. The questions themselves stand there as `data.asked`.

The limits are in [limits.md](limits.md#numbers-that-somebody-watches): 50 watches for each person. The routes are `companyMapWatched.*` in [the REST API](rest-api.md), for people with a session only: a [program](company-map-as-code.md) asks for a number whenever it wants.

With the switch off nothing is looked at, and the watches stay as they are.
