# Switch-over: the plan, its rehearsal and its run

One night the old system stops and its new one takes over. The plan for these hours says who does what and when, where
somebody decides whether to go on, from which step on nobody can go back, and how to undo everything before it (RPL-5). It is
rehearsed first and then run, step by step, by several people at once.

Open **Features → Plan the switch-over**, or the same link on a [parity plan](parity.md)
(`…/specs/<KEY>/switch-over?plan=<id>`). Everyone who reads the project reads the plans and watches the runs. People who edit
the project's specs change plans and start runs. A project has at most 20 plans, a plan at most 200 steps.

## The plan

A plan has a **window** (from when to when), a **time zone**, and, if you like, how people reach each other and the parity
plan it belongs to. All its times are what the clock in that time zone shows, for every reader. Nexgile never asks for phone
numbers: write one only if the person agrees, it is printed with the plan.

**A step** has:

| Field | |
| --- | --- |
| What is done | a few words |
| Kind | **Work**, a **check**, a **decision**, or the **point of no return** |
| Who does it, and a deputy | a member of the project, or a name you type for somebody without an account |
| How long it takes | minutes, or hours and minutes (`1:30`) |
| Not before | a time of its own; empty: as soon as what it waits for is over |
| Waits for | the steps that must be over first |
| How to check it, how to undo it | what somebody else would need to do it at three in the morning |
| What must be true | for a decision: one condition on each line |

The plan works out when each step starts and ends and marks the **longest chain**: the steps in which a minute more is a
minute more in all. In a night in which the clocks change, lengths stay true (an hour is an hour), and each time says how far
it is from UTC, because one hour of such a night comes twice or not at all.

**What does not fit yet** stands above the steps: the steps take longer than the window, a step cannot start at its own time,
a time that the clock leaves out or shows twice, a step without a person or without a way back, a decision without
conditions, a point of no return that waits for no decision. It stops nobody from saving or from starting a run.

When the start of the window moves, the steps with a time of their own move along, unless you untick that.

## What the agent proposes

**Have the agent propose steps** opens a chat with the request filled in. The agent reads the plan, the [migration
spec](data-migration.md), the [transition steps](transition.md) and the parity plan, and proposes up to 100 steps. The
proposal stands on the plan's page and changes nothing: take over all of it or the steps you tick, or refuse it. A step you
leave out is left out of the order too: what waited for it waits for what it waited for. A newer proposal replaces one that
nobody answered. The steps are added to those that the plan has: where it has some, the agent proposes what is missing and after which
of them it comes, and says in its answer what it would change in the others. A proposed step has no time in its name: the plan
works its time out, so it stays right when you take over only some of them.

## A rehearsal and the real run

Both run a **copy** of the plan as it was when they started. Changing the plan later changes no run, and a run never changes
the plan. One run of a plan goes on at a time. A rehearsal starts at once and has the plan's times moved to now; the real run
keeps the times of the plan.

The page shows what is to be done **now**, with large buttons, then what comes **later** and why it is still closed, then
what is **over**, and the log. It works on a phone. What anybody presses shows for everybody within two seconds.

| Button | Who | |
| --- | --- | --- |
| **Start**, **Done**, **Problem**, **Problem solved** | editors, and the people the step names | A problem needs a few words |
| **Start anyway** | the same | The step waits for others that are not over: it starts only with a reason, which the record keeps |
| **Pressed by mistake** | the same | One state back, as long as nothing that waits for the step has started |
| The conditions of a decision | the same | Ticked one by one |
| **Go on**, **Do not go on** | only the person the decision names, or the deputy | Go on needs every condition ticked. What waits for a decision stays closed until then; no exception helps |
| **Go back** | editors, and whoever a decision names | The steps that were started are undone, the last one first. Off from the start of the point of no return |
| **Add a note**, **Stop the run**, **Finish** | editors | Finish shows when every step is over, or everything is undone |

Two people who press the same button leave one entry.

The line at the top compares the run with the plan: "18 min behind; the window still holds." It counts the steps that are
over as they were, and the rest with their planned length from now on.

No run starts, not even a rehearsal, while a decision names nobody of the project who could take it.

## The record

A run that ended cannot be changed, by nobody: its log, its times and its copy of the plan stay as they are. A plan that was
run for real cannot be deleted.

The record of a real run is also a document of the project, under **Design**: a summary, each step with its planned and its
real time (with its date when the run was a week or more away from the plan), the exceptions, problems and decisions, and the whole log. Nobody can edit it or suggest a change to it. When the
project has no room for another document, the run's page is the record.

## When Nexgile cannot be reached

**Print** makes the plan, or the run as it stands, on A4 in landscape, with an empty column for what happened. **Download as
Word or PDF** makes the same as a file ([Word and PDF](word-and-pdf.md)). Do one of them before the night.

An open page keeps what it last read, says from when that is, and goes on by itself when the server answers again.

## Switched off

With the kill switch `specs.cutover` off, plans and runs can be read, printed and downloaded, and nothing can be changed, a
run that is going on included ([kill switches](../runbooks/kill-switches.md)).
