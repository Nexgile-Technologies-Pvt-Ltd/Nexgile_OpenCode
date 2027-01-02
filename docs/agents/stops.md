# The stop switches

An operator can stop one run, one agent, one workflow, every run of one [release](releases.md), one tool, one connection, one model or a whole area, and who may use the server can stop everything. This page says what each of them does. The code is `packages/agent-runtime/src/stops`.

## Two forms

| Form | What happens |
| --- | --- |
| `pause` | Nothing new begins. A run waits at the place where it is, and goes on by itself when the stop is taken away |
| `end` | The same, and the runs that the stop covers are canceled, with the reason in their record. For this the stop has to name a run, a workflow, an agent, the area or the whole Runtime. A tool, a connection and a model can only be paused |

What a run has done in other systems until then stays there, and nobody does the rest of its work by itself: [a run that ends in the middle](#a-run-that-ends-in-the-middle).

An action that is at the business system when the stop comes is not cut off, because then nobody would know whether it happened. It comes to its end there, and is written down as done, failed or unknown. Nothing comes after it.

A stop holds from the moment its row is in the database. The Runtime asks for it **before each step, each call of a tool, each call of a model each page of a scan on which it looks for more than the printed words and each page that a run [waits for](files.md#a-long-scan)**, and keeps no answer. When the database does not answer, nothing begins: silence is never a yes.

## How to stop something

**Somebody with the role operator**, or an access key with this role:

| Request | Does |
| --- | --- |
| `GET /api/v1/areas/<area>/stops` | The stops that hold, those of the whole Runtime too: who set them, when and why, how many open runs each covers, and how many wait at it. `actions` counts the calls that were out at that moment: `running` is still there, and the others ended as `done`, `failed` or `unknown`. Every role may read it. Whoever has only roles that packages name gets the stops that hold a run of theirs, without the numbers |
| `POST /api/v1/areas/<area>/stops` with `{ "covers": "tool", "id": "book-refund", "form": "pause", "reason": "…" }` | Stops it from this moment on. `covers` is `run`, `agent`, `workflow`, `release`, `tool`, `connection`, `model` or `area` (without `id`) |
| `PUT /api/v1/areas/<area>/stops/<stop>/until` with `{ "until": "2027-01-10T06:00:00+01:00", "reason": "…" }` | A pause ends at another time than it said. `null`: it no longer ends by itself |
| `DELETE /api/v1/areas/<area>/stops/<stop>` with `{ "reason": "…" }` | Takes the stop away. With `"waiting": "today"`, what waits goes on [with the release of today](#cases-that-wait) |
| `GET /api/v1/areas/<area>/stops/would-end?covers=workflow&id=refund` | Before a stop of the form `end`: how many open runs it would end (`runs`), and how many of them have done something in other systems already (`begun`) |
| `GET /api/v1/areas/<area>/stops/<stop>/ended` | How many runs a stop of the form `end` has ended (`runs`), and how many of them have left something that nobody has seen to (`left`) |
| `GET /api/v1/areas/<area>/stops/<stop>/cases` | The [cases that wait](#cases-that-wait) at it, or with `?list=late` those whose time was over there |

A pause can have an end: `"until"` with the time and its zone, a year ahead at most. Then it ends by itself, and nobody has to come back for it. Without `until`, a stop holds until a person takes it away. What is known before can be [planned](#a-pause-that-is-planned).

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
bun run apps/agent-runtime/src/main.ts stops set --area finance --connection ledger --form pause --until 2027-01-10T06:00:00+01:00 --reason "The ledger is moved."
bun run apps/agent-runtime/src/main.ts stops list
bun run apps/agent-runtime/src/main.ts stops lift --stop <id> --reason "It is repaired."
```

Only this command stops the whole Runtime, and only it takes such a stop away. It can take away what a person has set. When no Runtime runs, the stop holds from the next start on, and that start ends the runs of a stop of the form `end`. It also says when nothing in the area has the name that you wrote, after the stop is set. Before a stop of the form `end` it says how many of the open runs have done something in other systems already, and `list` says of such a stop how many runs it has ended and how many of them have left something there. Without `--by`, the record has the name of the login on this machine. In a container everybody has the same login there, often only a number: say `--by`.

## A pause that is planned

Most systems are down at a time that somebody knows before: the ledger each Sunday from 2:00 to 6:00, the store system on the night of its new version. An operator plans a pause for it, in the Console on the page of the connection (**More**, then **Pauses and maintenance**), and for the whole area below the list of the agents. It begins and ends by itself.

| Request | Does |
| --- | --- |
| `GET /api/v1/areas/<area>/planned-pauses` | What is planned, the next one first, each with its next three times. `stopId` is the stop that holds because of it now. `stopUntil` is when that stop ends, which somebody can have changed. `endedEarly` says that it has begun and that somebody has ended it before its planned end. Every role may read it. Whoever has only roles that packages name gets the plans for the whole area |
| `POST /api/v1/areas/<area>/planned-pauses` with `{ "covers": "connection", "id": "ledger", "reason": "…" }` and one of `once` and `eachWeek` | Plans it. `covers` is `connection`, `tool`, `model`, `workflow`, `agent` or `area`. `allowsReserve` is as for a stop |
| `DELETE /api/v1/areas/<area>/planned-pauses/<plan>` with `{ "reason": "…" }` | Deletes the plan. When it holds at this moment, that is over too |

- `"once": { "from": "2027-01-10T20:00:00+01:00", "to": "2027-01-11T06:00:00+01:00" }` is one time of 31 days at most. It can begin in a year, and it can have begun already.
- `"eachWeek": { "days": [7], "from": "02:00", "to": "06:00" }` comes each week. The days are those on which it begins, 1 is Monday. An end that is not later than the beginning is on the next day. With `"weeks": ["last"]` it comes only on the last one of these days in a month, such as the last Sunday. `first` to `fourth` are there too, and several together.
- The times of each week are on the clock of the area. In the night in which the clock goes forward, a time that is not there is as much later. In the night in which it goes back, an hour is there twice: a pause begins with the first one and ends with the second one. When an administrator gives the area another time zone, the plans follow.
- An area has 200 plans at most.

While it holds, it is a stop like any other, with `until` and with the plan from which it comes:

- **A step of a workflow** that needs the system waits, and no attempt of its `retry` is used.
- **An agent in a run** waits for the end of a pause of its tool or connection too, when that comes before the deadline of the run. Its model is not told, and the record has no refusal. When the pause ends later than the run, or somebody takes its end away, the model hears that the system is paused, and until when.
- **In a [conversation](conversations.md)** a person sits before the answer. So the agent does not wait. It hears until when the system is paused, on the clock of the area, and says it.
- **New runs** are taken and wait. Checks and proofs of the connection are not made in this time, and what reads documents from it reads them afterwards. So nobody is called because of a system that is down as planned.
- The page of a run says for what it waits and until when, and so does `waitsFor` of a run.
- Somebody can change the end when the work takes longer, or take the pause away when it is done earlier. The plan does not begin again for this time. It comes again at its next one.

A program that was away at the beginning begins the pause when it is back, if it is not over yet, and one that was away at the end ends it then. No program has to be there for the end to count, but waiting runs go on only when one runs. Several programs begin the same time once.

A planned pause does not know whether the system is really there again. When it is not, the run finds out as on any other day: [a system that is away](gateway.md#when-a-system-is-away).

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

## Cases that wait

A stop does not hold the clock. The deadline of a run and those of its approvals count on, and a run whose time is over during a stop ends as `overdue`; the steps of its `on_failure` wait for the stop too. When an approval was over in the meantime, an operator lets the step go again, and people are asked anew.

So a stop that holds for some days needs somebody who looks at what waits. In the Console that is **Cases at a stop**, behind the number of cases on the page of the agents. It says since when each case waits, until when it has time, and with which release it began. Operators decide there, and no program does:

| Decision | What happens |
| --- | --- |
| Now, before the others | The stop holds these cases no longer. All others still wait. So ten can go first after a repair, before 300 follow. Another stop that covers them still holds them |
| They wait on, with their whole time again | Each goes on as a new run that waits at the same stop, and its deadline is counted from now on |
| Done by hand | They end as `canceled`, and the sentence of the person stands in each record. The agent does not do them a second time, and [nothing is left to do](#nothing-is-left-to-do-here) in them |
| Let them begin again | For those whose time was over: each begins again at the step at which it stood, as a new run with its whole time |

**With which release?** A run keeps [the release that it began with](releases.md). That is right for a pause of the ledger, and wrong when the agent was stopped because of a mistake: each case that waited would make the same mistake after the repair. So whoever lets cases go on, or takes the stop away, chooses:

- `same`: with the release that each began with. Nothing changes, and no new run is made.
- `today`: with the release that new runs take. Each case that began with an older one ends, and a new run takes over what its steps have done, as when somebody [repeats a run](repeat.md): what was done in other systems is not done again. It begins at the step at which the case waits. A case that began with the release of today already goes on as it is.

After `today` the stop is over for everything else at once. It goes on holding the cases that began before, each until its new run is there, which takes a moment. A case that cannot go on so, such as one whose workflow has other steps now, or one that works in the name of a person who has asked for what the old release does, **stays and waits for a person**, and the page of the agents says so until somebody has decided. It never goes on with the old release by itself. Something that did not answer, such as the object store, is tried again after some seconds, then after longer and longer, and every ten minutes in the end. A case for which the budget of the day has nothing left is tried again every ten minutes: its old run has ended, the new one is not there yet, and it stays in the list with the time of the next try. Whoever does it by hand meanwhile says so there.

- A workflow that [lets in only some at once](starts.md#limits-and-the-line) has a line behind the cases at the stop. `line` counts them, and when their time is over they stand in the list of the late ones too. After the stop each of them comes to its turn, with the release that was chosen.
- Messages in conversations wait too. They are counted apart, and nobody decides about them one by one: [Conversations](#conversations).
- The stop of the whole Runtime lets nothing pass: whoever may use the server has set it.
- Only an area with the part `flows` can let cases go on with another release, or begin again. To take the stop away, to let conversations go on with the release of today, and to say that somebody has done a case by hand, works in every area.

**Who hears of it?** A day before the time of the first case is over, all operators of the area get a notice in the inbox and by email, because whoever has set the stop can be away, and each day again while one of them ends within a day. It says how many, and leads to the page. A pause that ends by itself before that time tells nobody.

| Request | Does |
| --- | --- |
| `GET …/stops/<stop>/cases` | `counts`: how many wait, how many of them began with an older release, how many messages (`talks`), how many open conversations keep an older release (`oldTalks`), when the first one ends, and how many were late. `cases`: 50 on a page, with what somebody has said about each. Also of a stop that is over |
| `POST …/stops/<stop>/cases/go` with `{ "list": "waiting", "runs": ["…"], "release": "today", "passes": true, "reason": "…" }` | They go on. In place of `runs` (100 at most): `first` for the first ones of the list, or `all`. `passes: false`: they wait on with their whole time again |
| `POST …/stops/<stop>/cases/by-hand` with `{ "runs": ["…"], "reason": "…" }` | Somebody has done them by hand |
| `GET …/stops` | `over`: the stops that are taken away, and at which cases still wait. `stuck`: so many of them need a person |

### Conversations

A conversation keeps the release that it began with for some days ([`releaseDays`](conversations.md#which-version-answers)), so that an agent does not change its ways in the middle of it. After a repair that is wrong: the next question would be answered by the agent that somebody has stopped. So whoever takes the stop away for the release of `today` says it for the conversations too:

- **Open conversations** of what the stop covers go on with the release of today, from the next message on. What was said before stays as it is, and the agent reads it as before. Which conversations: those of the stopped agent, of an agent of the stopped workflow or release, or of the whole area. At a stop of a tool, a connection or a model, only those with a message that waits there: the others have met nothing that was wrong.
- **A message that waits** is answered by the release of today. Its run ends as `canceled` and says why, and a new one stands in its place under the same message, with the files that came with it. The person does not write again, and sees one answer.
- **When something was done for a message already**, such as a booking, a question to a person or a sheet, nobody asks a second time what was asked once: it goes on with the release with which it began, and the next message goes to the release of today.
- **When a budget is used up**, the message waits on, and is tried again with the next round.
- A message that the person takes back meanwhile, and a conversation that somebody deletes, stay over.

With `same`, or when a pause ends by itself, nothing changes: each conversation keeps its release. Only when **the release itself** was stopped, no conversation goes on with it: a new message takes the release of today as long as that stop holds.

### A task of another platform

An agent of another platform can have given yours a case or a message [over A2A](asked-by-others.md). When that goes on as a new run, whoever asked has canceled nothing. So **their task keeps its number**: it says that it is at work until the new run is over, and then how that ended. It is the same for an open line, for an address that is called back, for a list, and when they cancel it. Two ends they do hear: of a case that [somebody did by hand](#cases-that-wait), that it was canceled and why, and of one whose time was over, that it failed. That one does not come back for them when you let it begin again, because their program may have done something else since.

### A program that waits for the end

A program of yours can have begun the case [over the REST API](programs.md), or an agent of somebody else with [a tool](ready-code.md). It has the number of the run that ended, and would do the work a second time if it heard that it was canceled. So its number leads to the new run, in each way in which it can wait: [when the work goes on as a new run](programs.md#when-the-work-goes-on-as-a-new-run).

### Who hears of it before

A person who writes to a stopped agent would wait for an answer that does not come today. So they hear it before they write:

- **An employee** reads "Stopped for now" at the agent in the list, and above the field of a conversation that the work on a message begins when the agent goes on, with the day and the time if the stop has an end. They can write all the same. At a stop of the form `end` the page says that a message ends at once.
- **Whoever opens a form** to begin a workflow reads the same above the form, also when only an agent of the workflow is stopped.
- **A visitor** of an agent on a website reads that it is not there at the moment, because of [the switch of the area or a stop](public-agents.md).

The routes say it as `stopped` with `form`, `since` and `until`: `GET …/chat-agents` for each agent, and `GET …/starts/<start>/form`. The reason and who has set the stop are for operators, so they do not stand there.

A stop of a tool, a connection or a model is not said before: an agent can answer without the tool, and another model can take the turn. When a message waits because of one, the conversation says so after it was sent.

How to live with a stop from the first day to the last one: [when an agent gets worse](guide/when-an-agent-gets-worse.md#operator-while-the-agent-is-stopped).

## A run that ends in the middle

A run that fails, that is ended, or whose time is over has often done a part of its work: the credit note is booked, and the letter to the customer was never sent. Nothing of it is taken back by itself, because nobody but a person knows whether the booking was right.

**Before somebody ends it.** The window **Stop** says it when somebody chooses **End the open runs**: of one run, what it has done in other systems, and of a workflow, a release or the area, how many of its open runs have done something. Of an agent nobody knows before in which runs somebody will ask it, so the window says only that such things stay. It can be stopped all the same, also when this cannot be read. **Pause** ends nothing.

**Afterwards.** The page of the run has the card **What stands in other systems**, for everybody who may read the run:

| Part | Says |
| --- | --- |
| What it did | Each action that happened, or of which nobody knows whether it happened, the last one first: in this order somebody takes it back. Also those of the runs that it has started and of the one that it repeats. What was taken back says by whom and when |
| **Take it back …** | For an operator, where [the package names a way](gateway.md#taking-an-action-back) |
| What it did not do any more | The steps that change something in another system and were broken off, failed, or never begun. Where it depends on a decision that was not made, the page says "if it was needed at all" |

Operators and auditors also see with which values: the number of the invoice, for example. When the release cannot be read, or the data of the case is deleted, the page says that nobody can tell what is missing. What an agent did on the workbench or on a computer is not in this list: the pages of these two show it. Of an action from before the update that brought this card, it is not known that the run itself took another one back with it, so both stand in the list.

**Many at once.** The page **Problems** says how many runs of the last 90 days have left something, and beside a stop that has ended runs stands how many of these have. Both lead to the list of the runs with the filter **Runs with: Something left behind in other systems**. It finds runs that failed, were ended or became overdue, of which something stands outside or may, that no other run goes on with, and of which nobody has said that nothing is left to do. **Something done in other systems, and still open** finds those that somebody would leave half done by ending them now.

### Nothing is left to do here

Somebody has called the customer and sent the letter by hand, or nobody needs it any more. An operator says so on the page of the run, or for up to 100 chosen runs in the list, and writes why. Then

- the name, the time and the reason stand on the page and in the record of the run (`run.settled`),
- the filter, the number beside the stop and the page **Problems** leave it out,
- no step of it is [tried again](engine.md#for-the-operator), also not together with others, because what was done by hand would come twice. Somebody can still [repeat it](repeat.md), and is warned first.

It changes nothing in other systems and deletes nothing. It can be said once, of a run that ended in the middle and with which no other one goes on, and only by a person, not with an access key. Where two people press at the same time, one to settle it and one to let it go again, only one of both happens, and the other one is told.

| Request | Does |
| --- | --- |
| `GET /api/v1/areas/<area>/runs/<run>/left` | What it did (`actions`, with `numbers` of all of them), what it did not do any more (`notDone`, or `null` when nobody can tell), the run that goes on with it (`goesOn`), and `settled` |
| `POST /api/v1/areas/<area>/runs/settled` with `{ "runs": ["…"], "reason": "…" }` | Nothing is left to do in them. `outcome` of each: `settled`, `open`, `done`, `goes_on`, `data_deleted`, `no_such_run` or `not_tried`. Send the same again when no answer came: nothing is written twice |
| `GET /api/v1/areas/<area>/runs?with=facts&has=left` | The runs that have left something. `has=half_done`: open ones that have done something. `search=<stop>`: those that a stop has ended or holds |

A program of another company that asked an agent and [breaks off its task](asked-by-others.md#a-task) gets a sentence about it, without what it was.

## A key that was revoked

When nobody trusts a [release](releases.md#when-a-key-is-revoked) any more, the program sets a stop for its open runs itself, with the author `server:settings`, and all operators of the area get an email at once. It is a stop like any other: take it away and the runs go on, or end them. A run that had failed before stops in the same way when somebody lets its step try again.

## Approvals and questions

Somebody who says yes to an action of something that is stopped (its run, its workflow, its tool or the area) gets the reason of the stop, and until when it holds if it has an end, and can say yes when it is over. An operator who takes an action back is held back only by a stop of the tool, its connection or the area, because taking back is often what the stop is for. A no, and the answer to a question, are taken at any time, because they change nothing outside. A yes that was given before stays good; the action waits.

## What the record says

- In the record of a run: `run.stopped` with the form, the person and the reason, when the run comes to the stop, and `run.continued` when it goes on, with who took the stop away and why. A run that never came to the stop has neither.
- In the record of the area: `stop.set` and `stop.lifted`, with who and why. A stop of the whole Runtime is in the record of every area.
- For a pause with an end: `until` stands in `stop.set` and in `run.stopped`, and `stop.until_changed` says who changed it and why. What ends by itself is ended by `system`.
- For [cases that wait](#cases-that-wait): `stop.cases_go_on` with how many, whether they pass, with which release and why, `stop.cases_by_hand` with how many and what was done, and `waiting: today` in `stop.lifted`. The record of a case that goes on as a new run has `run.repeated`, and so has the new one.
- For a run that ended in the middle: `run.settled` with who says that [nothing is left to do there](#nothing-is-left-to-do-here), and why.
- For a plan: `stop.planned` and `stop.plan_deleted` with who and why, and `stop.plan_over` when the last time of a plan is over.
- A run that waits at a stop has the state `paused`.

A run that waits until somebody has read [what came for its case](came-again.md) has such a stop too, with the author `server:came-again`. It ends when somebody has read it.

A stop of one run ends itself when the run is over, and a stop of a release whose key was revoked when all its runs are.

## A stop that somebody forgot

After 24 hours, who set the stop gets an email, once. When that person is no operator any more, or the stop came from the server, all operators of the area get it. For a stop that was set with an access key, it goes to the person who made the key. The email names no run and no reason, only the page where stops are taken away. The stop itself stays: only a person takes it away. Nobody is reminded of a pause that ends by itself. Of [cases whose time ends](#cases-that-wait) at a stop, the operators hear apart from this.

## For developers

```ts
import { StopKeeper, StopSwitches, StoredStops } from '@nexgile/agent-runtime/stops'
```

- `StoredStops.covering(question, place)` answers whether something may begin. With a place it also writes down that the run waits there (`stopped_runs`) and that it goes on. Whoever gets a stop back waits with `untilContinued` and asks again with `again: true`.
- `StopSwitches` sets a stop, takes it away and lists them. After it is set, the route and the command ask `coveredBy` whether something has its name.
- `PausePlans` adds, lists and deletes plans, and `planned-times.ts` works out when they begin and end. `PauseKeeper` begins and ends the pauses.
- `StopKeeper` runs in every program and lets the `PauseKeeper` look too: it cancels runs under a stop of the form `end`, tells waiting runs that their stop is over, and sends the reminder. That nothing new begins does not depend on it. It is woken when this program changes a stop, and looks every 2 seconds for those of other programs.
- `HeldCases` lists the cases at a stop and takes what people say about them. What it cannot do at once, it writes into `held_runs`, and the `StopKeeper` carries it out (`round`, `Repeats.takeOver`): it ends the run, and begins the new one in the transaction that closes the row. A program that is killed in between leaves the row open, and the next one begins the new run. So no case is there twice, and none is lost. `stops.old_releases` says that a stop is taken away and holds only what began with an older release.
- Each place of a run waits for a signal of its own (`continueSignal`), because two branches of a run cannot wait for the same one. A place that nobody has told looks again by itself after 10 minutes.

| Tests in `src/stops/__tests__` | What they show |
| --- | --- |
| `covering.test.ts` | Which stop counts, without a database |
| `named.test.ts` | Whether a name is there, and what is offered in place of a wrong one |
| `stored-stops.integration.ts` | Setting, taking away, the list, the record, and that a database that is away allows nothing |
| `stopped-runs.integration.ts` | Runs on the real engine: every kind of stop, two at once, a restart in the middle, deadlines, approvals, agents |
| `fifty-runs.integration.ts` | 50 runs with the real gateway, ledger and connector against the log of the made-up finance system: a pause, an end, one tool of an agent, and a database that goes away directly before the call |
| `keeper.integration.ts` | The engine or the database away, hundreds of runs, the reminder |
| `planned-times.test.ts` | When plans begin and end, also each minute of two years in four zones, with both changes of the clocks |
| `plans.integration.ts` | Plans from their first to their last time: several programs, a program that was away, another end, another time zone, runs that wait and go on |

`apps/agent-runtime/src/__tests__/stop-for-days.integration.ts` plays a stop of several days with a real Runtime: cases that go first, cases by hand, late ones, a repair in the middle, cases that do not fit any more. `stop-for-days-talks.integration.ts` does the same with conversations, and `stop-for-days-killed.integration.ts` kills the program again and again while cases and messages go on with the repaired release.

`apps/agent-runtime/src/__tests__/killed.integration.ts` kills the whole program before a planned pause begins and before it ends.
