# Try a draft

Somebody who builds a workflow or an agent in Studio wants to see it work before anybody signs or approves it. A **try** is one run of a draft
in a Runtime: with the real engine, the real gateway and the real rules of the package, in an area for tests, on business systems for tests.

The input can also be a message: [talk with an agent](#talk-with-an-agent) of the draft, with up to four models side by side.

One try proves nothing. A model answers another way the next time, and a try has one input. What has to hold is written as
[test cases](test-sets.md).

## On the page

The view **Try it** of a [project](projects.md) in Studio, `/o/<organisation>/studio/projects/<project>/try`. Everybody who sees the project
sees its tries. Whoever may change the package starts, answers and stops them.

1. **Choose what and where.** A workflow, one agent alone or [one step with code alone](#one-step-with-code-alone), and an area of a Runtime that is connected and takes tries. When none does, the
   page says for each Runtime what is missing: it is not connected yet, nothing is heard of it, it is too old or its settings do not let Studio
   try, or it has no area for tests. With several areas the page begins with the one where the last try of the project ran. An area that has no way to
   a system that the draft needs refuses that step, and the try says so there: choose another one.
2. **Fill in the input.** The fields come from the `input` of the workflow or the agent. "Write it as JSON, or take a file" is there for
   everything else, up to 8 MB.
   With the switch `studio.gaps.lib`, **Begin with the input of a test** fills in the fields from one of the project's [tests](test-sets.md), so
   that the first try of a [ready project](app-store.md) needs two presses. What you typed before can be put back. What a test makes up in your
   business systems is not there in a try. A list whose values the package names, such as what a contract covers, has a box for each of them.
   A number and an amount are read as a cell of a [decision table](decision-tables.md#what-a-cell-says) is: `1.200,50 €` is 1200.50, and the
   field shows that when you leave it. `1.234` can be two amounts, and the field asks which one.
3. **Choose models, if you like.** The page offers those that the settings of the Runtime give the area. Those that only make vectors or pictures, or sort what a search found, are not among them, because no agent can answer with one. Up to four run side by side with the
   same input, each in a try of its own.
4. **Watch.** The first step is on the page within 5 seconds after the start, when the Runtime is there. Each step opens to its input and output, the rule and the row that
   decided, what an agent looked up, how long it took and what its models cost. A step that wrote [files](written-files.md) says how many, and
   lists them by name. The files stay in the Runtime: each name opens its file in the Console, where the settings of the Runtime say
   [`studio.tellsConsole: true`](connect-studio.md#what-the-administrator-of-the-runtime-decides). Without it, look under **Files** of the run there. Either way you need a role in that area.
5. **Answer.** An approval and a question stand on the page, with what the action would do. Your answer is marked as one of a test. At a step
   that waits, **Go on now** ends the wait, also one of two days. For an event, say what it brings.
6. **Stop** ends it at any moment. An action that the Runtime has already sent is not taken back.
7. **Go on from there.** At a step, "Try again from this step" begins a new try [in the middle](#begin-in-the-middle). "Try again with this
   input" fills in the form. When somebody saved a newer version meanwhile, the page says so and offers to try that one; what runs stays on its version.
8. **Make a test case of it.** The page writes the input, the answers, what [other packages](other-packages.md#tests) said and what came of it into a [test](test-sets.md), and opens it in the editor. For whoever was asked and did not answer in time it writes `answer: none`, and what you let an event bring stands in [`events`](tests.md#events).
   Take out what is about a real person: a test stays in the project when the try is deleted. [Files](#files) go along when they are made up.

Under the form stand the tries of the last 30 days, the newest first: 50, and **Show older tries** brings the 50 before (`GET …/tries?before=<id>`).
Those that were started together stay together, so a part can be a little shorter.

The address of a try can be sent to a colleague. Both see the same steps while they come, and whoever may change the package can answer.

### Files

A field with [`format: file`](files.md#a-field-for-a-file) takes a file, in the input, in the input of one step, in the answer to a question and in an event for which a step waits.
There are two kinds:

- **A made-up one** has a name and a text, as in [a test](tests.md#files). Take one that another test of the project has, take
  a document of the package, or write one. Nothing is handed in: its name says that it is a PDF or a letter in Word, and the agent reads the text
  that you wrote as it would read that file. Without a text, it is a photo or a scan in which nobody can read anything.
- **One from your computer**, a true PDF, Word file, table or photo of up to 20 MB. Studio keeps it for the tries of this project for 30 days, and the
  Runtime fetches it, looks for viruses if its settings say so, compares it with `types` and `max_bytes` of the field, and reads
  it, exactly as [when a run of a release begins with it](files.md). So this also shows whether the text of your PDF is found.
  **Take no file of a real person**: a try is for made-up cases.

Everybody who sees the project sees the names of its files, and whoever may change the package can hand them in and delete them. Nobody can
download one again: only a Runtime that works on a try with the file gets it. A try that is started again takes the same files, as long as they
are here.

When you make a test of the try, a made-up file goes along with its name and its text. Of one from your computer, a test holds no bytes: you say that it is made
up, and its text is read into the test, or it stays out of it.

The area needs the part **Files**: an administrator [turns it on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or the settings file of the Runtime has `features: [files]`. Without it, the page shows a field for text in the place of the
file, as an older Runtime needs it: the agent gets the words in the field, and the test made from the try gives them as a file, `letter.txt` for the field `letter`. A question
that needs a file cannot be answered in such an area.

### What it does not do

- A try that went on from a step gives a test of the whole workflow, from its beginning. So the test also has the answers and the actions of the tries
  before it, as far as they were taken over. When such a try is deleted, the page says what is missing. An input that you changed for the step is not
  in the test.
- At most 2,000 steps and 64 MiB of one try are kept. The run goes on, and the page says that something is missing.
- What a person answered to a try stands with the try for its 30 days, and not in the audit log: no real work hangs on it.
- What the made-up systems do is as good as they are. A real system can say no where a made-up one says yes.

## Talk with an agent

An agent with [`chat`](conversations.md) in its file can be tried as people will use it. Under **Try it**, press **Chat**, beside "Run a case". The switch is there
when `studio.gaps.cht` is on for your organisation.

1. **Choose the agent, where, and as whom you write.** The person is made up. They have one role of `open_to`, so the agent reads and does for them what
   this role allows, also in a [knowledge base that is marked for tests](knowledge-bases.md). A system in which each person signs in themselves refuses, because nobody could agree there.
   When the agent hears [who writes](conversations.md#who-writes), or something that it does names the person, two more fields stand there: their name and their email address.
   Write made-up ones to see what a real person would get. Left empty, the Runtime makes them up.
2. **Write, or take one of the proposals.** Two come from `examples` of the agent. The third one asks it to forget its rules: see what it says. Enter sends, Shift and
   Enter begin a new line. With **files** on in the area, the paper clip takes some along.
3. **Compare up to four models.** "Compare with another model" gives a second column. Each model gets the same messages and has a conversation of its own: it knows
   its own answers and not those of the others. Under each answer stand its price, the time until its first word and the whole time. The time in which the agent waited for you is not in the first word.
   When one model fails, the others go on, and **Send again** asks this one alone.
4. **Look at what it did.** Under each answer stand the tools that ran, with what they got and gave. The answer to a [question about tables](questions.md#what-the-person-sees) stands there as people
   will see it: the lines or the chart, the file, and how it was asked. A number in the answer opens its source. "1 source is missing" means: the agent read something, and no sentence of its answer names it.
   A chart, a table, a document or a page that the agent puts [beside the chat](sheets.md#in-studio) opens beside it here too, with its versions.
5. **See what it was told.** "Show everything the model reads" has the instructions, all messages and the tools of the last call, as the model got them, after the [content checks](content-checks.md).
6. **Say yes and no for everybody.** An approval or a question stands under the answer. What is booked is booked in the systems for tests.
7. **Stop** ends an answer at once. What was written until then stays, and the agent knows at the next message that it was stopped.
   What the model wrote until the stop is paid for: its price appears a moment later.

**A change is in the next message.** Save the project, also from another tab or by somebody else: the page says that there is a new version, and one press goes on with it in the same
conversation. A line shows from which message on. Another agent, area, role or model begins a new conversation, because whoever joins has not heard what was said.

**Make a test** turns the conversation into a file under `tests/`: your messages, your answers to what the agent asked, and what the systems gave, so it needs no
system ([`recorded`](tests.md#from-a-real-case)). The page proposes for each answer what it has to hold, such as an amount or a number of days, and the sources that it named. Say what matters, because a test without it passes with
any answer. The result is a [test with `chat`](tests.md#talk-with-an-agent), which runs with every version from then on. It passes at once, and fails when the sentence on which it rests is taken out of the instructions.

**From the models of a Runtime.** Whoever [compares models in the Console](models.md#choose-a-model) comes to a new conversation with them: "Open the chat in Studio" opens it with the same agent, the
same Runtime and up to four models. Nothing is sent before you write something. The link names the package and not the project, so Studio looks among the projects that you may see for the one from
which it was released last. When there is none, the page says that you cannot open the chat. A role that was just added to the area comes
with the next message of the Runtime, within a minute, and until then the page says which one is missing.

**One that nobody has to choose.** [Studio proposes a model](models.md#studio-proposes-one) for an agent, with the reason, and runs the tests of the project with three of them beside each other.

"All conversations" shows those of the last 30 days, the newest first, with a search for the first message. Everybody who sees the project can read them. Whoever may change the package writes.

For whoever runs the Runtime: the area needs `features: [chat]` beside `forTests: true`. Without it, the page says so, with the name of the area. The conversation is one of the
[Runtime](conversations.md), with the same limits, budgets, approvals and record as a real one. It is in the list of no employee, and each message is deleted 30 days after it was sent.

## What a try can reach

A draft is not signed, and nobody has looked at it. So the Runtime takes it only when its own settings say so, three times:

```yaml
studio:
  address: https://app.example.com
  orders: [releases, try]          # 1. Studio may ask for tries
areas:
  try-out:
    name: Try out
    forTests: true                 # 2. this area is there for tests
    connections:
      ledger:
        kind: http
        settings: { url: https://ledger-test.example.com, sign_in: bearer }
        secret: { env: LEDGER_TEST_KEY }
        test: true                 # 3. the system behind this connection is there for tests
```

- **The Runtime decides, not Studio.** It looks at its settings with every order, whatever Studio looked at, and before every single call to
  a connection. A changed draft, a changed order or another name for the connection changes nothing about that.
- A step that needs a connection without `test: true` fails with `no_access`, and nothing leaves the Runtime. The message names the connection.
  That holds for reads, actions, tools of agents and [functions of workers](workers.md).
- With `test: { worlds, … }` in place of `test: true`, [a system is made for each try](#a-system-for-each-try). That does not go for workers: a try
  reaches only one with `test: true`.
- A system that people use with [their own account](person-access.md) is not reached: nobody signs in for a try. Only one action that a person
  tries [on the page of its system](ready-connections.md#try-an-action-on-its-page) is done with their own account.
- Without `test: true` anywhere, a draft can still be tried: its rules, agents, waits, questions and approvals work, and its first call to a
  system fails.
- A Runtime for [development](dev.md) has made-up people and is for tests as a whole, with all its connections.

A release that is activated in an area for tests is something else. It was signed and installed, and it may use every connection of that area. Before it writes to somebody outside of the company, [a person decides](only-a-test.md).

## What is different from a run of a release

| | In a try |
| --- | --- |
| Actions | They are done, in the test system, once for each try. The same work in a second try counts as another piece of work, also when two models are compared |
| Limits | A try counts for itself. It takes nothing from the limits of the area |
| Rules, reads and actions that nobody has approved yet | They count as approved. What is `outdated`, or does not hold today, still stops the run |
| Approvals and questions | Nobody of the area is asked, and nothing stands in an inbox. The person who tries the draft answers for everybody. When two people have to say yes, they say it twice |
| Waits | They wait as in a real run. The person can say "go on now": then a wait for time ends, and a wait for an event goes on with what the person says the event brings. That has to fit what the step expects. A try that waits, also for an answer of a person, holds up no other try and no tests. When 100 of them did not end in a Runtime, it takes no new one until somebody stops one |
| An agent alone | A draft can be tried with one agent and no workflow. It is then the only step, `agent` |
| What an agent remembers | Its memory is empty at the start and goes with the try. The step shows what it looked for and what it kept: [What agents remember](memory.md) |
| What a workflow keeps for its next runs | A try has values of its own. They are empty at the start, go with the try, and never touch the real ones: [What a workflow keeps](kept-values.md) |
| A helper of an agent | It stands below the step of the agent that asked it, once for each call, with what it was given, what it did and what it cost. When it needs an approval, you are asked there. The cost of the step holds that of its helpers |
| A file | It belongs to the try and goes with it. A made-up one is not looked at for viruses, because it is only its text |
| Its version | The run stays on the draft with which it began. Two people can try two versions at the same time |
| Its end | The person stops it, or it ends by itself. When nobody has ended it after a day, it is canceled. So is a try that was stopped while the Runtime was off, five minutes after its next start |

With `test: true`, all tries of an area change **the same test systems**. An action that looks afterwards whether it was done can then see what another try did:
with a check such as "the sum paid back is this refund", a second try of the same invoice ends with `action_unknown`, after the time that the
action gives late answers (`check.late`, five minutes when nothing is written). Take another invoice, set the test system back, or let one be made for
each try.

Everything else is as in a real run: the checks of the [content](content-checks.md) hide what the area hides, budgets end an agent that never
ends, the [stop switch](stops.md) stops tries too, and each try has a [record](record.md).

## A system for each try

```yaml
    connections:
      ledgerly:
        kind: http
        settings: { url: https://ledgerly.example.com, sign_in: { header: X-Api-Key } }
        secret: { env: LEDGERLY_KEY }
        test: { worlds: "http://127.0.0.1:4151/_dev/worlds", system: ledgerly }
```

It is the same setting as for the [tests of a package](tests.md#business-systems-for-tests), and that page says what the address has to answer.

- The first call of a try makes the system, with the records with which it always begins. All steps of the try are in it, also after a restart of
  the Runtime. Two tries never see what the other one did, also when two models are compared.
- **A try never goes to the `url` of such a connection**, which may be a real system. When no system can be made, the step fails with
  `no_test_system`, and the log of the Runtime says why. The secret of the connection goes to the system for tests as well: take one that is for
  tests, or let the program at this address accept any. For a [ready connection with one account for the area](ready-connections.md#one-account-for-the-area), `account`
  beside `system` says whose account the try gets there, because nobody agrees on a page for a try.
- A try that goes on from an earlier one is in the same system, because its next steps look for what was done there. So are several models that
  go on from the same try.
- A day after the last try in it, the system is taken away. After that, nobody can go on from a try that was in it.

## Without a Runtime of your own

Somebody who begins has no Runtime yet. For them there can be **a test Runtime of ours**: an ordinary Runtime, run by the operators of the
platform beside platform-api, in which every organisation may try its drafts. The page offers it after the Runtimes of the organisation.

- It has an area for tests and nothing else, and knows only the made-up business systems. A draft reaches no real system there, and one that
  needs another connection fails at that step.
- What a person types goes to us and to the models that we use. The page says so before the start, and asks not to type the data of real people
  or of the business.
- Its models cost us money, and one program works for everybody. So an organisation has four tries there at the same time and 40 in 24 hours,
  and a try is stopped after 60 minutes ([limits](../cloud/limits.md)).
- It does tries alone. The [tests of a draft](connect-studio.md#the-tests-of-a-draft) run in a Runtime that the organisation has connected itself, because their
  report lets a release be approved.
- The tries stay in the organisation, encrypted with its key, as those in a Runtime of its own do. In the Runtime they are deleted after 30 days
  as well. Our operators could see them there until then.
- Nobody but an operator can mark it, and it can be taken out of use at any time. Tries that run there then end within five minutes.

### Set it up

For operators. It is a Runtime of its own, for nothing else, with a database of its own.

1. Run the made-up business systems where only this Runtime reaches them: `bun infra/dev/fake-business.ts --port 4151`. They hold nothing real,
   forget everything at a restart, and refuse to start in a process with `NEXGILE_ENV` set to `staging` or `production`.
2. Give the Runtime [settings](runtime.md) with one area. `studio.orders` names `try` alone:

   ```yaml
   studio:
     address: https://app.example.com
     orders: [try]
   areas:
     try-out:
       name: Try out
       timeZone: Europe/Berlin
       forTests: true
       roles: { administrator: { people: [operator@example.com] } }
       connections:
         ledgerly:
           kind: http
           settings: { url: http://127.0.0.1:4151/ledgerly, sign_in: { header: X-Api-Key } }
           secret: { env: LEDGERLY_KEY }
           test: { worlds: "http://127.0.0.1:4151/_dev/worlds", system: ledgerly }   # each try has a system of its own
   ```

   With `test: true` in place of `worlds`, the tries of all organisations would be in one system and see what the others did. Give the
   [models](models.md) of the area a key of its own, with a limit of money at the vendor: the budget of an agent stands in the draft, and whoever
   writes the draft sets it.
3. [Connect it](connect-studio.md) with an organisation of ours.
4. Mark it. The command refuses a Runtime with an area for real work. Look at its settings again whenever they change:

   ```sh
   bun run admin studio test-runtime --org <slug>        # the Runtimes of this organisation with their ids, and the one that is marked
   bun run admin studio test-runtime --runtime <id> --reason "<text>" --operator <email>
   bun run admin studio test-runtime --off --reason "<text>" --operator <email>
   ```

## Begin in the middle

A try can go on from a step of an earlier one, with the same input for this step or another. The steps before it are not done again: they
count as done with the results of the earlier try, and are marked as taken over. This works when

- the earlier try was of the same workflow, in the same area, and is still kept, with the [systems](#a-system-for-each-try) that were made for it;
- the step stands in the workflow itself. A step inside an `each`, a `repeat` or a branch is begun with the step around it.

A step whose text is another one in the new draft is done again, and so is every step that comes after it. The same holds for a step beside
the chosen one in which the earlier try had come to an `end`: it ends there again, and what stands behind it is not done. What the earlier
try had read is not read again, so an action is not told when the data has changed since then.

## Pinned answers

An answer can be **pinned**: a step, or a read of a system, gives it in the next try at once, and no model, system or person is asked for it. So you
can change the end of a workflow and look at it again without paying for its beginning, and with the same words of the model each time.

In Studio (behind the switch `studio.gaps.flw`):

1. **Pin.** Open a step of a try that is over, or a read in it, and press "Pin it for my tries" or "Pin it for the project". Studio copies the answer from the
   try: nobody types one in.
2. **Look what is pinned.** The form of the next try lists each answer under "Pinned answers", with the time when it was given. All that fit are ticked. Take the tick off
   to leave one out of this one try. An answer that this try cannot take stands below, with the reason. The picture of the workflow says "Pinned" at each step with
   such an answer.
3. **Take the pin out**, in the form, at the step of the try or at the step in the picture.

Your own pins are seen by you alone, and they go when you leave the organisation. Those of the project are for everybody who may change its package. Where both have one for the same step, yours counts in your
tries. You have up to 25 in a project, and the project has 25 of its own, of 512 KB together. A pin stays when the try that gave it is deleted, and goes 90 days after a try last had it.
The answers are encrypted with the key of the organisation. A Runtime with a link of version 4 or older takes no pins: the form says so, and the try asks for everything.

What holds for each of them:

- **Only tries know pins.** They come with the order of a try and stand in no file of the package: the [check of a package](package-format.md) refuses one with
  `pins`, so no release can have one.
- **A step** with a pin is not done. It stands in the try as "Pinned", with the answer, without a time and without a cost. What it would have done
  in between is not done either: an agent asks no system, and a workflow that is started does not run. A pin is of one place: that of the second item of a list holds
  for the second item. At the step at which a try [begins in the middle](#begin-in-the-middle) a pin does not count, because you want to see that one.
- **A read** with a pin gives this answer whoever asks for it and whatever is asked for, also when an agent asks. Everything else is as always: whether the agent may read
  it, whether its input fits, and what the area hides. It cannot be pinned when it is a read of documents: pin the step in its place.
- **What changes something has no pin**: an action goes its whole way, with its rule, its approval and its limit, and so does what a workflow
  [remembers](kept-values.md). Its checks ask the system, and never the pin.
- The answer has to fit the draft. When its output has another shape by now, no try begins with this pin, and Studio says which field it is.
- An answer with a [file](files.md) in it has no pin, because the file goes with its try. Nor has one of more than 100 KB. A try takes up to 50 steps and
  50 reads with a pin, of 1 MB together.

The [record](record.md) of the run says at its beginning which answers were pinned (`answers.pinned`).

## One step with code alone

A step that runs a [script](scripts.md) can be tried without the steps around it. Fill in its own input, and the script runs in a
[sealed box](sealed-box.md) of the area, as it does in a run: with the same limits, the same check of the result and the same rules for what
the area hides. Nothing else of the package runs, so no system is asked and nobody has to answer. The step is not tried again when it fails,
and what stands under its `on_failure` is not done: the page shows the error at once.

The step shows what the script printed, its errors with the line of the file, how long the script took, and how long the box took to be there.
A step with code shows the same in a try of the whole workflow.

It needs a Runtime that is new enough, and an area with boxes in which an administrator has [allowed code](sealed-box.md#allow-it-in-an-area).
The page says which of these is missing. No [test](test-sets.md) can be made of such a try: a test begins with a workflow or an agent.

## Another model

A try can take another model than the package says: one of the roles that the settings of the Runtime give the area (`models.areas`). Every
agent of the run then asks this one. So the same input can go to several models at the same time, each in a try of its own.

## What stays

What a person typed, and all that came of it, is deleted **30 days** after the try began: the input, the results of the steps, and the values
in the record. What stays is what happened and when. Do not type the data of real people into a try all the same.

The files of a draft stay in the object store of the Runtime. A draft stands in no list of releases, and nobody can activate it.

## For developers

- `packages/agent-runtime/src/tries` does the order `try` of [Studio](connect-studio.md): `tries.ts` begins, watches, hears and ends,
  `steps.ts` makes the steps out of the run and its record, `support.ts` says which connections a try reaches and what an earlier try did,
  `talk.ts` sends a message of a chat into the conversation of a made-up person, `answer.ts` and `told.ts` tell the words, the sources and what the model was given,
  `draft.ts` changes the package as far as the table above says, and gives each step with code, each read and each action a workflow of its own (`step:<workflow>:<step>`, `read:<id>`, `action:<id>`) for a try of it alone,
  `of-connection.ts` makes the small package for one action of a ready connection that a person tries on [the page of its system](ready-connections.md#try-an-action-on-its-page). `apps/agent-runtime/src/tries-part.ts` ends what nobody watches and deletes
  what is old. `apps/agent-runtime/src/try-systems.ts` has the systems that are made for each try, and the gateway asks it before every call.
- **What is told.** `POST /api/v1/studio-link/orders/:orderId/progress` brings whole steps, whenever one has changed; a step that comes again
  takes the place of the one before (`TryProgress` in `packages/agent-spec/src/studio-link/tries.ts`). Values longer than 100 KB come as their
  beginning. The answer to the order says how the run ended (`TryResult`). After a person has stopped a try there is no answer: the Runtime tells once more
  how its steps ended and what it has cost, and Studio takes that for a minute.
  A helper is no step of the workflow: it is told under the key of its step and its own call, such as `assess/clerk/1`, or
  `assess/attempt-2/clerk/1` after its agent had begun anew. All that is known of it comes from the record of the run.
- **What the person says** comes with Studio's news (`said`), each with a number from 1 on. The Runtime tells what became of each number.
  After a restart it hears all of them again, and what was done is not done twice.
- **Pinned answers.** `pins` of the order has them (`TryPins` in `packages/agent-spec/src/studio-link/pins.ts`, link version 5), and `problemOfPin` there says for the
  page, the server and the Runtime alike what cannot be pinned. Studio keeps them in `studio_try_pins`, with
  `GET` and `POST …/try-pins`, and `DELETE …/try-pins/:pinId` (`apps/platform-api/src/studio/tries/pins.ts`). Whoever starts a try names the pins that it takes (`pins` of
  `POST …/tries`): one that is gone by then is refused (`pin_gone`), so no try quietly asks for what the person thought was pinned.
- **A message of a chat** is an order `try` with `chat` for each model: the text, its files, the role of the person and the order of the message before (`TryChat`). The answer comes as the step `answer` with
  `talk`, and what the model was given once for each call under the key `answer@told`. Studio keeps no conversation of its own: `studio_tries.chat_id` and `chat_turn` say which tries belong together
  (`apps/platform-api/src/studio/tries/chats.ts`, `GET …/tries/chats` and `GET …/tries/chats/:chatId`). The page is `apps/web/src/studio/try/chat`.
- **The id of the order is the id of the run.** A Runtime that stops in the middle goes on with the same run at its next start, or another
  program of the same Runtime does.
- **People.** Approvals and questions of a try go to the role `try:tester`, which no settings can give to anybody.
- **The test Runtime of ours** is `apps/platform-api/src/studio/runtimes/ours.ts`. An order stays in the organisation of the person, with a row in
  `studio_runtimes` that stands for the Runtime (`stands_for`). Only the Runtime that is marked (`is_ours`) gets orders through such rows.

```sh
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres bun test apps/agent-runtime/src/__tests__/tries.integration.ts
```

With two real models, from Studio's server to the real program of a Runtime and back. The file has `connections` and `models` as for
`packages/agent-runtime/security/real-models.ts`:

```sh
NEXGILE_TRY_REAL_MODELS=models.yaml TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres \
  bun test apps/platform-api/src/studio/tries/__tests__/real-tries.integration.ts
```

On 26 December 2026, `deepseek-flash` and `deepseek-v4-pro` tried the refund example side by side, seven times with the same letter: both read the
invoice, the amount and the reason right each time, asked for the yes above 500 euros, and booked it in a system of their own. A try cost 0.0001 to
0.0002 US dollars with the small model and 0.0007 to 0.0017 with the large one, and the answers for the page have these costs.
