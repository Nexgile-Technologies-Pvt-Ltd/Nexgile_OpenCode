# The record of the runs

The record says what every run did: who or what did it, when, on which release of the package, and by which rule. This page is for the people who have to rely on it: auditors, the people who protect personal data, and administrators. It says what the record shows, how to check it, how long it stays, and what cannot be found with it.

The rows are described in [database.md](database.md), and the settings in [runtime.md](runtime.md).

## What is in it

Each run has a list of events, numbered from 1 without a gap. An event has its time, who did it (a person, an agent, a workflow, a schedule or the Runtime), which agent asked for it when the agent works as the helper of another one, the digest of the release, what happened, and the digest of the event before it. Each area has a list of its own for what no run did: activations, who got and lost which [role](console.md#people-and-keys), when and why, keys, stops, who was linked with an account in a [chat program](channels.md), at which domains [people outside](outside-answers.md) may be asked, and deletions of records.

- An action in a business system and its event are written together or not at all. When the event cannot be written, the action does not start.
- A program that runs in a [sealed box](sealed-box.md) has two events: before it, its whole text and the names, sizes and digests of its files; after it, how it ended, what it printed, and the same about the files that it wrote. The files themselves are not in the record.
- An agent on a [computer of its own](computer.md) has an event for each act: what it did and why, on which page, how it ended, which addresses the browser was refused, and the digests of the pictures before and after it. What a person does on it stands there in the same way, with their name. A password or a code is in none of them.
- An agent on a [workbench](workbench.md) has an event for each command and each file: what it ran and in which folder, the beginning and the end of what was printed, how it ended, which addresses it reached and which were refused. Each package that was loaded stands there with its version and its SHA-256. What a person types there after they took it over stands there in the same way, with their name.
- Somebody [outside the company](outside-answers.md#what-the-record-keeps) who answers has events of their own: at which address they were asked, each email word for word, when a code opened the page, and what stood on it. The link and the code are not in the record.
- A [test made of a case](case-tests.md#what-the-record-says) that went to Studio has an event with the two people who agreed and with every word of it.
- A case that gets a [class of information](classes-of-information.md), such as PROTECTED, has an event, `case.classed`: the class of now and of before, and what said it. When a person asks for a lower class, `case.class_asked` and `case.class_decided` say who asked, who decided, what and why.
- Who has read what an approval or a question says [in another language](approvals.md#in-another-language) has an event, `text.translated`: into which one, by which model, and every word of it beside the text.
- A [question about tables](questions.md#how-a-question-runs) has an event, `database.asked`, before the database hears of it: the query as the program wrote it, its values beside it, the tables, links and numbers of the map in it, the [example](questions.md#examples-of-right-answers) that it follows, for whose rows it was asked, of which tables that person sees only some rows (`partly`), its day and its limits. What the model wrote stands in the event of the request, and how much was read and how long it took in the one at its end. A question over [several sources](questions-across.md) has one such event for each query that a source got, with its `part` of the question. The keys with which one source is asked for what belongs to another are in none of them, only how many there were. Behind them stands `database.put_together`: how many rows and bytes each source gave, how often it was asked and how long it took, how many lines the answer has, and the time and the memory of the closed process that put the rows together. It also names the entries of the map on which the answer rests, each with the moment from which its version counts (`map`), and how many rows found [no partner](questions-across.md#in-a-runtime) on the other side of a link, or why nobody could count them (`partners`). A part with a name such as `x2` was asked only to count these, and nothing of it is in the answer. One such as `m3` is a list that was read as a whole for a [match](matching.md#in-a-runtime), which stands in `map` beside the other entries. It is there for a question that got no answer too, with the reason in `code` and, when it was refused before any source was asked, without a source. It holds no row, no key and no value. The Console [shows it as one card](console.md#how-an-answer-over-several-sources-was-made).
- The order is the number, not the time: the clock of a machine can go backwards.
- Passwords and keys are replaced by `[REDACTED]` before an event is written: everything under a name such as `password`, `apiKeys` or `credentials`, the value beside such a name in a list of fields (`{ "name": "password", "value": "…" }`), and the usual forms of keys in a text. A number under a plural stays, because `tokens: 512` counts something. See to it all the same that business systems do not put a secret into an ordinary field.
- What a person wrote or is called is encrypted with a key of the case: inputs, outputs, reasons, questions and answers, and what was said when something went wrong, by a system, a person or the `end` step of a workflow. So is the digest of what a person approved, because whoever knows a digest can try values until one fits. In the clear stand the code of a problem and who said it. The key of the case is itself encrypted with `encryptionKeys`, which are not in the database.

## Who can change it

| Who | Can |
| --- | --- |
| The Runtime | Add events. PostgreSQL refuses it every change and every deletion, except the two deletions below, which the database checks by itself |
| An administrator of the database | Change every row. The check finds it |
| Who has `encryptionKeys` as well, and can write where the copies are | Everything, and nobody finds it. Give these to different people |

Once an hour, the Runtime writes a **signed list**: the number and the digest of the last event of each run that changed, and of the area. Each list names the digest of the list before it. The lists are signed with a key that is made from `encryptionKeys`, and with the setting `record.copies` each one is copied to another place. Before it signs, the Runtime checks what is new. It does so with a quarter of its time at most, so that the runs beside it are not held up: after an hour with 100,000 runs, the lists are complete some minutes later. A record that is wrong comes on no list; it stands in the log as `record_is_wrong` and among the troubles of the area. So does an action that was sent with an approval that nobody gave, or only one of two people who had to (`not_decided`). There the record is right and is signed: it is the yes that is missing.

For `record.copies`, take a bucket or a folder that the administrators of the database cannot write to. A bucket that keeps every version (object lock) is best.

## Check it

```sh
bun run apps/agent-runtime/src/main.ts record check --area finance
bun run apps/agent-runtime/src/main.ts record check --area finance --run 0193…
```

It reads every event, computes the digests again, and compares the ends with the lists, their signatures and their copies. It ends with 0 when all is right, and with 1 when something is not, or when it cannot tell. Then it names the first wrong event of each run:

```
Run 0193…, event 17: it was changed after it was written.
```

| It finds | |
| --- | --- |
| An event that was changed, taken away or added | Always, unless the digests of all later events were made again too |
| The same, with all digests made again | When a signed list names the run |
| A run that was taken away with all its events | When a signed list names the run |
| Lists that were changed or taken away | Always for one in the middle. For the newest ones only with `record.copies`. With `--run`, see below |
| Bytes in the object store that are gone or were changed | Always |
| An action that was sent with an approval that nobody gave, or not everybody who had to: somebody wrote a yes into the database, or that one yes is enough where it takes two | Always. The Runtime looks for it by itself before each signed list. Each yes and each no is an event of its own (`approval.said`), written together with the decision of that person, and so is [a word that somebody took back](approvals.md#i-have-pressed-the-wrong-one) (`approval.taken_back`): an action that went out with a yes that did not hold any more is found too. The request says how many people have to say yes. A run that asks for what another run did already names the approval of that one: the people spoke there, and it is checked with that run. See below for approvals from before |

**The check of one run** (`--run`, and the check of a run in the console) reads the events of this run and the newest list that names it. Of all other lists it looks at whether one is missing or was replaced, and whether each still has as many runs as it was signed with: somebody can take a run from a list and then write its events again. When a list is not as it was, the check says so for every run, because nobody can say which one was on it. It does not compute the digests of the other lists again. Only the check of the whole area does that, so let it run once a day. It reads every event again. Measured with 1,200 runs of 28 events each, it needs about a millisecond for each run, and an export about three. At that pace, the check of 400,000 runs takes about 7 minutes.

After the database [came back from a backup](restore.md), the lists that were signed since are in `record.copies` only. The new lists take the numbers after them, and the check names the gap with the day on which it was found. That is no fault of the record.

**What it does not find:** an event that somebody with every right in the database adds or changes before the next list is signed, so within the last hour. The check says how many events are on no list yet. Nor does it say whether somebody who said yes had the role for it: who may write into the database can give a role there too.

**Approvals from before** `approval.said` have no event for each yes. For them, the check looks only at whether a person decided. One case can be named wrongly: while an update is put in place and the older Runtime still runs beside the new one, the new one asks two people, the older one takes the first yes, and the new one the second. The check then says that the first person did not say yes. The decision of that person is on the page of the approval.

**After a step back to an older version** ([updates](install.md#updates)), or while both run side by side, a run can have events that the newer version wrote and the older one does not know in full. The older version says so, and does not call them changed: `Run 0193…, event 17: a newer version of the Runtime wrote it, and only that version can check it.` That is no proof that the record is right. All that it knows it checks as always: that no event is missing, and that every other event is as it was written. It signs no list with such a run; the newer version signs it when it runs again. The log has one line an hour with their number (`record_is_newer`), and no trouble stands in the area. So check the area with the newer version when it is back.

An auditor who may not see the settings takes the public key once from an administrator (`record key`) and gives it to the check: `--public-key <key>`. The copies can be checked without the Runtime: each is a file of JSON with `list`, `digest` (SHA-256 of `list` as JSON with sorted names and without spaces), `key` and `signature` (Ed25519, over the text `nexgile.record-list/1 <digest>`).

## Export it

```sh
bun run apps/agent-runtime/src/main.ts record export --area finance --out finance.jsonl
```

It writes one JSON object a line: the signed lists, the events of the area, and each run with its events. `--run` takes one run alone, and `--case` all runs of one case. Personal data is left out, and the line says so; with `--with-personal-data` it is in the file, and with it what was said in a [conversation](conversations.md): a line `message` for each message and each answer, and a line `summary` for each summary that was made in that run. The file is written as it is read, so its size does not matter to the memory. When the record of a run is deleted after its time while its events are being written, the line `record-deleted` comes after them and says how many are in the file, and which event of the area says that it was deleted. A file that is there is never replaced.

**When the object store has lost something,** the export goes on without it. The line of such an event says `"personalData": "lost"`, or `"problem": "value_lost"` when nothing but its type, its time, who did it and its digest is left. The command names their number and ends with 1. `recovery check` says which objects they are, and [how to bring them back](restore.md#when-something-is-missing).

**A month, for an audit:** `--from` and `--to` take the runs that began on these days, both included, in the time zone of the area.

```sh
bun run apps/agent-runtime/src/main.ts record check --area finance
bun run apps/agent-runtime/src/main.ts record export --area finance --from 2026-12-01 --to 2026-12-31 --out finance-2026-12.jsonl
```

The first line of the file says which days it has (`kind: days`). Each run is there with all its events, also those of a later month, and beside the runs stands what happened in the area on these days. Every signed list of these days and every later one with one of these runs is in it. That is the proof that the file is whole: the check says that nothing in the area was changed, added or taken away, and a list names each run with the number and the digest of its last event, the same that stand in the line of the run. A run that is missing in the file is still on its list.

A line with `"formNotKnown": true` is an event that a newer version of the Runtime wrote. It has everything that the event has, as that version wrote it. In the file that the console gives, its personal data is always left out, because this version cannot say whose it is.

## How long it stays

Without a setting, for ever. With `recordDays` in the settings of an area, the record of a run is deleted that many days after the end of the run: its events, steps, inputs, outputs, approvals, questions and files. Look up how long the law wants you to keep them before you set it.

- The database checks it by itself, and it looks only at rows that the Runtime can add and not change: all events of the run were stored before that time, by the clock of the database; the last of them is on a signed list; one of them says that the run is over; and the record of the area says for how many days records stay. So an error in the program, or somebody with its login, deletes nothing too early. What the database cannot see is whether the signature of a list is right. Whoever has the login of the Runtime could write a list of their own and then delete runs whose time is over, but the check names that list ever after.
- At its start the Runtime writes a changed `recordDays` into the record of the area (`records.days_set`). **A shorter time holds one week later**, and so does the first one of an area; a longer one, or none, holds at once. So you have a week to see a mistake in the settings.
- A run whose time is not quite over waits for the next hour, and the others go. The lists are copied before anything is deleted.
- One event of the area says how many records were deleted and holds a digest over them. So the check tells a deletion after its time from one that somebody did by hand.
- **Files can go sooner** than the record, after the [`fileDays`](files.md#how-long-files-stay) of the area or by hand. The record then says `file.deleted`. They never stay for longer than it.
- A case that [has to stay for a legal case](files.md#hold-a-case-for-a-legal-case) keeps its records until somebody ends the hold, also after their time.
- **What a system does not allow to keep** goes [after the run](#what-a-system-does-not-allow-to-keep) already.
- What stays of the run: when it was, on which release, how it ended, what it cost, and the keys of its actions, in the same form as [after a case was forgotten](#delete-the-personal-data-of-one-case). With them, no action is ever done a second time.

## What a system does not allow to keep

The terms of some systems do not allow to keep what they answer, or only for some hours. [Google Maps](visit-systems.md#google-maps) is one: only the number of a place may stay. [LinkedIn](visit-systems.md#linkedin) is another: what people wrote in comments leaves after 48 hours. The [description of the system](ready-connections.md#what-may-not-be-kept) says so, and names the page of the vendor. Nobody has to set anything.

**When.** Within a minute after the end of the run, or after the hours that the terms give. All runs that belong together count as one: those that this one has started, and those that repeat it. The answers of a run that failed stay for 24 hours more, so that somebody can let it go on.

**What goes**, for every copy that is the same word for word:

- the answer itself, and the bytes of the [observation](observations.md)
- what later steps made of it, the questions to the next system that quote it, and the thoughts of a model that quote it
- what [a sign](content-checks.md#signs) stands for, when only these answers had it
- the files that came with it, such as the picture of a map
- what the [engine](engine.md) keeps of the run

**What stays:**

- what may be kept, such as the numbers of places: the event `results.left` has them, with the receipt of the answer
- what the run was asked for, what people decided, and what the run changed in other systems, with all its values: this is the proof of what was done
- what stood in the record before the system said the same
- the result of the run. What an agent wrote in its own words stays, also when it quotes an answer. An answer that the run hands on as it came, and a file in the result, go after 24 hours: until then whoever asked for the run can fetch them

The events stay, and the check of the chain holds as before. The record says `results.left` with the system, the page with its terms, and how many answers, entries, steps and files it was. The pages of the Console say "These values left the record after the run" in their place. A [repeat](repeat.md#rules) from a later step cannot take such a result over.

- **A case that has to stay for a legal case** keeps everything until the hold ends.
- **After a [restore](restore.md)** nothing goes until an operator has opened the area again. Then what came back from the copy goes too.
- **What this cannot reach:** what a step has written into a business system, a [kept value](kept-values.md), a knowledge base or the memory of an agent. Do not let a package write such answers there.

## When a person asks for their data

"Which data about me do you have? Send me a copy. Then delete it." In an area with the part `organization_rules` an operator does all of this on the page [Requests of people](requests-of-people.md), which counts the days of the law, looks into the memory, the kept values, the knowledge bases and the channels too, and keeps the proof. Somebody who says "no agent writes to me" stands in [a list that agents ask before each action](said-no.md): the record has `no.said` and `no.ended` with its number, and no name.

Without it, whoever may use the server answers this with three commands. In Kubernetes they begin with `kubectl exec -i deployment/agents -- nexgile-agent-runtime record …`.

**1. Find the cases.** Take what you know of the person: the name, email addresses, phone numbers, the number of the customer, an IBAN.

```sh
bun run apps/agent-runtime/src/main.ts record find --text "Ada Example" --text ada@example.test --text "DE89 3704 0044 0532 0130 00"
```

```
0193…  finance  refunds/refund  "INV-1042"
    2 runs, 2026-11-03 to 2026-12-01, over. Has texts 1, 3
    the hidden value [iban 1 fmztj]
    events 1, 4, 9 of the run 0193…
1 case in 2 areas, out of 48,210 runs.
```

It opens every run of every area with `encryptionKeys` and reads what came in, what was read, asked, answered and done, what [judges and people wrote about the run](quality.md#what-it-keeps), what stands behind the made-up values of a [test made of it](case-tests.md), the name of the case and of its files, and [what the signs of hidden values stand for](content-checks.md#signs). `--area` takes some areas alone. It needs about a millisecond for each run, and changes nothing.

- **Spelling:** capitals, accents, spaces and dashes do not count, `ß` is `ss`, and a first and a last name can stand in two fields. Another spelling is another text: give `Mueller` beside `Müller`, and `0170…` beside `+49 170…`.
- **Look at each case before you go on.** Two people can have the same name. A case that has only text 1 may be about somebody else. Better one case too many here than one that you never hear of.
- **Files:** it reads their names, and [what was read from scans and photos](files.md#scans-and-photos). It does not open the files themselves: a case in which nothing but the inside of a PDF names her, and no agent has written down what stood there, is not found.
- **It ends with 1** when something could not be read, such as a value that the object store lost, and names it. Then nobody knows whether there is more.
- **Who reads along:** a list of the processes and the log of a cluster can show the texts. Without `--text` they come from the standard input, one on each line: `record find < texts.txt`.
- **What is running** can bring a new case in the meantime. Ask once more at the end.

**2. Copy each case.**

```sh
bun run apps/agent-runtime/src/main.ts record export --area finance --case 0193… --with-personal-data --files ./0193-files --out 0193.jsonl
```

The file has all runs of the case, for each sign the value behind it, what judges and people wrote about a run, about a call in it, about its conversation, in a [round](quality.md#judge-the-runs-that-you-choose) and in a [recheck](rechecks.md) (`opinion`), and which of its values were replaced for a test (`case-test`). The papers that people sent lie in the new folder. A password or a key is named and not given out. The copy also names your employees and says how your rules work: go through it before you send something on. In Kubernetes, write into `/tmp` of one pod and fetch the file with `kubectl exec <pod> -- cat /tmp/0193.jsonl > 0193.jsonl`.

**3. Delete them**, as the next section says, and give step 1 once more: it finds nothing.

**Elsewhere** can be more, and no command of the Runtime reaches it: your business systems, and in Studio the [tests](make-tests.md#tests-from-past-cases) that somebody made from a real case (those of the [Runtime](case-tests.md) have made-up data in them), the [tries](try-a-draft.md) of the last 30 days and the chats with the [assistant](assistant.md).

## Delete the personal data of one case

```sh
bun run apps/agent-runtime/src/main.ts record forget --area finance --case 0193… --reason "Request 17"
```

`--case` can stand there several times. Each case is deleted by itself: one that cannot go holds up no other, is named, and the command ends with 1.

It destroys the key of the case and empties every value of its runs: inputs, outputs, what was read, asked, answered and given as a reason, the files, and what the engine kept. **It cannot be undone.** A case with an open run is refused: end the run first, in the Console or with a [stop](stops.md). So is a case that [has to stay for a legal case](files.md#hold-a-case-for-a-legal-case): the command says since when, why, and which files stay with it. A run that had failed never goes on after it, also not when an operator lets its step try again before the clean-up of the engine.

A case can also lose the values of some of its runs and go on: the oldest messages of a [conversation](conversations.md#how-long-it-is-kept) go after the `messageDays` of the area. The key of the case stays for the others, so in each event of such a run the personal part itself is deleted, and the digest that it had stands in its place. It is a digest of encrypted bytes, from which nobody can guess anything. With it, the check of the run finds what it found before.

What agents have [remembered out of this case](memory.md#personal-data) goes too, except for what [has to stay for a legal case](memory.md#what-has-to-stay-for-a-legal-case). What they remember about the same customer out of other cases stays: an operator deletes it on the page **Memory** of the Console.

**What the case has put into a [knowledge base](knowledge-bases.md#when-a-case-is-deleted)** others find, too. When there is something, the command names these documents and deletes nothing. Give it again with `--documents keep`, and they stay there without a way back to the case, or with `--documents delete`, and they go out of every version. `record find` does not look into knowledge bases: search there for the person as well.

What a workflow [keeps for its next runs](kept-values.md#personal-data) stays, because it belongs to all of them: only what its history says about this case goes. An operator puts the value right or deletes it.

The events stay, and the check still passes: who decided, when, by which rule, how it ended and with which code. Do not write a name into `--reason`; it stays in the record of the area.

Nothing that stays can be guessed either. A digest of a phone number says nothing to a reader, but a program finds the number in a moment by trying them all. So the digests go with their values. One has to stay: the key of an action, so that the same payment is not made again by the next case. It is made once more with `encryptionKeys`, which are not in the database. **So leave an old key in the settings when you take a new one.** The Runtime does not start without a key behind the actions of a forgotten case, and says which one it lacks.

Events that a version from before migration 0035 wrote had the words about a problem and the digest of an approval in the clear. Nobody can change an event, so these words stay until the record of the run is deleted after its `recordDays`. When such a version forgot a case, digests stayed as well: give the command for that case once more, and they go too.

The same holds for version 1 of the event `content.checked`, which was written until 1 January 2027: the sentence that a [rule in words](checks-by-a-model.md) quotes, and the reason that a server of the company gave, stay in it until the record of the run is deleted. The Runtime shows them to nobody who may not read the values of the case, and to nobody at all once the case was forgotten. From version 2 on they go with the case.

It does not reach what is outside of the Runtime:

- copies of the database and of the object store from before. Set how long you keep them. The key of the case is in old copies of the database, so they can still be read together with `encryptionKeys`;
- the business systems, and emails that were sent;
- exports with personal data.

The names of employees who approved or started something stay in the record, because saying who did it is its purpose.

## For developers

`@nexgile/agent-runtime/record` writes and reads it.

- `StoredRunRecord.append` writes one event. To write it together with other rows, call `appendIn(tx, …)`, or `prepare` before the transaction and `add` in it. Call it **last** in the transaction: it holds the row of the run until the end.
- An event is named by its `eventKey`. The same name is written once, so a step that is done again after a restart does not tell its story twice.
- For the area, call `addAreaEvent(tx, clock, …)` and not the function of the store, which wants a digest.
- A new type of event, or a new version of one, needs its form in `event-schemas.ts`, which also says which of its fields are personal, and an example: `bun src/record/__tests__/store-examples.ts` adds it. The examples that are there never change: they are what customers have in their databases. A field in a list is marked where it stands, such as `reason` in `checks`: then each one of the list loses it. An event whose only personal fields are in a list has a personal part only when the list has something.
- **A version of an event never gets another field or another word**, also not by a longer list of words that it uses, such as the kinds of boxes. A version of the Runtime from before would refuse the event, and nobody could open its case there. What is new stands in the next version of the event. Write that version only where there is something new, and the one before it otherwise, as `database.asked` does: then the version from before goes on with all other cases. `stored-forms.json` holds the digest of each form, and a test compares them.
- A version from before does not know the new form, and somebody can go back to it. There the event is a `NewerEvent`, which has nothing of its own type, so that no code takes it for one that it knows. What a new version adds to the digest of an event, it writes into **a new column** of `run_events` or `area_events` that is empty without it. By that column the version before knows that it cannot check the event; without it, it would say that somebody changed the record.
- A new table or column with a value of a case has to be emptied when the case is forgotten, and `record find` has to read it (`src/store/held.ts`). `deletion.integration.ts` finds one that is not.
