# Scores for real work

For whoever answers for an agent. Tests say whether an agent works before a release. They do not say how good its work is on a Thursday in March, when the model has a new version, a source has changed, or customers ask something that no test asks.

This part takes a **sample** of the work that is over, lets [judges](judges.md) look at what the agent did in it, and shows the scores day by day. A piece of work is a run of a workflow, one answer in a conversation, a [whole conversation, or one call of a tool](#whole-conversations-single-answers-and-calls-of-tools). When the work becomes worse, somebody is warned. All of it happens in your own Runtime with your own models. **Nothing leaves your network.**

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
| `judges` | One to ten. `judge` names a file in `judges/` of the package: each run is judged with the file of **its own release**. `ready` names a [ready judge](judges.md#ready-judges) with its version, and the package needs no file for it. `same-meaning` compares with an answer that is known to be right, so it cannot judge a real case. Each can have a `severity` ([how bad a finding is](#how-bad-a-finding-is)), and one that is a program can have [its own values](#own-values-of-a-program) |
| `percent` | So many of the runs of a day, chosen by lot |
| `atLeast`, `atMost` | But no fewer than `atLeast` (0 without it), as far as there are so many, and no more than `atMost` (1,000 at most) |
| `money` | What the judges may cost in a day, in US dollars, as text: `"1.00"`. It is money of its own: no run waits for it or pays for it. The page **Cost** has it [beside the runs](usage.md#beside-the-runs) |
| `warnUnder` | From 1 to 5. Somebody is warned when the average stays under it. Without it, only for a release that made the work worse |
| `answers`, `talks`, `calls` | A sample of its own for single answers, whole conversations and calls of tools ([more](#whole-conversations-single-answers-and-calls-of-tools)). An entry can have these alone: then `judges`, `percent`, `atLeast`, `atMost` and `warnUnder` are left out, and no run is judged |

The entry is a [setting of the area](area-settings.md) with the name `quality.<name>`: administrators make, change and take away entries with a reason, and there is a way back. A changed entry holds from the next run that is judged. For a new entry, the runs of yesterday are judged within a minute, so the first score is there before the first night.

### Whole conversations, single answers and calls of tools

Each answer can be good, and the person still has nothing at the end. A tool can be called with a wrong date in 8 of 100 calls, and the average of the runs does not show it. So an entry can take a sample of each kind of work:

```yaml
quality:
  service:
    package: helpdesk
    agent: refunds
    money: "4.00"                 # for all kinds together
    answers: { judges: [{ ready: answers-question, version: 1 }], percent: 5, atLeast: 20, atMost: 200 }
    talks:
      judges: [{ ready: reached-the-goal, version: 1 }]
      percent: 20
      atLeast: 5
      atMost: 50
      quietMinutes: 30            # nobody has written for so long: it is over
      warnUnder: 4.0
    calls:
      judges: [{ ready: gave-the-right-values, version: 1 }]
      percent: 5
      atLeast: 5                  # of each tool
      atMost: 200                 # of all tools together
      only: all                   # or "changes", or "failed"
      money: "2.00"               # of the 4.00, no more than this
```

| Field | Means |
| --- | --- |
| `answers` | Each answer that an agent gave in a [conversation](conversations.md), by itself. As long as this part is left out, answers are in the sample of the runs, as they always were |
| `talks` | A conversation, from its first message to its last answer |
| `calls` | One call of a tool: with which values, what came back, and what the agent knew when it called |
| `judges`, `percent`, `atLeast`, `atMost`, `warnUnder` | As above, for this kind alone. A judge that cannot look at this kind is refused with a sentence ([which can](judges.md#which-real-work-it-judges)) |
| `money` | So much of the money of the day may this kind use at most. Without it, each can use what is there. `money` of the entry holds over all of them together |
| `quietMinutes` | Of `talks`. A conversation is over when the person ended it, or when nobody wrote for so long: 30 minutes without it, 5 minutes to a week |
| `only` | Of `calls`. `all`, `changes` for those that change something in a system, or `failed` |

**A conversation is judged once it is over**, in the night after the day on which that was. When it went on over midnight, it belongs to the day of its end, and to the release that answered last. When somebody goes on with it later and it is over again, it is judged again if it had been judged before. The older judgement stays and is shown beside the new one. This second look does not count for the scores, like a run that a person had to repair. A conversation in which an answer is still on its way is not over, and one that was deleted is not judged.

**Each tool is seen.** A lot over all calls would nearly always take the tool that is called most. So each tool has a lot of its own: at least `atLeast` of its calls and `percent` of all of them. When that is more than `atMost`, the first calls of every tool come before the second ones. How many calls there were, how many failed, how many a rule or a person did not let go, and how long they took is counted of **all** calls of the day and costs nothing. The time that a call waited for a person is not in it.

**How it takes turns.** When the money or the night is short, the kinds take turns, so that a day sees something of each. On a machine of ours a night with 10,000 runs and 2,000 conversations, of which 2,400 pieces are judged by a model that takes 4 seconds for each, takes about 41 minutes.

### Which judges fit

**What is judged** shows the ready judges that fit the agent first, each with the reason and with what a hundred runs cost: "It answers from documents: “Handbook”." **Take the 4 that fit** takes them with one press, and every one can be left out. Then come those that can help, and folded in below them those that see nothing here, with the reason. [How it knows that](judges.md#which-one-to-take).

An agent changes with its releases. When it gets a new tool or a base of knowledge, more judges fit. Then the entry says so: "“Gave the right values” fits this agent too, and does not judge its work yet." **Take it** opens the form with it. Nobody turns a judge on by itself.

**When.** Ten minutes after midnight in the time zone of the area, a lot chooses among the runs of the day before that ended well and in which the agent worked. The lot looks at the number of a run and at nothing else. So a run at 3 o'clock at night has the same chance as one at noon, whoever or whatever started it. Tests and tries are never in it.

**Which runs besides.** Runs with which a person was not content (see [below](#what-people-think)), and runs that a person had to repair: they let a step go once more after a failure, or took back what an action did. They are always judged, after the sample. They say what went wrong, and not how good the agent is, so **they do not count for the scores**.

**What a judge sees.** What the agent was given, what it wrote, what its tools answered and what it was told, as in a [test](judges.md). Names, addresses and numbers that the area hides stay signs: `[person_1]`. A judge of [how the work went](judges.md#how-the-work-went) also sees the calls of tools, what the searches found, the earlier messages, or what is known of the case. A program that judges by [a check](judges.md#judges-by-a-program) looks at the true words, because nothing leaves it. In a [conversation](conversations.md) one answer is judged, with what the agent had heard before it: the last messages, and the [summary](conversations.md) of the older ones as it was then. A judge that looks at a field which only the workflow gives (`of: ${output.letter}`) gets what the whole run gave. When an agent worked several times in a run, its last work stands for it.

**Runs never wait for it.** They are over before anybody looks. The judges are asked beside the other work, four pieces of work at a time in an area and in each program, and several programs share them without judging a piece twice. A stop of the area or of the agent stops them too.

## The score

Each judge has its own scale. All of them are brought to **1 to 5**: `yes or no` is 1 or 5, 90 percent is 4.6, 2 of 3 points is 3.7. The score of a run is the average of its judges, and the score of a day that of its runs. Several judges, and other judges next month, can so be read in one line.

A run has a **low score** when one of its judges does not find it good, which its `good_from` says. So one bad judgement among five is not hidden by the average.

### Own values of a program

A judge can be a [program of the package](judges.md#a-program-of-your-own), such as one that adds the lines of a bill. What is different from one place to the next stands beside it as a value, and an entry can set another one for its agent, without a new release:

```yaml
judges:
  - { judge: sums, values: { tolerance: "0.05" } }
```

Only a value that the file of the judge names can be set, and only with one of the same kind: a text, a whole number, true or false, or a list of texts. The others stay as the file has them. When a later release does not have the value any more, or has it with another kind, the one of the file counts. The Console shows the values of the file, and asks for a reason as with every setting. Such a judge costs no money and is not held by the money of a day. A round over [runs that you choose](#judge-the-runs-that-you-choose) takes its own values in the same way.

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
| `no_box` | The judge is a [program](judges.md#a-program-of-your-own), and this area has no [sealed box](sealed-box.md#allow-it-in-an-area), or nobody has allowed code in it. Turn it on, and the next runs are judged |
| `box_away` | The service of the sealed boxes does not answer, or all boxes are at work. It is asked again as a model is, so the sample of the night is judged later |
| `code_failed`, `code_mark`, `code_refused` | The program of the judge has a mistake, was broken off at a limit, or gave no mark. The page says in which line |
| `gone` | The data of the run was deleted before it was judged |
| `refused_by_rules` | The rules of the area for personal data and hidden orders do not let the text go to a model |
| `no_such_judge`, `nothing_there`, `does_not_fit` | The release of the run has no such file, or the judge finds nothing in it that it can look at, such as a judge of searches where nothing was searched |
| `nobody_knows` | The record of the run does not say it, such as what a model without a price has cost |
| `not_at_end` | The judge looks at a whole conversation, and one answer is not its end. `reached-the-goal` cannot be chosen for the answers of a conversation |
| `broken` | Something else went wrong five times. The log has it |

**Before a model is asked, the most that it can cost is set aside.** So the judges never cost more than `money`, also with several programs, and also when one of them is killed in the middle: what it had set aside counts as spent, because nobody knows whether the model has answered.

## When somebody is warned

A few runs that were judged badly can be chance. So a warning comes only when chance is no longer a good reason:

- **The work is under the limit** (`quality.low`). The average of at least two days and at least five judged pieces of work lies under `warnUnder`, and so far under it that chance explains it in fewer than one of a hundred months. Of an agent with few runs a day, up to 14 days are put together.
- **A release made it worse** (`quality.fell`). Since a release came, the average is more than 0.5 lower than in the 30 days before it, and again more than chance explains. The message names the release. When [another model](#when-the-model-changes-by-itself) began to answer on the day on which it became worse, the message names the model.

An agent of which 20 runs a day are judged, and which becomes worse by one point with a release, is noticed within two days.

Each kind of work has its own average and its own `warnUnder`, and of calls each tool has them for itself. The message names the kind and the tool.

Each of them is one entry on the page **Problems** of the Console and in the [notices](install.md), like every other problem, as long as it lasts. The record of the area says it once (`quality.warned`). The days with a warning keep a mark.

Nobody judges as long as the active release has no agent of this name, or the package is retired ([when an agent is gone](releases.md#when-an-agent-is-gone)). The page Problems says so (`quality.agent_gone`). Choose the judges for the new name. The scores under the old one stay.

A source that changed is no release. Then the first rule says it, or the line shows it.

### When the model changes by itself

The maker of a model can [put another one behind the same name](models.md#another-model-behind-the-same-name). Nobody has released anything then, and the work can be better or worse from that day on.

- **The chart has a dotted line on that day**, with the name of the model above it. Below the chart stands which one answered before and which one answers now. This holds for the models with which this agent works, its stand-ins and those for easy requests too, and for the models of its judges.
- **The second warning** (`quality.fell`) also compares the days since then with the 30 days before, by the same numbers as for a release. Only releases that worked before and after that day count, so what came with a new release is not put down to the model. It names the model, so that nobody looks for the mistake in a release.
- **When it is the model of a judge**, the same work can have another score. The message says so, and that somebody should look first whether the judges are stricter now.

## The page "Quality"

The page **Quality** of the [Console](console.md#quality) shows all of this, for administrators, operators, builders and auditors:

- **Runs, Answers, Conversations, Calls**: a tab for each kind that somebody has judged or switched on. All that follows is about the kind that is chosen, and the address keeps it.
- **A card for each agent**: the average of the last seven days, by how much it changed since the release that made it worse or since the seven days before, and how many of the runs were judged. Whoever needs a look comes first. As long as few runs were judged, the card says that the number can be chance.
- **The score by day** of the agent that is chosen, for 14, 30 or 90 days. A line stands where a release came, a dotted one where [another model](#when-the-model-changes-by-itself) began to answer behind the same name, and a dashed one at the limit from which on somebody is warned. A day without a score is a gap in the line, and its reason stands below the chart. The same numbers stand below it as a table.
- **By tool**, in the tab Calls: how many calls each tool had, how many of the judged ones were right and had wrong values, how many of all failed, and how long they took, side by side. A press on a tool shows its days, its lowest calls and its reasons alone.
- **The releases of these days**, beside each other: what is critical first, then the averages.
- **Runs with a low score**, the worst first: what each judge said that did not find it good, and why. When the reason names a call, a message or a sentence, **Go to call 2** opens the run at this line. The reasons are put together too: how often the same judge said the same result, with the newest words, and a press shows only these. A click on the run opens it from the top, and **Make a test** makes [a test of the case](case-tests.md) with made-up data in the place of people.
- **What each judge says, and what people think**, for the days that are shown. A judge that gave no result for some runs, or never one, stands here with how many and why, also when the others judged the same runs.

**Where the work itself stands**, the scores stand too. The page of a conversation has those of the whole beside it and those of a single answer below the answer. The page of a run has the score of a call at the call. An older judgement of a conversation that went on says up to which message it was.

**What is judged** lists the entries. An administrator chooses an agent and one to ten judges there, beginning with those [that fit](#which-judges-fit), says [how bad](#how-bad-a-finding-is) what each finds is, and sees how many runs a day that is going to be, what it costs, and for how many of them the money is enough. An entry of the settings file that is locked, or an area without the part `settings`, is shown and not changed.

## Judge the runs that you choose

The daily sample answers "how good is the work". Another question comes in the middle of a day: a model is new since noon, a customer complains about one kind of letter, or a judge is new and has said nothing yet. So builders, operators and administrators choose runs and judges, and the runs are judged now.

1. On the page **Runs**, filter the list, or tick up to 100 runs of it, and press **Judge these runs**. The page has them with the part [`runs`](runtime.md) of the area. **Choose runs to judge** on the page **Quality** leads there too, and without that part to all runs of the last seven days.
2. The next page says how many of the runs can be judged. **As many as you like, up to 500.** Of more, a lot draws as many as you say, and the same filter over the same time draws the same runs again.
3. Switch the judges on that shall look at them: those of the daily sample are on already. Each says before what it costs with the model that it asks now, about how long it takes, and what is left of the money of the day. A judge of the package is the one of the release in use, and it looks at the runs of older releases too, also when it is a program.
4. **Judge them.** You can close the page: the round goes on by itself, and you are told by email when it is over.

| Not judged | Why |
| --- | --- |
| It goes on | Its work is not done yet |
| Its record is deleted | Or the personal data of its case |
| It is a test or a try | Nobody did real work in it |
| An agent of another kit worked in it | The Runtime does not see what it wrote |
| No agent worked in it | Or none of those that were asked for |
| Its release cannot be read any more | So nobody knows what the agent was told |

The page counts each of them before you begin, and the round keeps the numbers.

**What the round shows**, also while it works: how many runs are judged and how long the rest takes, the average of each judge with how often it gave 1 to 5, and beside it the daily sample of the same agents in the 30 days before. A yes or no is shown in percent. **Compare with** sets another round beside it, over the runs that both have judged. **Why marks were low** puts reasons that say the same together, the most first: one press shows their runs, and each of these can become [a test](case-tests.md). With a connected Studio, [an improvement starts with them](improve.md#from-a-round-of-judging). **Save as CSV** gives a line for each run and judge.

When it is over, **Make tests of these** makes [a set of tests](case-tests.md#many-at-once) out of its runs with a low mark, evenly over the reasons, in one go.

**It stays apart from the daily sample.** Its marks are in no chart, no average and no warning of this page: you have chosen the runs, so they say nothing about all of them. The runs of the round do count under [what goes wrong most](improve.md#what-goes-wrong-most), because a low mark is a low mark.

**The same rules hold.** A round asks the models of the area with the role `judge`, through the same checks: what [the area hides](content-checks.md) is hidden from a judge too, and a text that may go to no model is not judged, with the reason. A [stop](stops.md) of the area or of an agent holds the round, and it goes on by itself afterwards. Who may read what a judge wrote is [the same as above](#ask-for-it).

### Its money

All rounds of an area together have a limit for a day of their own, 5 US dollars without a setting:

```yaml
areas:
  finance:
    features: [quality]
    qualityRounds: { money: "20.00" }
```

With the part `settings`, an administrator changes it on the page where the judges are chosen, with **Change the limit**. That is the [setting](area-settings.md) `qualityRounds`. The daily sample pays nothing for a round, and a round nothing for the sample. The most that a question can cost is set aside before a model is asked, so the rounds never cost more, also when a program is killed in the middle. When the money of the day does not reach, **the page says so before you begin**. The round then judges as much as it can, waits, and goes on after midnight or as soon as somebody allows more. Judges that are programs cost nothing and go on.

### When something is in the way

- **The model that judges does not answer.** The round waits 15 seconds, then longer, at most 5 minutes, and says so. Nothing that was judged is asked for again.
- **A program of the Runtime is killed.** Another one goes on after a minute. A run is counted once, however often that happens.
- **Stop** ends the round: what a judge looks at in this moment is still written down, the others are not judged, and what is there stays.
- **Delete** takes the round away with its marks and reasons. The runs stay, and what it cost stays counted.

Whoever started a round, and every administrator, may rename and delete it. Everybody who may start one may stop it.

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
| `GET …/quality` | Builders, operators, auditors, administrators | Each agent: the average of seven days, by how much it changed, how many runs of how many were judged, what was warned of, what the judges cost today, how many runs of the seven days are `critical`, and which judges fit and are not taken (`fitting`). `kinds` says which kinds of work there are, and `kind=talk` gives the numbers of one: `run`, `answer`, `talk` or `call`. With `judges=true` each entry comes with its judges |
| `GET …/quality/days?package=…&agent=…&days=30` | The same | Day by day, with the releases, each judge, the marks of people, and why a day has no score. `versions` has each release with what is critical in it, by judge, and whether it is new (`isNew`). With `kind=call` there is `tools`: of each tool how many calls, how many failed or were refused, how long they took, and how many had a low score. `tool=read:get-invoice` gives the days of one tool |
| `GET …/quality/runs?low=true` | The same | The runs that were judged, with what each judge said and its `severity`. The newest first, or with `order=worst` the worst first. `pointsAt` has the call, the message or the sentence that its reason is about, with the number of the event in the run. `kind` and `tool` take one kind of work, `only=failed` or `only=changes` some of the calls, `judge` with `result` those of one group of `reasons`, which counts how often each judge said what. `next` gives the next page |
| `GET …/quality/choices` | The same | The agents and judges to choose from, whether each fits and why (`fits`), what it begins with (`proposed`), how many runs there are on a day, and what one judgement costs. `others` has the judges that see nothing here |
| `POST …/quality/rounds/look` | Builders, operators, administrators | What a round would look at and what it costs, before anybody pays. The body has a `filter` with the names of [the list of runs](console.md#runs), or `runs` with their ids, `most` for a lot out of them, and `agents` for the work of some of them. It asks no model. The answer has the `filter` with its times as they are now: send that one to the next route, and the same runs are judged that you have seen |
| `POST …/quality/rounds` | The same | Begins a round with `judges`. With an `id` of your own (a UUID), asking twice begins one |
| `GET …/quality/rounds?search=…` | Also auditors | The rounds, the newest first. `mine=true`: only your own |
| `GET …/quality/rounds/<round>` | Also auditors | How far it is, each judge with its average and its spread, and beside them the daily sample, or another round with `with=<round>` |
| `GET …/quality/rounds/<round>/runs`, `…/reasons`, `…/file` | Also auditors | Its runs with what each judge said, the lowest first; why marks were low, in groups; and all of it as a file with commas |
| `POST …/quality/rounds/<round>/stop` | Builders, operators, administrators | Ends it before all is judged |
| `PATCH`, `DELETE …/quality/rounds/<round>` | Whoever started it, administrators | Another name, or away with it |
| `GET …/runs/<run>/quality` | Whoever sees the run | What judges and people say about it, and about its `calls`, each with the line of the record at which it stands |
| `GET …/conversations/<conversation>/quality` | The person whose conversation it is, and whoever sees all runs of the area | What judges say about the whole, also of before it went on, and about its single answers. The scores are for whoever sees all runs, and the words for the person whose conversation it is |
| `PUT`, `DELETE …/runs/<run>/mark` | Whoever sees the run, signed in as a person | The own mark |

All of them stand below `/api/v1/areas/<area>`.

**Who sees a conversation.** The scores are for whoever sees all runs of the area. What the judges wrote about a conversation, and the way to it, are only for the person who had it. Whoever may see scores and not this conversation reads of which agent, which day and which release it was, and that the words are not for them.

**Who reads the words.** A judge says why, and its reason can name a customer. So the words of judges and of people are shown to operators and auditors, as the values of a case are. Builders and administrators get the scores and are told that there are words. The same holds for everybody when something in the run was [read with the access of another person](person-access.md). The own words everybody reads.

A run with a low score becomes a [test in Studio](case-tests.md), so that the same mistake is found before the next release. Where an administrator allows it, all runs with a low score or a bad mark are [put together by what went wrong](improve.md), and Studio shows a change for each group that was tried with them.

## What it keeps

[The tables](database.md) have a row for each judged run, conversation and call, and for each judgement. The words are encrypted with the key of the case. When the personal data of a case is deleted, or the record of a run ends, its scores, its words and its marks go with it. The same holds when a person deletes a conversation. Whoever [looks for a person](record.md) finds them there too, and a copy of a case has them (`opinion`).

**The numbers of a round stay** too when a run in it is deleted, until somebody deletes the round. The record of the area has who began, stopped and deleted a round and who saved it as a file (`quality.round_started`, `quality.round_stopped`, `quality.round_ended`, `quality.round_deleted`, `quality.round_saved`), with numbers and the names of judges, and never with what somebody looked for.

**The numbers of the days stay**: how many there were of each kind, how many judged, their average, what the judges cost. Nothing in them leads to a run or to a person.

**After an update** from a version without the kinds, the scores of before stand in the tab Runs, or in the tab Answers for an agent that only talks with people. While programs of both versions work side by side, what the older one judges counts for the agent and its warnings, and is missing in the tabs of that day.
