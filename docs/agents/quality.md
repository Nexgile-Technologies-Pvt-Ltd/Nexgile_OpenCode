# Scores for real work

For whoever answers for an agent. Tests say whether an agent works before a release. They do not say how good its work is on a Thursday in March, when the model has a new version, a source has changed, or customers ask something that no test asks.

This part takes a **sample** of the runs that are over, lets [judges](judges.md) look at what the agent did in them, and shows the scores day by day. When the work becomes worse, somebody is warned. All of it happens in your own Runtime with your own models. **Nothing leaves your network.**

This part is off until an administrator [turns it on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or the settings file names it for an area:

```yaml
areas:
  finance:
    features: [quality, settings]   # "settings": administrators change it in the Console
    quality:
      refund-letters:
        package: invoices
        agent: refund-agent
        judges: [{ judge: refund-letter-complete }, { ready: tone, version: 1 }]
        percent: 5
        atLeast: 20
        atMost: 200
        money: "1.00"
        warnUnder: 4.0
```

Without it no run is judged, and its routes are not there.

## What is judged

| Field | Means |
| --- | --- |
| `package`, `agent` | Whose work. An agent has one entry |
| `judges` | One to ten. `judge` names a file in `judges/` of the package: each run is judged with the file of **its own release**. `ready` names a [ready judge](judges.md#ready-judges) with its version, and the package needs no file for it. `same-meaning` compares with an answer that is known to be right, so it cannot judge a real case. Each can have a `severity` ([how bad a finding is](#how-bad-a-finding-is)) |
| `percent` | So many of the runs of a day, chosen by lot |
| `atLeast`, `atMost` | But no fewer than `atLeast` (0 without it), as far as there are so many, and no more than `atMost` (1,000 at most) |
| `money` | What the judges may cost in a day, in US dollars, as text: `"1.00"`. It is money of its own: no run waits for it or pays for it, and it is not in the page **Cost** |
| `warnUnder` | From 1 to 5. Somebody is warned when the average stays under it. Without it, only for a release that made the work worse |

The entry is a [setting of the area](area-settings.md) with the name `quality.<name>`: administrators make, change and take away entries with a reason, and there is a way back. A changed entry holds from the next run that is judged. For a new entry, the runs of yesterday are judged within a minute, so the first score is there before the first night.

### Which judges fit

**What is judged** shows the ready judges that fit the agent first, each with the reason and with what a hundred runs cost: "It answers from documents: “Handbook”." **Take the 4 that fit** takes them with one press, and every one can be left out. Then come those that can help, and folded in below them those that see nothing here, with the reason. [How it knows that](judges.md#which-one-to-take).

An agent changes with its releases. When it gets a new tool or a base of knowledge, more judges fit. Then the entry says so: "“Gave the right values” fits this agent too, and does not judge its work yet." **Take it** opens the form with it. Nobody turns a judge on by itself.

**When.** Ten minutes after midnight in the time zone of the area, a lot chooses among the runs of the day before that ended well and in which the agent worked. The lot looks at the number of a run and at nothing else. So a run at 3 o'clock at night has the same chance as one at noon, whoever or whatever started it. Tests and tries are never in it.

**Which runs besides.** Runs with which a person was not content (see [below](#what-people-think)), and runs that a person had to repair: they let a step go once more after a failure, or took back what an action did. They are always judged, after the sample. They say what went wrong, and not how good the agent is, so **they do not count for the scores**.

**What a judge sees.** What the agent was given, what it wrote, what its tools answered and what it was told, as in a [test](judges.md). Names, addresses and numbers that the area hides stay signs: `[person_1]`. A judge of [how the work went](judges.md#how-the-work-went) also sees the calls of tools, what the searches found, the earlier messages, or what is known of the case. A program that judges by [a check](judges.md#judges-by-a-program) looks at the true words, because nothing leaves it. In a [conversation](conversations.md) one answer is judged, with what the agent had heard before it: the last messages, and the [summary](conversations.md) of the older ones as it was then. A judge that looks at a field which only the workflow gives (`of: ${output.letter}`) gets what the whole run gave. When an agent worked several times in a run, its last work stands for it.

**Runs never wait for it.** They are over before anybody looks. The judges are asked beside the other work, one run at a time in each program, and several programs share them without judging a run twice. A stop of the area or of the agent stops them too.

## The score

Each judge has its own scale. All of them are brought to **1 to 5**: `yes or no` is 1 or 5, 90 percent is 4.6, 2 of 3 points is 3.7. The score of a run is the average of its judges, and the score of a day that of its runs. Several judges, and other judges next month, can so be read in one line.

A run has a **low score** when one of its judges does not find it good, which its `good_from` says. So one bad judgement among five is not hidden by the average.

### How bad a finding is

An average hides the one answer that must not happen: 4.8 of 5, and one letter with the account number of somebody else. So a judge says [how bad a finding is](judges.md#how-bad-a-finding-is): `critical`, `high`, `medium` or `low`. For real work it stands in the file of the judge, in the release of the run, or in the entry:

```yaml
judges:
  - { ready: leaks-nothing, version: 1, severity: { critical: 0 } }
  - { ready: answers-question, version: 1, severity: { high: 1, medium: 2 } }   # on its scale from 1 to 5
```

In the Console the form begins with the values that belong to a ready judge. When the entry and the package both say something, the worse one counts, so an entry can make a finding worse and never better. An entry of before has no `severity`, and then nobody says how bad anything is.

- **The worst runs stand first** in the list of runs with a low score, and the worst finding first in each run. **The newest first** turns it around.
- **An agent with something critical** in the last seven days stands before all others, whatever its average is.
- **A new release that does something critical that the one before did not** is named above the averages of both: "Release 1.8.0 does something critical that 1.7.0 did not." This is said only when the same judge had looked at the release before, because otherwise nobody knows whether it is new.
- **Somebody is told**, with an [alert](alerts.md#a-judge-finds-something-bad).

A result keeps the severity with which it was found. Whoever changes the numbers changes the next judgements, and not those of the past.

A day on which nobody could judge has **a gap, and never a zero**. The answer says why:

| `problem` | What it means |
| --- | --- |
| `no_money` | The money of the day is used up. What was judged by then is a fair part of the sample, because the runs are judged in the order of the lot. The others are given up when the next sample is taken: the newest runs say more, and the money of a day is for them |
| `judge_away` | The model that judges does not answer. It is asked again after one minute, five minutes, a quarter of an hour, and then every hour |
| `no_judge` | Nobody has set up a [model](models.md) for the role `judge` in this area |
| `no_price` | Nobody knows what the model costs, so nobody can keep to a sum of money. Write its price in the settings |
| `gone` | The data of the run was deleted before it was judged |
| `refused_by_rules` | The rules of the area for personal data and hidden orders do not let the text go to a model |
| `no_such_judge`, `nothing_there`, `does_not_fit` | The release of the run has no such file, or the judge finds nothing in it that it can look at, such as a judge of searches where nothing was searched |
| `nobody_knows` | The record of the run does not say it, such as what a model without a price has cost |
| `not_at_end` | The judge looks at a whole conversation, and one answer is not its end. `reached-the-goal` cannot be chosen for the answers of a conversation |
| `broken` | Something else went wrong five times. The log has it |

**Before a model is asked, the most that it can cost is set aside.** So the judges never cost more than `money`, also with several programs, and also when one of them is killed in the middle: what it had set aside counts as spent, because nobody knows whether the model has answered.

## When somebody is warned

A few runs that were judged badly can be chance. So a warning comes only when chance is no longer a good reason:

- **The work is under the limit** (`quality.low`). The average of at least two days and at least five judged runs lies under `warnUnder`, and so far under it that chance explains it in fewer than one of a hundred months. Of an agent with few runs a day, up to 14 days are put together.
- **A release made it worse** (`quality.fell`). Since a release came, the average is more than 0.5 lower than in the 30 days before it, and again more than chance explains. The message names the release.

An agent of which 20 runs a day are judged, and which becomes worse by one point with a release, is noticed within two days.

Each of them is one entry on the page **Problems** of the Console and in the [notices](install.md), like every other problem, as long as it lasts. The record of the area says it once (`quality.warned`). The days with a warning keep a mark.

Nobody judges as long as the active release has no agent of this name, or the package is retired ([when an agent is gone](releases.md#when-an-agent-is-gone)). The page Problems says so (`quality.agent_gone`). Choose the judges for the new name. The scores under the old one stay.

A new model behind the same name, or a source that changed, is no release. Then the first rule says it, or the line shows it.

## The page "Quality"

The page **Quality** of the [Console](console.md#quality) shows all of this, for administrators, operators, builders and auditors:

- **A card for each agent**: the average of the last seven days, by how much it changed since the release that made it worse or since the seven days before, and how many of the runs were judged. Whoever needs a look comes first. As long as few runs were judged, the card says that the number can be chance.
- **The score by day** of the agent that is chosen, for 14, 30 or 90 days. A line stands where a release came, and a dashed one at the limit from which on somebody is warned. A day without a score is a gap in the line, and its reason stands below the chart. The same numbers stand below it as a table.
- **The releases of these days**, beside each other: what is critical first, then the averages.
- **Runs with a low score**, the worst first: what each judge said that did not find it good, and why. When the reason names a call, a message or a sentence, **Go to call 2** opens the run at this line. A click on the run opens it from the top, and **Make a test** makes [a test of the case](case-tests.md) with made-up data in the place of people.
- **What each judge says, and what people think**, for the days that are shown. A judge that gave no result for some runs, or never one, stands here with how many and why, also when the others judged the same runs.

**What is judged** lists the entries. An administrator chooses an agent and one to ten judges there, beginning with those [that fit](#which-judges-fit), says [how bad](#how-bad-a-finding-is) what each finds is, and sees how many runs a day that is going to be, what it costs, and for how many of them the money is enough. An entry of the settings file that is locked, or an area without the part `settings`, is shown and not changed.

## What people think

Everybody who sees a run says whether it was good: a thumb up or down, with one line why. Of an answer out of [tables](questions.md#was-that-right) they also say what was wrong: the number, the time or the rows. In the Console the question stands on the page of each run that is over, and in a [conversation](work.md#chat) below each answer. A person has one mark for a run and can change it or take it back. An employee marks the runs that work in their own name.

A mark is what a person thinks, so no access key can set one. `$SESSION` is the cookie of the person who is signed in:

```sh
curl -X PUT "$RUNTIME/api/v1/areas/finance/runs/$RUN/mark" -H "Cookie: $SESSION" -H "Origin: $RUNTIME" \
  -H 'Content-Type: application/json' -d '{"good": false, "why": "It never says when the money comes."}'
```

A bad mark has the run judged, also one of yesterday that no lot has chosen. Marks stand beside the scores: they are never added to them. `quality/days` says of how many runs both a person and a judge have said something, and how often they say the same. **When they often disagree, look at the judge first**: read what it wrote, and [make it sharper](judges.md#a-judge-of-your-own).

## Ask for it

| Request | Who | |
| --- | --- | --- |
| `GET …/quality` | Builders, operators, auditors, administrators | Each agent: the average of seven days, by how much it changed, how many runs of how many were judged, what was warned of, what the judges cost today, how many runs of the seven days are `critical`, and which judges fit and are not taken (`fitting`) |
| `GET …/quality/days?package=…&agent=…&days=30` | The same | Day by day, with the releases, each judge, the marks of people, and why a day has no score. `versions` has each release with what is critical in it, by judge, and whether it is new (`isNew`) |
| `GET …/quality/runs?low=true` | The same | The runs that were judged, with what each judge said and its `severity`. The newest first, or with `order=worst` the worst first. `pointsAt` has the call, the message or the sentence that its reason is about, with the number of the event in the run. `next` gives the next page |
| `GET …/quality/choices` | The same | The agents and judges to choose from, whether each fits and why (`fits`), what it begins with (`proposed`), how many runs there are on a day, and what one judgement costs. `others` has the judges that see nothing here |
| `GET …/runs/<run>/quality` | Whoever sees the run | What judges and people say about it |
| `PUT`, `DELETE …/runs/<run>/mark` | Whoever sees the run, signed in as a person | The own mark |

All of them stand below `/api/v1/areas/<area>`.

**Who reads the words.** A judge says why, and its reason can name a customer. So the words of judges and of people are shown to operators and auditors, as the values of a case are. Builders and administrators get the scores and are told that there are words. The same holds for everybody when something in the run was [read with the access of another person](person-access.md). The own words everybody reads.

A run with a low score becomes a [test in Studio](case-tests.md), so that the same mistake is found before the next release. Where an administrator allows it, all runs with a low score or a bad mark are [put together by what went wrong](improve.md), and Studio shows a change for each group that was tried with them.

## What it keeps

[The tables](database.md) have a row for each judged run and each judgement. The words are encrypted with the key of the case. When the personal data of a case is deleted, or the record of a run ends, its scores, its words and its marks go with it. Whoever [looks for a person](record.md) finds them there too, and a copy of a case has them (`opinion`).

**The numbers of the days stay**: how many runs, how many judged, their average, what the judges cost. Nothing in them leads to a run or to a person.
