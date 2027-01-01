# The stop switches

An operator can stop one run, one agent, one workflow, every run of one [release](releases.md), one tool, one connection, one model or a whole area, and who may use the server can stop everything. This page says what each of them does. The code is `packages/agent-runtime/src/stops`.

## Two forms

| Form | What happens |
| --- | --- |
| `pause` | Nothing new begins. A run waits at the place where it is, and goes on by itself when the stop is taken away |
| `end` | The same, and the runs that the stop covers are canceled, with the reason in their record. For this the stop has to name a run, a workflow, an agent, the area or the whole Runtime. A tool, a connection and a model can only be paused |

An action that is at the business system when the stop comes is not cut off, because then nobody would know whether it happened. It comes to its end there, and is written down as done, failed or unknown. Nothing comes after it.

A stop holds from the moment its row is in the database. The Runtime asks for it **before each step, each call of a tool, each call of a model each page of a scan on which it looks for more than the printed words and each page that a run [waits for](files.md#a-long-scan)**, and keeps no answer. When the database does not answer, nothing begins: silence is never a yes.

## How to stop something

**Somebody with the role operator**, or an access key with this role:

| Request | Does |
| --- | --- |
| `GET /api/v1/areas/<area>/stops` | The stops that hold, those of the whole Runtime too: who set them, when and why, how many open runs each covers, and how many wait at it. `actions` counts the calls that were out at that moment: `running` is still there, and the others ended as `done`, `failed` or `unknown`. Every role may read it. Whoever has only roles that packages name gets the stops that hold a run of theirs, without the numbers |
| `POST /api/v1/areas/<area>/stops` with `{ "covers": "tool", "id": "book-refund", "form": "pause", "reason": "…" }` | Stops it from this moment on. `covers` is `run`, `agent`, `workflow`, `release`, `tool`, `connection`, `model` or `area` (without `id`) |
| `DELETE /api/v1/areas/<area>/stops/<stop>` with `{ "reason": "…" }` | Takes the stop away |

The same person who asks twice for the same stop gets the first one again.

The answer also says whether the stop holds something, because a letter too much would be a stop that stops nothing:

| Field | Says |
| --- | --- |
| `covered` | `true`: something in the area has this name now. `false`: nothing has it. The stop is set all the same, because it may be meant for what comes with the next release, and holds from then on. `null`: nobody could look at everything within three seconds, for example because the object store was away |
| `message` | What to tell whoever set it, when `covered` is not `true` |
| `didYouMean` | What is there and has a name like it: `{ "covers": "agent", "id": "letter-reader" }` for `refund/letter-reader` |

The names are those of the packages that new runs take or that an open run has, of the connections of the area, and of the models in its settings. `covered: true` says that the name is there, not that something is at work.

**Whoever may use the server**, also when the sign-in service, Studio, a model or the Runtime itself is down. The command needs the settings and the database and nothing else:

```sh
bun run apps/agent-runtime/src/main.ts stops set --everything --form end --reason "An attack." --by "Otto from IT"
bun run apps/agent-runtime/src/main.ts stops set --area finance --tool book-refund --form pause --reason "Odd amounts."
bun run apps/agent-runtime/src/main.ts stops list
bun run apps/agent-runtime/src/main.ts stops lift --stop <id> --reason "It is repaired."
```

Only this command stops the whole Runtime, and only it takes such a stop away. It can take away what a person has set. When no Runtime runs, the stop holds from the next start on, and that start ends the runs of a stop of the form `end`. It also says when nothing in the area has the name that you wrote, after the stop is set. Without `--by`, the record has the name of the login on this machine. In a container everybody has the same login there, often only a number: say `--by`.

## What each one covers

| Stop of | Covers |
| --- | --- |
| a run | The run, and the runs that its steps have started |
| a workflow | Every run of it, the runs inside them, and those that start later |
| a release | Every run that began with it, and the runs inside them. Runs of another version of the package go on. The id is the one that the list of releases shows |
| an agent | Its steps. Steps of others in the same run go on |
| a tool, a connection | Steps that use it wait. For an agent it is a refusal that it reads, because it may go on without the tool. An action in another system that [rests on data](observations.md) from it is held back too, because the data cannot be read again |
| a model | Calls of this model wait. With `allowsReserve`, the [reserve model](models.md) answers in its place, if the role has one. Of a model of the [search by meaning](search.md) nobody waits for an answer: questions are compared by their words and the first order stays, and only new documents and memories wait until they are read |
| the area | Every run of the area, and the work in the background: nothing is read, measured or looked at anew. No page of a website is asked for any more, also one that waited for its turn already. What people press still works as far as nothing has to leave the Runtime for it, and a test of a connection goes to its system, because somebody wants to see whether it answers |
| the whole Runtime | Every run of every area. Only the command on the server does this |

- An agent does not hear that its run is stopped. Its calls wait, so the stop costs nothing and does not change what it does.
- A stop of a connection holds by the name that packages use, and by the name of the area when an agent has [an account of its own](identities.md#an-account-of-its-own) there.
- A stop of an area also ends [what is tried to improve an agent](improve.md) with its work, or in it.
- The Runtime itself sets a pause, by `server:identities`, when nobody [answers for an agent](identities.md) any more. It takes it away when that is repaired.
- It also pauses one run, by `server:rounds`, when that run would be one too many [in a row about the same thing](starts.md#runs-in-a-row): two programs answer each other, or a workflow begins itself. An operator takes this stop away or cancels the run.
- Ids of workflows, agents and tools are those of the packages. When two packages of an area use the same id, the stop covers both.
- **Several stops** hold side by side, and each has to be taken away. `end` counts before `pause`. The reserve model answers only when every stop that covers the model allows it.
- **New runs** are taken during a stop, and wait before their first step. So no event from outside is lost.

## A call that is out

What a business system has received already is not called back. The Runtime reads its answer and writes it into the record, and the run waits after that. When the answer is lost, the call is not sent again while the stop holds: the Runtime looks into the business system whether it happened, as [gateway.md](gateway.md#the-same-work-is-done-once) says. So each action that was on its way ends as `done`, `failed` or `unknown`.

With 50 runs at work on one machine, the last payment reached the made-up finance system 14 to 91 ms after the moment of the stop (`fifty-runs.integration.ts` prints it).

## A call of a model

A pause waits for the answer of the model, keeps it, and holds what comes after it. A stop of the form `end`, and everybody else who cancels a run, breaks the call off: nobody needs the answer any more, and each word more costs money. The vendor is paid for what it did until then, so the call stands in the record all the same:

- The event `model.called` has the failure `canceled`, the model, the time of the call, its first word, and the tokens that the vendor has told. Most vendors count at the end of an answer. Then the Runtime counts the question and the words that had come by their length, and the event says that this is an estimate.
- Its cost counts once: for the run, for its step, for the [budgets](budgets.md) and for the [reports](usage.md).
- It stands before the end of the run. `run.finished` stays the last event, and has the sum with this call.
- A call that had not gone out yet has no line.

The run ends as fast as before. The end waits for the word of the program that makes the call, which takes some milliseconds, also when that is another program than the one that cancels. When that program does not live any more, or says nothing for two seconds, nobody knows what the call has used: it counts with the most that it can have cost, and its time was not measured.

A call that the time of its own step ends (`timeout` of an agent) is written down in the same way. When a program stops in the middle of a call and the run goes on, the model [is asked again](agent-step.md#limits), and that call is the one in the record.

For this the Runtime keeps each call while it is on its way in the table `calls_at_work`, from just before the request until its event is written, in the transaction of the event. What is there when a run ends is written down by the end of the run (`packages/agent-runtime/src/runs/journal.ts`).

## Time goes on

A stop does not hold the clock. The deadline of a run and those of its approvals count on, and a run whose time is over during a stop ends as `overdue`; the steps of its `on_failure` wait for the stop too. When an approval was over in the meantime, an operator lets the step go again, and people are asked anew.

## A key that was revoked

When nobody trusts a [release](releases.md#when-a-key-is-revoked) any more, the program sets a stop for its open runs itself, with the author `server:settings`, and all operators of the area get an email at once. It is a stop like any other: take it away and the runs go on, or end them. A run that had failed before stops in the same way when somebody lets its step try again.

## Approvals and questions

Somebody who says yes to an action of something that is stopped (its run, its workflow, its tool or the area) gets the reason of the stop, and can say yes when it is over. An operator who takes an action back is held back only by a stop of the tool, its connection or the area, because taking back is often what the stop is for. A no, and the answer to a question, are taken at any time, because they change nothing outside. A yes that was given before stays good; the action waits.

## What the record says

- In the record of a run: `run.stopped` with the form, the person and the reason, when the run comes to the stop, and `run.continued` when it goes on, with who took the stop away and why. A run that never came to the stop has neither.
- In the record of the area: `stop.set` and `stop.lifted`, with who and why. A stop of the whole Runtime is in the record of every area.
- A run that waits at a stop has the state `paused`.

A stop of one run ends itself when the run is over, and a stop of a release whose key was revoked when all its runs are.

## A stop that somebody forgot

After 24 hours, who set the stop gets an email, once. When that person is no operator any more, or the stop came from the server, all operators of the area get it. For a stop that was set with an access key, it goes to the person who made the key. The email names no run and no reason, only the page where stops are taken away. The stop itself stays: only a person takes it away.

## For developers

```ts
import { StopKeeper, StopSwitches, StoredStops } from '@nexgile/agent-runtime/stops'
```

- `StoredStops.covering(question, place)` answers whether something may begin. With a place it also writes down that the run waits there (`stopped_runs`) and that it goes on. Whoever gets a stop back waits with `untilContinued` and asks again with `again: true`.
- `StopSwitches` sets a stop, takes it away and lists them. After it is set, the route and the command ask `coveredBy` whether something has its name.
- `StopKeeper` runs in every program: it cancels runs under a stop of the form `end`, tells waiting runs that their stop is over, and sends the reminder. That nothing new begins does not depend on it. It is woken when this program changes a stop, and looks every 2 seconds for those of other programs.
- Each place of a run waits for a signal of its own (`continueSignal`), because two branches of a run cannot wait for the same one. A place that nobody has told looks again by itself after 10 minutes.

| Tests in `src/stops/__tests__` | What they show |
| --- | --- |
| `covering.test.ts` | Which stop counts, without a database |
| `named.test.ts` | Whether a name is there, and what is offered in place of a wrong one |
| `stored-stops.integration.ts` | Setting, taking away, the list, the record, and that a database that is away allows nothing |
| `stopped-runs.integration.ts` | Runs on the real engine: every kind of stop, two at once, a restart in the middle, deadlines, approvals, agents |
| `fifty-runs.integration.ts` | 50 runs with the real gateway, ledger and connector against the log of the made-up finance system: a pause, an end, one tool of an agent, and a database that goes away directly before the call |
| `keeper.integration.ts` | The engine or the database away, hundreds of runs, the reminder |
