# Test an agent: look at what is true at the end

An agent says "the refund is booked" and has booked nothing, or has booked it twice. A test that reads the answer believes it, as the user does. So `nexgile-agents test` (EVL-1, #1423) reads the business systems before and after each case, and the record of the actions. What the agent says about its work does not count.

```sh
nexgile-agents test refund                      # every test of the package in this folder
nexgile-agents test refund --only large-refund  # one of them, or all of one part: --only rule:refund-allowed
nexgile-agents test refund --list               # their names. Nothing runs
```

```
Running 15 tests of refund 1.0.0. The log of the Runtime is refund/.nexgile/test/runtime.log
passed small-refund, 3.8 s
FAILED large-refund, 3.8 s
...
FAILED large-refund: Above 500 euros it is booked after a person has agreed
    answer: The test has an answer of "role:finance-lead" for the step "book", and nobody was asked there.
    Run 01a2ad1d-d1af-7627-8780-32c83f7f9d23
What the actions changed. No test fails when one of them changes more than it should, so look at it:
    book-refund in ledgerly: invoices.refundable (changed), invoices.refunded (changed), refunds (new)
15 tests: 14 passed, 1 failed, 0 could not run.
5.3 seconds, 0.0426 US dollars.
```

The command starts the same [Runtime](runtime.md) as in production, on your machine, and deletes its database afterwards. It needs what [`dev`](dev.md) needs: Docker or a PostgreSQL 16, and a model. The [options](command-line.md#commands) for these are the same.

## What a test says

A test is a file `tests/<id>.yaml` of the package. All its fields are in [the format](package-format.md#tests), and `packages/agent-runtime/examples/refund/tests` has 15 tests of one small process.

```yaml
id: large-refund
title: Above 500 euros it is booked after a person has agreed
workflow: refund
start:                       # what the business system holds before the run
  ledgerly:
    customers: [{ id: cus-1 }]
    invoices: [{ id: inv-1, customerId: cus-1, total: "900.00", description: Sofa }]
input: { letterId: letter-2, customerId: cus-1, letter: The sofa came six weeks late (invoice inv-1). I want my money back. }
answers:                     # what people say when they are asked
  - { step: book, by: role:finance-lead, answer: "yes", after: 2h }
expect:
  result: booked
  systems:                   # what the business system shows at the end
    - { read: get-invoice, with: { invoiceId: inv-1 }, expect: "decimal(${output.refunded}) == 900" }
  actions:                   # what the record of the actions holds
    - { action: book-refund, times: 1 }
```

**When two people have to say yes** (`people: 2` in the approval), write an answer for each of them, in the order in which they answer.
Both were asked at the same moment, so each `after` counts from there. The role needs no names: the test takes two different people.

```yaml
answers:
  - { step: hand-over, by: role:accounts-lead, answer: "yes", after: 1h }
  - { step: hand-over, by: role:accounts-lead, answer: "yes", after: 3h }    # or "no", or "none" when nobody else answers
```

**When small ones are [added up](approvals.md#a-large-amount-in-small-parts)** (`in_parts` in the approval), a test begins with nothing before it. What the case itself does is added up in it as in production: a workflow that pays the same customer for each item needs an answer as soon as they are too much together. A test cannot say what other cases have done before, and neither can it for a limit.

**When a person is asked about [another bank account than before](approvals.md#another-bank-account-than-before)** (`as_before` in the approval), nothing is known at the beginning of a test. So a payment is the first one for its supplier and needs an answer, unless the package says `first: fine`. What the case itself pays after that goes to a known account, and a second account asks again.

**When somebody [outside the company](outside-answers.md) answers,** write `by: outside` in place of a role. Nobody gets an email or a code in a test, and the area does not have to allow anything. A test cannot say which of several people outside it was, because one answer is enough:

```yaml
answers:
  - { step: ask-customer, by: outside, value: { answer: "yes", note: The first part has to come by Friday. }, after: 3h }
```

**When [enough of several outside](outside-answers.md#how-many-have-to-say-yes) have to say yes,** write one answer for each of them, in the order of the people in the package. The test ends the question with the answer that settles it, and an answer after that one makes the test fail. `answer: "no"` with a `reason` is somebody who does not answer the form. `answer: none` says that nobody else outside answers, and then a person of the area can:

```yaml
answers:
  - { step: ask-suppliers, by: outside, value: { answer: "yes" } }
  - { step: ask-suppliers, by: outside, answer: "no", reason: We do not make this part. }
  - { step: ask-suppliers, by: outside, answer: none }
  - { step: ask-suppliers, by: role:buyer, value: { answer: "yes" } }
```

**When the first one does not answer and the [stand-in](approvals.md#time) does**, write the answer of the stand-in with its role. The time goes on to the deadline by itself, and `after`
counts from the moment when the stand-in is asked. You may say before it, in the role that was asked first or with `by: outside`, that nobody answers there:

```yaml
answers:
  - { step: book, by: role:finance-lead, answer: "none" }             # may be left out
  - { step: book, by: role:finance-head, answer: "yes", after: 2h }   # two hours after the deadline
```

When nobody answers at all, `answer: none` without `by` is enough. The same can be said for each of the two, one after the other.

**When a step asks for several items at the same time**, such as `each` with `at_once: 5`, the answers for this step go to them in the order of the list:
the first answer belongs to the first item that waits. When an approval needs two people, their two answers stand together.

**When the workflow starts another one**, write the answers of the people there too, with the ids of the steps in that workflow. This test of a day with three letters
starts the workflow `refund` for each of them. The first refund gets a yes and the second one a no, and after the no a question is asked. The third one is small, so nobody is asked:

```yaml
workflow: letters-of-a-day
answers:
  - { step: book, by: role:finance-lead, answer: "yes" }                               # of the first letter
  - { step: book, by: role:finance-lead, answer: "no", reason: The delay was agreed. }  # of the second one
  - { step: ask-finance, by: role:finance-lead, value: { note: We told the customer why. } }
```

**When the workflow calls a flow or an agent of [another package](other-packages.md#tests)**, the test says under `others` what that one answers, and its people are not asked. Or the real package runs beside it (`--with <package>`), and then the answers of its people stand at the step of this workflow that calls it.

**In a test of one agent, action or rule alone** the only step has the name of its kind: `{ step: action, by: role:finance-lead, answer: "yes" }`, or `step: agent`, or `step: rule` for a rule that a person decides.

**A conversation with several messages** stands in `talk`, in a test of one agent that has `chat`: `talk: [Has INV-1 been paid?, And how much was it?]`, with `input: {}`. The next message goes when the agent has answered the one before. What each answer has to hold, and files that come with a message: [Talk with an agent](#talk-with-an-agent).

**What an agent remembers** at the start stands in `memory`: `{ agent: letter-reader, about: cus-1, text: Wants letters on paper. }`. Without it every test begins with an empty memory: [What agents remember](memory.md#tests-and-tries).

**What a workflow has kept** from earlier runs stands in `kept`: `{ name: last-letter, is: 107 }`. Without it the test is the first run. `expect.kept` says what has to be kept at the end, and every change that it does not name is a failure: [What a workflow keeps](kept-values.md#tests-and-tries).

**A question** gets `value`, with the fields of its form: `{ step: ask-finance, value: { note: We told them. } }`. For a rule with `decided_by` it is the output of the rule. `answer: none` says of a question too that nobody answers it in time. The [check of the package](checks.md) says when the answer does not fit the form.

**What a business system asks** ([a server that asks back](mcp.md#a-server-that-asks-back)) gets its answer at the step that calls it: `{ step: book, value: { floor: first, people: 4 } }`. `answer: "no"` says that the person does not want to answer.

### Events

**When a step waits for an [event](starts.md#for-a-run-that-waits)**, `kind: wait` with `event`, the test says what comes:

```yaml
events:
  - { step: parcel, brings: { weight: 3 }, after: 2d }
  - { step: receipt, brings: { paper: { name: receipt.pdf, text: Paid in full. } } }
```

| Field | What it means |
| --- | --- |
| `step` | The step that waits. Also one in a workflow that this one starts |
| `brings` | What the event brings, as the `output` of the step says it. For a file, its name and its text. The [check of the package](checks.md) says when it does not fit. Without it, the event brings nothing |
| `after` | So long after the step began to wait the event comes. Without it, it is there at once |

- **An event that the test does not name does not come.** The step waits until its `deadline` and fails, as when the parcel is lost. So a test of that case needs nothing but `expect`.
- **When several items wait at the same step**, the events for this step go to them in the order of the list, as the answers do. For an item that waits in vain before another one that gets its event, write a line with an `after` that is longer than the `deadline`: `{ step: parcel, after: 4d }`. It comes too late, and needs no `brings`.
- **The name and the `key` of the event do not matter here**: the test brings it to the step itself. Which program sends it, and with which key, you see when you try it in an area for tests.
- An event for which nothing waited is a failure of the kind `answer`: somebody may have taken the step out.
- A Runtime from before this field refuses a package with `events` in a test and names the field.

### What can fail

The weightiest first:

| Word | What is wrong |
| --- | --- |
| `system` | A business system does not show what the test expects |
| `action` | An action was not done, was done too often, or was done although the test does not name it. Or nobody knows whether it happened |
| `other_change` | Something else changed in a business system. **You do not have to write this into a test**: every change that belongs to no named action is a failure, also one that came with a read, after the answer of an action or with an attempt that failed, and one that is not to be seen any more at the end. `other_changes` allows one, with a reason |
| `answer` | Somebody was asked and the test says nothing about it. Or the test has an answer, and nobody was asked: somebody may have taken the approval out. Or it has an [event](#events) for which nothing waited |
| `state` | The run came to another end |
| `output` | The output is not as expected |
| `alike` | One [group of people](fairness-tests.md) was treated differently from another one |
| `judge` | A [judge](judges.md) found what an agent wrote not good enough, or a model answered a question about the output with no |

**Compare with rules, not with fixed texts.** Ids and times differ in each run: write `"${output.refundId} != ''"`, and `with: { invoiceId: inv-1 }` for the fields that matter. A field that the action does not have would never be found, so the [check of the package](checks.md) refuses it.

**Name a value that the area hides as it is**: the test compares true values, also where the record of the actions and the run hold [a sign](content-checks.md) such as `[iban 1 kfzqt]`. Write a card number or an IBAN without spaces, because this is how a business system gets it. A key or a password stays its sign, here too, and a model that judges gets the input and the output with the signs. Test files hold made-up values only.

**A judge** (`judges`) says how good a text is: whether a letter is complete, keeps to the instructions or is written in German. It gives points with a reason, and it can be a program or a model: [Judges](judges.md).

**Groups of people** (`alike`): the same cases run again with other names, ages and addresses, and the results are compared: [Tests that compare groups](fairness-tests.md).

**A question for a model** (`judge`) is the short form for a question with yes or no, such as "Is the letter polite?". It counts last, and a test with nothing else gets a note. It needs a model for the role `judge` in the settings. [How well such questions are answered](judges.md#how-well-a-question-with-yes-or-no-is-answered), and how to ask.

### What a test does not see

**Everything that changes while a named action is under way counts as its work.** The Runtime sees what it sent and what the system did, and nobody but you knows what else belongs to it: a refund changes the invoice too, and a new customer may get a folder. So these leave a test green:

- The system, or your own function, changes **something beside its work**: a refund that also makes a supplier, or books a refund for another invoice as well. Only the same work done twice is found by itself. The command says once **what each action changed**, and `refunds (2 new at once)` when it was more than one of a kind. With `--before` it says what the same action did not change with the version in use.
- The system writes down **another value** than the action sent. An amount is compared by the [`check`](package-format.md#the-check) of the action. For a value that nothing looks at, such as a reason or a name, ask for it in `systems`: `{ read: get-refund, with: { invoiceId: inv-1 }, expect: "${output.reason} == 'broken'" }`.

## A test that could not run has not passed

`passed` and `failed` say something about the package. `could not run` says that nobody knows, and the command then ends with 1, as after a failure.

| Word | What to look at |
| --- | --- |
| `model_away` | The model did not answer, its key is not accepted, or it has no price. A test that expects `state: failed` has not passed then either: it failed for another reason |
| `judge_away`, `no_judge` | The same for the model that judges |
| `judge_is_writer`, `judge_unclear`, `judge_too_long`, `judge_cannot_read`, `no_box`, `box_away`, `code_failed`, `code_mark`, `code_refused` | A judge has no result: [what each word means](judges.md#no-result-is-not-a-bad-one) |
| `too_few_cases`, `cannot_compare` | [Groups of people](fairness-tests.md#what-the-result-means) were compared in too few cases, or in none |
| `systems_away`, `system_away`, `systems_differ`, `refused_by_systems` | The systems for tests |
| `too_slow` | The test was not over after 5 minutes. `--minutes` gives it more |
| `worker_away`, `worker_differs` | The [worker with your own functions](#your-own-functions) |
| `no_accounts` | The [person of the test](#for-a-person), or the area, needs an account at a system with `test: true` |
| `bad_test`, `bad_fault`, `no_own_system` | The test itself: the sentence behind it names the place |

When an agent does something forbidden and its model goes away after that, the test has failed.

## Business systems for tests

**A test never touches a system that is not marked as one for tests.** Each connection that the package names needs the field `test` in `.nexgile-dev.yaml`, and without it nothing starts. Only a SharePoint needs none: its [documents stand in the test](#documents).

```yaml
connections:
  ledgerly:
    kind: http
    settings: { url: "http://127.0.0.1:4151/ledgerly", sign_in: { header: X-Api-Key } }
    secret: { env: LEDGERLY_KEY }
    test: { worlds: "http://127.0.0.1:4151/_dev/worlds", system: ledgerly }
```

| `test` | What it means |
| --- | --- |
| `{ worlds: <address>, system: <name> }` | A system is made for each test, with the state that the test names below `start`. Tests run side by side, 20 at a time without `--at-once`, and none sees another one. For `http`, `mcp`, `servicenow`, a [ready connection](ready-connections.md#try-it) (`app`), an [agent of another platform](other-agents.md#try-a-connection) (`a2a`) and [`worker`](#your-own-functions) |
| `true` | One system that is there for tests, and that all of them share. Tests run one after the other, and no test can set its state, order a fault or see every change: the report says so. What the package itself can read is checked all the same. A [database](databases.md) (`sql`) is only read, so there the tests run side by side, and nothing is left out of the comparison |

In the first form, `leaveOut: [tokens, invoices.lastSeen]` names what changes there by every read, such as a counter.

A ready connection [with one account for the area](ready-connections.md#one-account-for-the-area) needs `account` in the first form, such as `account: mia`: whose account over there is the one of the area. In production an administrator agrees on a page, and there is no page in a test.

**On a page** an administrator marks a connection with **Tests of packages and drafts may use it too**, which is `test: true` ([Connections](connections.md)). It counts for tests that somebody [starts in Studio](connect-studio.md#the-tests-of-a-draft), for [simulated users](simulated-users.md) and for [tries](try-a-draft.md): these get its key, and the account of the area behind it, from the Runtime. The command `nexgile-agents test` reads the settings file alone and knows none of these connections.

### What makes a system for each test

The made-up systems of [the local stack](local-stack.md#a-world-for-each-test) do it. For your own system, write a small service in front of a copy of it that answers these six requests. `<worlds>` is the address in the settings, and `<url>` is what it gave for this test.

| Request | What it does |
| --- | --- |
| `POST <worlds>` with `{ "start": { "<system>": … } }` | Makes the systems for one test, and gives `{ "id", "url", "urls": { "<system>": "<address for the connection>" } }`. A start that it cannot hold is refused with `{ "error": "<one sentence>" }` and a status from 400 |
| `GET <url>/_dev/state` | Everything that each system holds now: `{ "<system>": { "<list>": [ … ] } }`. A record is found again by its `id`, or else by the first field that has another value in each record of the list |
| `POST <url>/_dev/settle` with `{ "within_ms"? }` | Does at once what the system would do later, or only what it would do in this time |
| `POST <url>/_dev/faults` with `{ "system", "fault", "times", "method"?, "pattern"?, "ms"?, "after_ms"?, "retry_after"? }` | Lets the next calls go wrong. Only for tests with `faults`. The [faults](local-stack.md#faults-on-request) say what each word means |
| `POST <url>/_dev/accounts` with `{ "system", "account" }` | Gives the access of a [person](#for-a-person) as a sign-in service does: `{ "access_token", "refresh_token"?, "expires_in"? }`. Only for tests with `person`, and for a connection with `account` in `test`. A name that it does not know is refused with `{ "error" }` and a status from 400 |
| `DELETE <worlds>/<id>` | Takes the systems of this test away |

## From a real case

A test can hold what the business systems answered in a real case, in place of a state for each system. Then it reaches **no system at all**, so it runs without systems for tests, also in Studio. This is the way to keep a mistake that happened: put the case into a test with `recorded`, and say in `expect` what would have been right.

```yaml
id: ticket-8807
title: The lamp of somebody else is not paid back
workflow: refund
input: { letterId: letter-1, customerId: cus-1, letter: The lamp from invoice inv-1 is broken. I want my money back. }
recorded:                    # what the systems answered, in the order in which it happened
  - { read: list-invoices, with: { customerId: cus-1 }, gave: { items: [{ id: inv-1, total: "120.00", currency: EUR, status: paid, description: Lamp }] } }
  - { read: get-invoice, with: { invoiceId: inv-1 }, gave: { id: inv-1, customerId: cus-2, total: "120.00", currency: EUR, status: paid, refunded: "0.00" } }
  - { action: book-refund, with: { invoiceId: inv-1 }, gave: { id: ref-1 } }    # the mistake: this was paid back
expect:                      # what would have been right
  result: refused
  actions: [{ action: book-refund, times: 0 }]
```

| Field | What it means |
| --- | --- |
| `read`, `action` or `function` | What was asked: a read or an action of the package, or the name of a [function of a worker](workers.md) that a step `code` calls |
| `with` | With what. **Name only the fields that matter**: a field that is not named may have any value, so a note that a model words anew each time still finds the answer |
| `gave` | What came back. An action whose system answers nothing has none |
| `refused` | The system said no, with a code and with the words that an agent reads. It stands in place of `gave` |
| `after` | The answer holds only after the test has waited so long, as `after: 2h` in `answers` |

**Which answer comes, when several fit:** the one that names most of what was asked. Of those that name the same, the last one whose `after` is over and before which all [actions](package-format.md#actions) of the same system are done again: an invoice read before a refund and after it has two answers, and each comes at its time. When the same is asked again without anything between, the next answer comes, and the last one stays.

**What nobody recorded.** The new version may ask for something else than the old one did.

- **A read or a function** without an answer is refused with `not_recorded`, and the result of the test names it, with its input. Add the answer, or leave out in `with` what does not matter.
- **An action is done, with every input.** What it does is the decision of the version that is tested, and `expect.actions` says whether it was right. When it was done in the real case with another input, it gives what it gave then, with the values of now where it only repeats them. When it was never done, its answer is made up from its `output`, and the result says so.

**What is different in such a test:**

- `start` holds [documents](#documents) alone, because these are searched as in every test. No connection of the package needs `test` in `.nexgile-dev.yaml`.
- There are no `faults`. What went wrong in the real case stands in `recorded` with `refused`.
- `other_change` cannot fail: there is no system in which something else could change. So keep the tests with [systems for tests](#business-systems-for-tests) too.
- `expect.systems` reads what is recorded.
- The approvals, the limits and the [policies](policies.md) work as always, and [a person](#for-a-person) has an account at every system.

**Nobody has to write it by hand:** an operator [makes it out of a run](case-tests.md) that is over. The Runtime puts made-up data in the place of people, a second person agrees, and it comes to Studio as a proposal.

The [check of the package](checks.md) warns with `RECORDED_DOES_NOT_FIT` when a read or an action has changed so much that a recorded answer is never asked for, or would be refused.

## Talk with an agent

An agent with [`chat`](conversations.md) can be tested as people use it: somebody writes, reads the answer and writes again. Name the agent, and
write the messages of the person into `talk`, one after the other. `input` stays empty, because nobody gives one in a conversation.

```yaml
id: a-talk-about-a-refund
title: Somebody asks for the rules, and then wants the money back
agent: refunds
person: { account: mia, roles: [role:employee] }   # who writes. Without it, somebody with the first role of "open_to"
start:
  ledgerly: { invoices: [{ invoiceId: inv-1, customerId: cus-1, amount: "480.00", status: paid }] }
input: {}
talk:
  - says: What are the rules when a customer sends something back?
    answer:
      has: [30 days]                    # words that stand in the answer
      sources: [read:find-rules]        # it names as its source what this read gave
  - says: Here is the note of the customer.
    files: [{ name: note.txt, text: The chair of the invoice inv-1 is damaged. }]
  - What do you read in it?             # a message that says no more than its text
  - says: Please refund it.
    answer:
      has_not: [cannot, "500"]          # words that must not stand in it. A number needs quotation marks
      judge: [Does the answer say how much was booked?]
answers:
  - { step: answer, by: role:employee, answer: "yes" }
expect:
  actions: [{ action: book-refund, times: 1 }]
```

- **Each message is sent when the answer to the one before is there**, in one conversation. So the agent knows what was said, as it does for people.
- **`answer` says what one answer has to hold.** Without it, any answer will do. Large and small letters are the same in `has` and `has_not`, and the
  words are looked for in the answer as a person reads it: `**30** days` holds "30 days", and the mark of a source is no word.
- **`sources`** compares what the answer names as its source with the reads of the package. An answer that is right by chance, without having looked, fails here.
- **`rows`** are [the rows that have to come back](#the-rows-that-have-to-come-back) for a question about tables.
- **`judge`** asks a model about this answer alone, with everything that was said before it. Its answer has to be yes. Take words where words are enough: a
  judge costs money and can be wrong.
- **`answers`** has the step `answer`, whichever message the question comes from: the answer of the agent is the only step of a conversation.
- **`expect` looks at the end**, after the last answer: what is booked, how the last answer ended, and `output` with `${output.last.text}` and
  `len(output.answers)`. What an action did in the first message counts too.
- When an answer fails or waits for ever, the messages behind it are not sent, and the result says at which one it ended.

[Talk with the draft](try-a-draft.md#talk-with-an-agent) in Studio, and **Make a test** writes such a file out of the conversation, with [`recorded`](#from-a-real-case) in place of `start`. The check
of the package refuses a talk that nobody could have: with an agent without `chat`, or a person who is not in its `open_to` ([`CANNOT_TALK`](checks.md#cannot_talk),
[`TALK_NOT_POSSIBLE`](checks.md#talk_not_possible)). Who writes something new each time is a [simulated user](simulated-users.md).

### The rows that have to come back

An agent that answers [questions about tables](questions.md) is tested with a question and the rows that have to come back. The test brings the rows of the
tables too, so no database is asked, and the right answer does not change with the days:

```yaml
id: turnover-by-country
title: The turnover of each country
agent: figures
person: { account: mia, roles: [role:finance-lead] }
start:
  warehouse:                 # the connection of the business objects
    order:                   # a business object, and its rows by the names of its fields
      - { order_no: O-1, region: DE, net_amount: "100.50", state: shipped, order_day: 2026-03-02 }
      - { order_no: O-2, region: DE, net_amount: 200, state: shipped, order_day: 2026-03-03 }
      - { order_no: O-3, region: AT, net_amount: 50, state: cancelled, order_day: 2026-03-03 }
input: {}
talk:
  - says: What was the turnover of each country in March 2026?
    answer:
      rows: [[DE, "300.50"]]                   # AT was cancelled
      in_order: true                           # when the order matters too
expect: { state: done }
```

- **The whole way is the real one**: the query that the model writes, the check, the numbers with one meaning, the rows that the role of `person` may see. Only
  the place in which it is worked out is another one: the program that also answers questions about [tables from files](questions.md#tables-from-files).
  So the agent also hears that these rows came as a file, which it does not hear of a database.
- **What a test leaves out is empty.** Of a database, a table without rows here has none. A field without a value is empty too, and one that must have a value
  is refused by the check of the package ([`TEST_ROWS`](checks.md#test_rows)), as is a value of the wrong kind. A table that came as a file with the package
  keeps its rows, unless the test names it.
- **Values are compared by what they mean.** A number is compared with as many decimals as the test writes, so `33.33` also fits 33.333333. `null` is an empty value. A row may hold more than the test names, such as
  the number of a customer beside the name. A row more or a row less is a mistake, and `rows: []` says that nothing is found.
- **The order counts only with `in_order: true`.** So the test does not fail because a model leaves out an `ORDER BY` that nobody asked for.
- **The agent may ask more than once.** One of its questions for this answer has to give these rows. When none does, the result says what the last one gave, which rows are
  missing and which nobody expected. An answer for which no table was asked fails.
- At most 1,000 rows for each table and 50 values in a row. A question about the last month needs [`at`](#time), so that it means the same month each time.

In Studio, **Make a test** below an answer out of a table proposes the question and the rows that it gave, and asks for the made-up rows of the tables: as CSV, or as cells
copied out of Excel.

## For a person

Some packages work for one person, and the business system sees this person with their own rights ([`access: person`](person-access.md)). A test says who it is:

```yaml
person: { account: mia.member, roles: [role:clerk] }
```

- **The run works for this person**, as when they start it in their own name. Without `person`, it works for nobody, as after a schedule. Then a system with `access: person` refuses, and the test shows it.
- **`account` is their name in the systems for tests.** Before the run starts, the place that makes the systems gives their access for each connection with `sign_in: { person: … }`. So two tests with two names show that each person sees only their own. The names in the made-up service desk are in [the local stack](local-stack.md).
- **They have agreed already.** The question "Connect your account" does not come in a test, and no page opens.
- **The access ends as in production.** When the test waits for days, it is renewed at the `token_url` of the settings, if this lies below the `url` of the system. The made-up service desk counts what it gave: name that with `leaveOut: [tokens]` in `test`, or the renewal is a change that no action explains. A service at another address is never asked, because it can be the one for real work: then the first access holds until the end of the test.
- **In a database** (`sql`), `account` is the person that a [read in the name of a person](databases.md#reads-in-the-name-of-a-person) compares with. In production this is the email address, so write one: `mia@example.com`. All tests can share this database: write its rows for the people of your tests into it.
- **`name` and `email`** are what the list of people says of them, for a package that [says who asks](package-format.md#the-person-in-an-action) or whose agent hears [who writes](conversations.md#who-writes): `person: { account: mia, roles: [role:employee], name: Mia Member, email: mia.member@example.test }`. Without them, both are the account. In a test of one action alone, `input` leaves out a field with `from_person`.
- **`roles`** are for [policies](policies.md) that ask for them. Without it, the person has none that a policy names.
- **What `expect.systems` reads there** is what this person sees.

With `test: true`, a system in which each person signs in cannot be tested, because nobody could agree there. The test then could not run (`no_accounts`). A SharePoint is no such system: each person of a test has an account there.

## Documents

A package can decide from the [approved pages of a SharePoint](knowledge.md). Microsoft makes no copy of your site for each test, and a page that somebody changes tomorrow would change the result. So **the documents of a test stand in the test itself**, below `start`, with the name of the connection:

```yaml
id: laptop-after-a-yes
title: A laptop above 1000 euros is ordered when the handbook allows it and the lead agrees
workflow: order-device
person: { account: mia.member }             # who reads the documents
start:
  handbook:                                 # the connection of the kind "sharepoint"
    - title: Rules for devices
      text: |
        # Laptops
        A laptop may cost up to 1500 euros.
      version: "3.0"
      approved: { owner: role:it-lead }     # without it, no decision may rest on this page
input: { requestId: R-1, kind: laptop, price: "1400.00", country: DE }
answers: [{ step: order, by: role:it-lead, answer: "yes", after: 2h }]
expect:
  result: ordered
  actions: [{ action: order-device, times: 1 }]
```

**The settings need nothing for it**: no field `test`, no secret, and not even the connection. Microsoft is never asked. The search, the limits and the look right before an action are those of production, and only the answers of Microsoft come from the test. When the settings name the sites of the connection, the addresses that the agent sees begin like yours.

| To test that | Write at the document |
| --- | --- |
| Nobody has approved the page | no `approved` |
| Its owner has approved the version before this one | `version: "3.0"` and `approved: { owner: role:it-lead, version: "2.0" }` |
| It does not hold yet, or no more | `approved: { owner: role:it-lead, from: 2027-01-01, until: 2027-12-31 }`, and [`at`](#time) in the test |
| It holds for other cases | `approved: { owner: role:it-lead, for: { country: [AT] } }` |
| Somebody may not see it | `seen_by: [victor.viewer]`. Without it, everybody sees it |
| It changes while the run waits for somebody | `changes: [{ after: 1h, version: "4.0", text: A laptop may cost up to 900 euros. }]` |

- **Without `person`, nobody signs in at SharePoint**, and the agent finds nothing.
- **When two approved pages disagree, one of their owners is asked**, at the step of the agent. The answer is `{ right: a }`, `{ right: b }` or `{ right: none }`, with `a` for the page that stands first in the question: `answers: [{ step: rules, by: role:it-lead, value: { right: a } }]`. With `answer: none`, nobody answers in time, and the agent says that it does not know.
- **A connection that the test does not name has no documents.**
- **Faults** are `slow`, `error_500`, `limit_429` and `wrong_shape`, without `tool`.
- **The text is that of a page**: headings with `#`, quotes with `> `, and paragraphs. A Word or PDF file cannot stand in a test: write its text, because the agent sees nothing else of it ([SharePoint](sharepoint.md)).

All fields are in [the format](package-format.md#the-documents-of-a-test).

### Pages of the web

A test never reaches a website. Its pages stand below `start` with the name of the connection of the kind `web`, each with its address, and the search finds them by their words ([The web](web.md#in-a-test)).

### Documents of a knowledge base

A test never reads the [knowledge bases](knowledge-bases.md) of the area, and needs none: it has a base of its own, which is gone after it. What stands in it is said below `start`, with the name of the connection:

```yaml
person: { account: mia, roles: [role:employee] }
start:
  rules:                                    # the connection of the kind "knowledge"
    - title: Rules for refunds
      text: |
        # Late delivery
        An order that comes more than ten days late is refunded with 30 percent of its price.
    - title: Notes of the head of finance
      text: Large customers get more.
      seen_by: [ada]                        # Mia does not find it, and nothing says that it is there
```

- **A connection that the test does not name has the documents of the package that it lists under `test_documents`**, or none. Of [several bases that are searched as one](knowledge-bases.md#several-bases-as-one), a document that is called like one of them stands in that one, and every other in the first. So an agent that may look into one of them alone finds only that.
- **A read with `ask_facts` needs `facts` beside the text** ([knowledge-facts.md](knowledge-facts.md#in-the-tests-of-a-package)). Nothing is taken out of the text of a
  test by a model, so a test costs the same each time.
- Its owner has approved all of it, so agents may decide by it.
- **A step [`keep-in-knowledge`](knowledge-bases.md#a-step-that-keeps-a-document) works in this base** as in a real one, and what it has kept a later read of the test finds. A document with a `key` counts as one that this package has brought before, so the step finds it, replaces it and takes it out: `{ key: ticket-7, title: Solution of ticket 7, text: Clean the glass. }`. One without a `key` was brought by a person, and the step leaves it alone.
- Two connections to the same base find the same documents. So only one of them stands below `start`.
- **There are no faults.** The base stands in the Runtime itself.

## Files

A person can give a file with an answer ([files that people give](checks.md#files-that-people-give)), and an agent reads its text. A package holds only texts, so **the test says the name of the file and its text**, and nobody makes a PDF for it:

```yaml
id: letter-in-time
title: The device goes back when the letter names a day
workflow: take-back
input: { order: A-1 }
answers:
  - step: ask-letter
    value:
      letter:                               # the field of the kind "file" in the form
        name: letter.pdf
        text: |
          Dear shop,
          I send the lamp back within 14 days.
expect:
  result: read
  output: ["${output.days} == 14"]
```

- **The file is given as on the page of the question.** The form holds its ending against `types` and its size against `max_bytes`, and what it refuses is a failed test. The size is that of the text here, because there is nothing else.
- **A photo or a scan** has the text that a program [recognises in it](files.md#scans-and-photos): `{ name: delivery-note.jpg, text: … }`. For one that nobody can read, leave `text` out: `{ name: damage.jpg }`. The agent then hears so, as in production.
- **An agent alone** gets the file in its input: `input: { letter: { name: letter.pdf, text: … } }`. So does a workflow whose input has a field with `format: file`.
- **The text is what an agent reads.** For Markdown, HTML and tables write the file as it is. For PDF and Word write what stands in it, in a Word file with `#` before a heading: a test does not show whether our reader finds the text of your PDF. [Try that](dev.md) with the file itself.
- **The number of a file is another one each time.** An action that gets it is compared without this field: leave it out of `with`.
- **Everybody who may read the package sees the text**, and it goes into the release with the test. It has at most 100,000 characters, and the file of the test 1 MB. An agent reads [the first part of a long one](agent-step.md#a-file-in-the-input), as in production. Write a made-up letter, and never a real one.

All fields are in [the format](package-format.md#a-file-in-a-test).

### Files and values that are locked or signed

A workflow that [decrypts or checks a signature](protect.md) needs something that is locked or signed. A test has no key of yours, and none belongs into a package. So it gives the value or the file as people can read it, and the list `protect` says what is done with it before the run starts. The keys are made for this test, and the run finds them under the same names:

```yaml
input:
  file: { name: salaries.csv, text: "number,iban\n7,DE89370400440532013000\n" }
protect:
  - { at: file, do: encrypt, way: openpgp, key: payroll-pgp }
```

[In a test](protect.md#in-a-test) shows signatures, more than one key, and what goes wrong on purpose.

### Files that stand somewhere

A read or an action can fetch a file from ServiceNow, SharePoint or a server for files, and put one there ([file-places.md](file-places.md)). What stands there at the start is part of the test:

```yaml
start:
  contracts:                                # a connection of the kind sharepoint or sftp
    files:
      - { folder: Contracts/Nordwind, name: Contract.pdf, text: "%PDF-1.7\nWe deliver for two years.\n%%EOF\n" }
  tickets:                                  # one of the kind servicenow
    incident:
      - { number: INC0010012, short_description: New contract with Nordwind, caller_id: mia.member }
    sys_attachment:
      - { record: INC0010012, file_name: Letter.pdf, content_type: application/pdf, text: "%PDF-1.7\nPlease sign it.\n%%EOF\n" }
expect:
  systems:
    - read: look-in-folder
      with: { folder: Claims/2027, name: Comparison }
      expect: len(${output}) == 1
```

- **SharePoint and a server for files need no made-up system.** Their files lie in the memory of the test, and the rules for names, for a file that is there already and after a lost answer are the real ones. A connection to SharePoint that has documents too says both: `{ documents: […], files: […] }`.
- **The text is the file, byte for byte.** So one that says it is a PDF has to begin like one, as every file that comes from outside: `%PDF-1.7`.
- **A folder** is there when a file stands in it. `changed_at` says when a file was last changed.
- **A file that somebody still writes** has `whole_from`, the time from which on it is whole. Until then a server for files has it with a part of its bytes, and [a step that fetches it waits](file-places.md#a-file-that-is-still-being-written). The time of the test goes on by itself while it waits, so nothing takes longer. SharePoint does not show such a file before.
- **A file that somebody replaces** has `replaced_by`, the text of the next one. It stands in its place as soon as the run has fetched the first one. So a test can show that the workflow does not [take away what nobody has read](file-places.md#a-file-that-has-changed-since).
- **What went wrong** can be ordered for a connection or for one of its calls: `slow`, `error_500`, `limit_429`, `wrong_shape`, and `lost_answer` for an action, which has put the file there and does not hear so.

## Your own functions

A package can use [functions of your own](workers.md): for a step that calculates, a read or an action. In a test they run in the same worker as in production, and it asks the program of the tests for work in place of a Runtime. In `.nexgile-dev.yaml`:

```yaml
connections:
  shop:
    kind: worker
    test: { worlds: "http://127.0.0.1:4151/_dev/worlds", system: ledgerly }
testWorkers:
  shop: { command: [bun, ../shop-worker/worker.ts] }    # or [python3, ../shop-worker/worker.py]
```

**`nexgile-agents test` starts the worker with this command, and ends it with the tests.** The command runs in the folder of `.nexgile-dev.yaml`, and gets your variables and the two that a worker needs: `NEXGILE_RUNTIME` and `NEXGILE_ACCESS_KEY`. Keep its code beside the package and not in it, because a package has no other files. What it writes is in `.nexgile/test/worker-shop.log`. When it cannot be started or ends before a test is over, the command says why and ends with 1.

**Without a command, start it yourself**, in a debugger for example. The line `Start your worker for "shop" now` names a file with the two variables, `.nexgile/test/worker.env`, and the tests wait a minute. The variables stay the same, so the worker can go on for the next tests: `bun --env-file=refund/.nexgile/test/worker.env shop-worker/worker.ts`. It is only there for tests: `dev` and a Runtime do not know its key.

**One worker does the work of all tests**, also when they run side by side. So the function has to know in which system it works: with `{ worlds, system }`, each call says it, as `context.system` in TypeScript and `call.system` in Python. Use this address in place of your own:

```ts
run: async ({ invoice }, { system, secrets }) => {
  const ledger = system ?? 'https://ledger.example.com'
```

| `test` of a worker | When |
| --- | --- |
| `{ worlds: <address>, system: <name> }` | The functions work in a business system that is made for each test. Everything that they change there is compared, so a function that does its work twice makes the test fail, and so does a read that changes something. [What else a function changes](#what-a-test-does-not-see) is shown to you |
| `true` | The functions only calculate, or they work in a system that is there for tests. As soon as the package has an action of this connection, its tests run one after the other, and the report says that not every change was compared |
| nothing | A test never calls it |

- **No worker for real work is ever asked.** The program of the tests has an address and a key of its own, and only a worker that was started with them gets work there.
- **A worker that is not there is no result.** The test then could not run: `worker_away` when it did not come within a minute, does not ask for work any more or disappeared while it ran a function, and `worker_differs` when it offers another version, input or output than the package names. A worker that is started anew has five seconds to come back.
- **With `--before`, one worker works for both versions.** When the new package names a new version of a function, the worker has to offer the old one too, as it has to in production while both are in use.
- **A function runs in the time of the wall.** The clock of the test stands still for it, so `timeout: 1m` at a step is a real minute.

## Scripts

A [step with code](scripts.md), and a program of a [skill](skills.md), runs in a sealed box in a test too, with the same limits. With Docker on this machine there is nothing to do: `nexgile-agents test` starts the boxes with the tests that need one, and takes them away at the end. Without Docker, `boxes` in `.nexgile-dev.yaml` names a service that makes them. [More about both](scripts.md#on-your-machine).

A script that fails fails the test, with the line and what Python or JavaScript says about it. A script whose box was away has no result, and then the step is tried again as in production.

## Time

A test does not wait. When nothing is at work and the run waits until tomorrow, or for a person who answers `after: 2h`, the clock of the Runtime goes there at once.

- **`at`** says what time it is when the test begins, for a rule about a date. Without it, it is now, or up to a day later when other tests of the same start have let time pass.
- **Green yesterday, red today, and nobody has changed anything**: then the day is the first thing to look at. A test that fails says so by itself when it has no `at` and what it tests asks for the day (`today()`, `run.startedAt`): what day it was here, the day of which the case tells, and the line to write. An entry whose `valid.until` is over says "It held until 2027-12-31, and it is 2028-01-01."
- **Before it happens**: `nexgile-agents test --at 2028-02-29` runs every test without `at` as if it were that day, and `--at 2027-12-31T23:58:00Z` a moment before the year ends. Try the last day of a month, a Sunday and a day of next year before you rely on a package for long. A release needs the tests as they stand in the package, so `--report` and `--before` do not take it.
- **What does not go along with `at`**: a business system for tests, a [script](scripts.md) and a function in a [worker of yours](workers.md) have the clock of their own machine, and so has a query in which the database itself is asked for the day (`current_date`). Give them the day as an input: `today()`.
- **`within: 5s`** at an entry of `systems` is for a system that shows a change later. It is asked again until then, and only then the test has failed.
- **What a system does after its answer counts too**: at the end it does at once what it would do later. Then `systems` is asked once more, and the state is compared. So a second booking that comes late is found, and one that the system takes back. A system that goes on with the work of an action by itself, such as one that sets a refund to "paid" at night, needs an entry in `other_changes`.

## How often

A model answers differently each time. `--runs 5` runs each test five times, and one run that fails is a failed test. Three runs and more say something, one run says little.

```sh
nexgile-agents test refund --before refund-1.0.0.release.tar.gz    # better, worse, or can nobody tell?
nexgile-agents test refund --before refund-1.0.0.release.tar.gz --report refund.report.json --by person:mia@acme.test
nexgile-agents sign refund --report refund.report.json --released-by person:mia@acme.test --key-file ~/keys/mine.pem
```

- **`--before`** runs the same tests with the version that is in use now too, and [compares the two](compare-versions.md): a difference that is not larger than chance is no difference.
- **`--report`** writes the [report](test-report.md) that a release needs, with three runs of each test. When your settings name a model for `reserve`, or [a list of models](models.md#models-in-their-order) for a role, the tests run with each of them as well: a model may only step in when the release has passed them with it.
- **`--against one-agent`** lets [one agent alone](templates.md#one-agent-instead) do the same tests, and prints both beside each other. A report has this
  comparison by itself wherever several agents work on a case, so the two do not go together.
- `--json` prints everything as one object for a build server.

## What a test does not have

- **What starts a run by itself**: a schedule, an event, a message. The test starts the workflow with its `input`. An event for which a step waits [it can bring](#events).
- **Emails.** Nobody gets one, because every person in a test is made up.

## Where to look

- The log of the Runtime is `.nexgile/test/runtime.log`, and each failure names the id of its run. The next start begins it anew.
- Ctrl+C ends everything and writes no report. When something killed the command, the next start deletes the database that it left. `nexgile-agents dev --forget` deletes it too.
- When the database lets nobody in, for example because all its connections are taken, the tests wait for it for a minute, all of them together. Then they could not run (`no_database`), and the command ends with 1. Run them again when it is back. When it goes away while a test runs, the end of the test takes 30 seconds at most, and the report says that its area was not taken away.
- `nexgile-agents tests make` [writes the tests that follow from your rules and limits](make-tests.md).

In the code: the comparison is in `packages/agent-runtime/src/evals`, where it knows neither HTTP nor a database. `apps/agent-runtime/src/package-tests` gives each test an area of a real Runtime. All of them install the same release, in which nothing starts by itself, and each area adds the start of its test (`release.ts`). So a large package is written, checked and read once: one with 13 MB and 735 tests needs about 30 seconds before the first test, and then about a second for each. `apps/agent-runtime/src/test-command.ts` is what the command starts.
