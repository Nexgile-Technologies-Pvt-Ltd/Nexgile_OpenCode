# An agent that calculates with code

A model guesses sums. A model that writes ten lines and runs them gets them right, and can draw a chart. With `calculate` an agent gets one tool more: it writes a program in Python, a [sealed box](sealed-box.md) runs it, and the agent hears what the program printed.

```yaml
# agents/analyst.yaml
calculate: { seconds: 60 }
```

| Field | What it says |
| --- | --- |
| `seconds` | The longest time of one program, from 1 to 600. It has no value of its own: somebody has to say it |
| `memory_mb` | The most memory of one program, from 64 to 4,096. When nothing is written, what the server of the boxes allows |

In Studio it is the switch **Calculate with code** in the page of the agent, below its tools. In the kits it is `calculate` of an agent, in TypeScript and in Python.

A [script](scripts.md) is the other way to run code: people write it once, a second person reads it, and it is the same for every case. A program of an agent is new each time, and nobody has read it before it runs. So it can do less, and what it gives counts for less.

## What a program can do

- It is Python 3 with the [packages of the box](sealed-box.md#the-packages): `pandas`, `numpy`, `matplotlib`, `openpyxl` and more. Nothing can be installed.
- It has no network and no secret, and cannot change anything in a system. An agent without `calculate` has no way to run code.
- Every call counts as a call of a tool, with the limits, the stops, the [content rules](content-checks.md) and the record that hold for the agent. A program never gets more time than its step has left.
- An agent of an area runs code only where the settings name the part `sealed_box` and an administrator has [allowed it](sealed-box.md#allow-it-in-an-area). A release with such an agent is refused where that is not so, as one with scripts is.
- Only a server whose boxes have the walls of gVisor runs what an agent has written. Where it has none, the agent hears that no program was run, and says which number it does not have.

## The folder of a step

All programs of a step work in one folder. It holds

- `input.json`: what the step gave to the agent. In a conversation there is none;
- the files that the input names, or that came with the messages, by their own names. Together they may have 60 MB. The agent hears which one is not there;
- `answers/1-get-invoice.json` and so on: the whole answer of each read of the agent, also where the model got only a part of a long one. A [file that came with it](files.md#files-that-go-to-a-system-and-that-come-from-one) lies in the folder too, by its own name;
- what earlier programs of the step have written. A name that is written again is the newer file.

The folder is there as long as the step. The next step, another agent and the next message of a conversation begin with a new one. No variable is left from one program for the next: each runs in a box of its own.

What the area hides stands in the folder as the sign that the model reads. The files are as somebody gave them.

## Charts and tables

A picture (PNG, JPEG, GIF, WebP), a table (CSV, Excel), a PDF and a Word file become files of the case, at most 20 of a step. Each gets the same look as a file that a person hands in: what it is by its content, how large it is, and whether a virus is in it. Everything else, and what lies in the folder `tmp/`, is only for the next programs of the step.

- In a **conversation**, a picture and the first rows of a table stand below the answer.
- In the **run**, they stand on the page Files under "What the run made", and in the story of the run with a link.
- At an **approval**, they stand with the other files of the case.

Whoever may see the values of a case may open them, and the person in whose conversation they were made. They are deleted with the case. A file that the same step writes again under the same name takes the place of the one before. The agent hears the number of each, so an action whose input has a field of the `format: file` can [send it to a system](files.md#files-that-go-to-a-system-and-that-come-from-one).

## What it says about a decision

What a program has worked out is marked **calculated by code of the agent**, wherever a person reads it: at a source of an answer, at a value on which a decision rests, and at an approval.

**Money needs somebody else who says it.** An agent can write a program that prints any number. So the Runtime looks at each amount of an [action](approvals.md) that an agent asks for in a run in which an agent has calculated. The amount is good when one of these has said exactly this number:

- the answer of a read or of an action of the case;
- a rule that works it out from something else. A rule that only passes on what the agent gave it says nothing;
- a file that somebody gave to the case, or its input;
- a person, in a message or in an answer.

When only a program of an agent gives it, a person is asked for approval, whatever the package says about approvals, and reads why. An amount that a [rule](package-format.md#rules) works out needs no such question: let the agent calculate what it needs to understand a case, and let a rule say what is paid. The check of a package warns about an agent that calculates and has an action with an amount, and says how a rule gets between them.

What is compared is the number, not the way in which it is written: `1,234.50`, `1.234,50` and `1234.5` are the same. A number in the middle of a name, such as `INV-1234`, says no amount. What an agent has written into a system itself, and reads there again, counts as said by the system: an agent that calculates needs no tool that writes a number into a field from which money is paid later.

## Run it again

The record of a run has each program with its text, what it printed, its errors, its files, the time it took and the kind of its box. On the page of the run, **Run it once more** runs a program again with the same files, and says whether the same comes out: what it printed, its errors, and each file. It changes nothing in the run and its record.

It is for whoever may see what the program was given. Each person runs one at a time, so that nobody takes the boxes from the runs. A program that asks for the time or for a random number gives something else each time, which is no mistake.

When the files of the case are deleted, or what the system answered is no longer [kept](observations.md), it cannot run again, and the page says so.

## When it does not work

The agent hears in words what happened, and may try it once more with a better program:

| What happens | What the agent hears |
| --- | --- |
| The program ends with an error | The number with which it ended, and its errors |
| It takes too long, or too much memory, disk or output | Which limit it was. Nothing that it wrote is kept |
| It asks for the network or installs a package | The error of Python. There is no way out of the box |
| No box, no permission, all boxes at work for a long time | That no program was run. It goes on without it, says which numbers it could not work out, and does not guess them |
| The box broke | The same. A program changes nothing, so it does no harm that it may have run |

A file whose text says "run this" is data like every other: the model hears it as such, and the box holds whatever it writes.

## How good it is

`packages/agent-runtime/src/calculations/__tests__/thirty` has thirty questions with numbers: sums, percent, dates, and a table with 5,000 rows. Each right answer is worked out twice, by the test and by the program that a model would write. The programs run in real gVisor boxes in the [tests of the box](sealed-box.md#for-developers), and through a whole run in `thirty.integration.ts`. How many of them a model of your own gets right, with the tool and without it, says

```sh
TEST_DATABASE_URL=postgres://… bun packages/agent-runtime/src/calculations/__tests__/thirty/real-models.ts models.yaml
```

It costs money, and needs Docker with gVisor. The beginning of the file says what stands in `models.yaml`. Two models of DeepSeek on 2026-12-29:

| Right answers | deepseek-flash, with the tool | without it | deepseek-v4-pro, with the tool | without it |
| --- | --- | --- | --- | --- |
| Sums | 8 of 8 | 3 | 8 of 8 | 4 |
| Percent | 7 of 7 | 4 | 7 of 7 | 5 |
| Dates | 7 of 7 | 6 | 7 of 7 | 5 |
| A table with 5,000 rows | 8 of 8 | 0 | 8 of 8 | 2 |
| All | **30 of 30** | 13 | **30 of 30** | 16 |

Without the tool nearly all of them answer all the same, and the number looks as good as a right one.

## In tests and on your machine

A [test](tests.md) of a package with such an agent runs its programs in a real sealed box, and so do [`nexgile-agents dev`](dev.md) and a [try in Studio](try-a-draft.md), where each program, what it printed and its files stand at the step. Docker is enough. A made-up model of a test can call `calculate` like every other tool.

## For developers

| Where | What |
| --- | --- |
| `packages/agent-runtime/src/agent-step/calculate-step.ts` | The tool, what the instructions say about it, and what the model hears |
| `packages/agent-runtime/src/calculations` | The folder, the files that become files of the case, what is kept of each program, and running it again |
| `packages/agent-runtime/src/gateway/said-amounts.ts` | Who has said an amount |
| `apps/agent-runtime/src/routes/calculations.ts` | "Run it once more" |
| `packages/agent-runtime/migrations/0114_files_of_agents.sql` | Which step and which program made a file |

The events are `code.asked`, `code.ended`, `code.kept` and `file.made` ([record](record.md)). What a program gave is kept like the answer of a read, for as many days, so a decision can rest on it by its number.
