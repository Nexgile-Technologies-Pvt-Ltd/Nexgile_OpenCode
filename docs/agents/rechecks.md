# Look again at runs that are done

An agent was wrong for a week, and it is repaired now. The runs of that week are done: refunds are booked, letters are sent, people have said yes. A **recheck** is the list with which several
people look at these runs again, each run once, and say what came of it. In the end a file says what was done about every one of them.

It is there when the settings name `runs` in [`features`](runtime.md#new-parts-of-an-area) of the area. The [guide](guide/when-an-agent-gets-worse.md#operator-look-again-at-what-is-done) has the way from the first message to
the last case.

## Which page is for what

| You want | Do |
| --- | --- |
| People look at runs that are done and put right what was wrong | Begin a recheck: this page |
| A judge says how good many runs are, without people | [Judge the runs that you choose](quality.md#judge-the-runs-that-you-choose) |
| The repaired agent passes these cases from now on | [Make tests of them](case-tests.md#many-at-once) |
| Runs that failed go on | [Many failed runs at once](console.md#many-failed-runs-at-once) |

## Begin one

1. Open **Runs** and say which ones: the days on which the agent was wrong, its workflow or its version, and what narrows it further, such as an action that was done, a result, or the grade of a judge.
   Was a document wrong, and not the agent? Its page leads to [the runs that it has touched](knowledge-bases.md#something-in-a-document-was-wrong).
   Or tick runs in the list.
2. Press **Recheck these runs**. The page says how many it will be, which are left out (tests, and runs whose data is deleted), how many still go on, and how many are in another recheck already.
3. Write what was wrong and what to look at in each run. Whoever helps reads it above every run. It stays when the data of a case is deleted, so write no names of customers there.

The runs are fixed in this moment: whoever changes the filter later, repairs the agent or repeats a run takes nothing out of the list. One recheck has at most 10,000 runs. With as many, beginning it takes half a second, and each press a tenth.

**The mistake goes on for a while?** The page looks every minute whether the same filter finds more, and says so. **Take in … runs** adds them. This cannot be done for runs that somebody ticked or found with words in the
search, because the words of a search are not kept.

## Look at them together

Send the address of the page to whoever knows the cases. Operators, approvers and administrators can help. Everybody with a role in the area can read.

**Who sees the values of a run**, such as the amount and the letter, [is as everywhere](runtime.md#reading-runs): operators and auditors. An approver or an administrator gets the number of the case, the steps and the actions, and looks
the rest up in the other system. They read what they have written themselves, and not what others wrote. Whoever shall compare values needs the role operator for that time.

**Look at the next run** gives each person the oldest run that is open and that nobody else has before them. It is kept for them for half an hour, or until they go on. The page shows what the run was asked for, what it did, with
"Can this be taken back?" at each action, what judges and people have said of it, and which other rechecks it was in.

Then they say what came of it, and the next one comes by itself:

| | When | What was done |
| --- | --- | --- |
| **Nothing to do** | The run was right, or the mistake did no harm | As you like |
| **Put right** | Somebody [took an action back](gateway.md#taking-an-action-back), [repeated the run](repeat.md), or did it by hand in the other system | As you like |
| **Cannot be put right** | It is too late, or nobody wants it changed any more | Has to say why |

- **The Runtime puts nothing right by itself**, and there is no button that repeats or takes back many runs at once. What was wrong differs from case to case, and a second wrong booking for 140 customers is worse than the first one.
  A repeat does not book twice what was booked with the same values, and refuses other values under the same key ([what is done again](repeat.md#what-is-done-again)).
- **The same for many of them?** Tick up to 100 in the list and press **Say what came of them**.
- **Two people at once:** whoever is second reads what the first one has said, and that stays. Nobody overwrites what they have not seen.
- **Somebody was wrong:** open the run and press **Say something else**, or **Open again**.
- **A run that still goes on** is in the list, and can be looked at when it is over.
- **A run that was repeated** names the new one.

## End it, and the proof

**End** closes the list. When runs are left open, somebody has to say why. An ended recheck can be opened again.

**Save as a file** gives a line for each run: number, case, workflow, version, when it began and ended, what came of it, what was done, who said so and when, and the run that repeats it. Excel opens it, in the language
of the page. A program gets names that never change with `GET /api/v1/areas/<area>/rechecks/<recheck>/file`.

- **The record of the area** says who began it, took in more, changed or ended it, and who said what of how many runs (`recheck.begun`, `recheck.more`, `recheck.changed`, `recheck.decided`, `recheck.ended`, `recheck.opened_again`,
  `recheck.saved`). It never has what somebody wrote about a case.
- **On the page of a run** stands in which rechecks it was and what came of it.
- **Cases that not everybody may see:** they are in none of the numbers of somebody who may not see them. The page says how many these are.

## How long it is kept

What somebody wrote about a run belongs to the data of its case. It is encrypted with the key of the case, [a person who asks for their data](record.md#when-a-person-asks-for-their-data) gets it, and it goes when the case is deleted. That
somebody looked at the run, when, and what came of it stays as long as the record of the run.

## For programs

A program can read: `rechecks.list`, `rechecks.get`, `rechecks.runs`, `rechecks.of_run` and `rechecks.file` ([all routes](runtime-openapi.json)). Beginning one, and saying what came of a run, takes a person. Of a request whose answer got lost,
the second one does no harm: `rechecks.begin` takes the id of the caller, and `rechecks.decide` says "done" when the same person has said the same already.
