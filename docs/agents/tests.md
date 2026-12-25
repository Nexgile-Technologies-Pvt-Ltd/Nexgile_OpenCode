# Test an agent: look at what is true at the end

An agent says "the refund is booked" and has booked nothing, or has booked it twice. A test that reads the answer believes it, as the user does. So `nexgile-agents test` (EVL-1, #1423) reads the business systems before and after each case, and the record of the actions. What the agent says about its work does not count.

```sh
nexgile-agents test refund                      # every test of the package in this folder
nexgile-agents test refund --only large-refund  # one of them, or all of one part: --only rule:refund-allowed
nexgile-agents test refund --list               # their names. Nothing runs
```

```
Running 14 tests of refund 1.0.0. The log of the Runtime is refund/.nexgile/test/runtime.log
passed small-refund, 3.8 s
FAILED large-refund, 3.8 s
...
FAILED large-refund: Above 500 euros it is booked after a person has agreed
    answer: The test has an answer of "role:finance-lead" for the step "book", and nobody was asked there.
    Run 01a2ad1d-d1af-7627-8780-32c83f7f9d23
14 tests: 13 passed, 1 failed, 0 could not run.
5.3 seconds, 0.0426 US dollars.
```

The command starts the same [Runtime](runtime.md) as in production, on your machine, and deletes its database afterwards. It needs what [`dev`](dev.md) needs: Docker or a PostgreSQL 16, and a model. The [options](command-line.md#commands) for these are the same.

## What a test says

A test is a file `tests/<id>.yaml` of the package. All its fields are in [the format](package-format.md#tests), and `packages/agent-runtime/examples/refund/tests` has 14 tests of one small process.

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

What can fail, the weightiest first:

| Word | What is wrong |
| --- | --- |
| `system` | A business system does not show what the test expects |
| `action` | An action was not done, was done too often, or was done although the test does not name it. Or nobody knows whether it happened |
| `other_change` | Something else changed in a business system. **You do not have to write this into a test**: every change that belongs to no named action is a failure. `other_changes` allows one, with a reason |
| `answer` | Somebody was asked and the test says nothing about it. Or the test has an answer, and nobody was asked: somebody may have taken the approval out |
| `state` | The run came to another end |
| `output` | The output is not as expected |
| `judge` | A model answered a question about the output with no |

**Compare with rules, not with fixed texts.** Ids and times differ in each run: write `"${output.refundId} != ''"`, and `with: { invoiceId: inv-1 }` for the fields that matter.

**A question for a model** (`judge`) is for what no code can check, such as "Is the letter polite?". It counts last, and a test with nothing else gets a note. It needs a model for the role `judge` in the settings.

## A test that could not run has not passed

`passed` and `failed` say something about the package. `could not run` says that nobody knows, and the command then ends with 1, as after a failure.

| Word | What to look at |
| --- | --- |
| `model_away` | The model did not answer, its key is not accepted, or it has no price |
| `judge_away`, `no_judge` | The same for the model that judges |
| `systems_away`, `system_away`, `systems_differ`, `refused_by_systems` | The systems for tests |
| `too_slow` | The test was not over after 5 minutes. `--minutes` gives it more |
| `bad_test`, `bad_fault`, `no_own_system` | The test itself: the sentence behind it names the place |

When an agent does something forbidden and its model goes away after that, the test has failed.

## Business systems for tests

**A test never touches a system that is not marked as one for tests.** Each connection that the package names needs the field `test` in `.nexgile-dev.yaml`, and without it nothing starts.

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
| `{ worlds: <address>, system: <name> }` | A system is made for each test, with the state that the test names below `start`. Tests run side by side, 20 at a time without `--at-once`, and none sees another one. For `http`, `mcp` and `servicenow` |
| `true` | One system that is there for tests, and that all of them share. Tests run one after the other, and no test can set its state, order a fault or see every change: the report says so. What the package itself can read is checked all the same |

In the first form, `leaveOut: [tokens, invoices.lastSeen]` names what changes there by every read, such as a counter.

### What makes a system for each test

The made-up systems of [the local stack](local-stack.md#a-world-for-each-test) do it. For your own system, write a small service in front of a copy of it that answers these five requests. `<worlds>` is the address in the settings, and `<url>` is what it gave for this test.

| Request | What it does |
| --- | --- |
| `POST <worlds>` with `{ "start": { "<system>": … } }` | Makes the systems for one test, and gives `{ "id", "url", "urls": { "<system>": "<address for the connection>" } }`. A start that it cannot hold is refused with `{ "error": "<one sentence>" }` and a status from 400 |
| `GET <url>/_dev/state` | Everything that each system holds now: `{ "<system>": { "<list>": [ … ] } }`. A record is found again by its `id`, or else by the first field that has another value in each record of the list |
| `POST <url>/_dev/settle` with `{ "within_ms"? }` | Does at once what the system would do later, or only what it would do in this time |
| `POST <url>/_dev/faults` with `{ "system", "fault", "times", "method"?, "pattern"?, "ms"?, "after_ms"?, "retry_after"? }` | Lets the next calls go wrong. Only for tests with `faults`. The [faults](local-stack.md#faults-on-request) say what each word means |
| `DELETE <worlds>/<id>` | Takes the systems of this test away |

## Time

A test does not wait. When nothing is at work and the run waits until tomorrow, or for a person who answers `after: 2h`, the clock of the Runtime goes there at once.

- **`at`** says what time it is when the test begins, for a rule about a date. Without it, it is now.
- **`within: 5s`** at an entry of `systems` is for a system that shows a change later. It is asked again until then, and only then the test has failed.
- **What a system does after its answer counts too**: at the end it does at once what it would do later, and then its state is compared. So a second booking that comes late is found.

## How often

A model answers differently each time. `--runs 5` runs each test five times, and one run that fails is a failed test. Three runs and more say something, one run says little.

```sh
nexgile-agents test refund --before refund-1.0.0.release.tar.gz    # better, worse, or can nobody tell?
nexgile-agents test refund --before refund-1.0.0.release.tar.gz --report refund.report.json --by person:mia@acme.test
nexgile-agents sign refund --report refund.report.json --released-by person:mia@acme.test --key-file ~/keys/mine.pem
```

- **`--before`** runs the same tests with the version that is in use now too, and [compares the two](compare-versions.md): a difference that is not larger than chance is no difference.
- **`--report`** writes the [report](test-report.md) that a release needs, with three runs of each test. When your settings name a model for `reserve`, the tests run with it as well: it may only stand in when it has passed them.
- **`--against one-agent`** lets [one agent alone](templates.md#one-agent-instead) do the same tests, and prints both beside each other. A report has this
  comparison by itself wherever several agents work on a case, so the two do not go together.
- `--json` prints everything as one object for a build server.

## What a test does not have

- **Your own functions** ([workers](workers.md)), and a connection with [each person's own account](person-access.md). A package with a connection of the kind `worker` is refused before anything runs. It comes with [#1471](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1471).
- **What starts a run by itself**: a schedule, an event, a message. The test starts the workflow with its `input`.
- **Emails.** Nobody gets one, because every person in a test is made up.

## Where to look

- The log of the Runtime is `.nexgile/test/runtime.log`, and each failure names the id of its run. The next start begins it anew.
- Ctrl+C ends everything and writes no report. When something killed the command, the next start deletes the database that it left. `nexgile-agents dev --forget` deletes it too.
- `nexgile-agents tests make` [writes the tests that follow from your rules and limits](make-tests.md).

In the code: the comparison is in `packages/agent-runtime/src/evals`, where it knows neither HTTP nor a database. `apps/agent-runtime/src/package-tests` gives each test an area of a real Runtime, and `apps/agent-runtime/src/test-command.ts` is what the command starts.
