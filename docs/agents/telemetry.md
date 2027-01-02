# What your own systems hear

The Runtime can tell systems that you have already what it does. The place where your company keeps its logs gets the [record](record.md) as a stream. A collector that speaks OpenTelemetry gets a trace of each case, the numbers for your charts and alerts, and the log of the program. Without a setting nothing goes out.

A system that is away holds nothing up. The runs never wait for it. What it did not get waits in the database of the Runtime, and goes out when it is back.

## The record as a stream

```yaml
telemetry:
  record:
    url: https://logs.example.com/ingest
    headers: { Authorization: { env: LOGS_TOKEN } }
```

| Setting | Must | Meaning |
| --- | --- | --- |
| `url` | one of the two | Where the lines go, with `POST`. It begins with `https://` |
| `file` | one of the two | A file in place of an address. The Runtime adds lines at its end and makes it when it is not there. The folder has to be there. Another program may move the file away at any time |
| `headers` | no, each is a secret | Headers for the address, such as `Authorization` |
| `ca` | no, secret | The certificate of your own certificate authority, as PEM: `{ file: /path }`. Then only this one counts for this address |
| `certificate`, `key` | no, secrets | The certificate that the Runtime shows when the receiver asks for one. Both together |
| `requireTls` | no | `false`: the address may begin with `http://`. Only for a machine in the same closed network |
| `personalData` | no | `true`: the lines hold what went in and out of the steps, as far as the data of the case was not deleted. Without it those fields are empty, and the line says `"personalData": "left out"` |

Each line is an object as in the [export](record.md#export-it), with `kind` `run-event` or `area-event`. The body of a request is `application/x-ndjson`, packed with gzip, and has at most 1 MB of lines, unless one event alone is larger. Any answer from 200 to 299 means that the receiver has all lines of the request.

- **Nothing is missing.** Each event is noted for the receiver in the same transaction that writes it. The note goes when the receiver said that it has the event.
- **A line can come twice**, when the answer of the receiver got lost. The `digest` of a line is different for each event, so your system can leave out what it has.
- **The order.** The events of one run come in the order of their `number`, and those of an area too. The lines of several runs are mixed.
- **To check it.** `previousDigest` of each line is the `digest` of the one before it in the same run. A gap shows a line that is missing.
- **From when on.** The stream begins when the setting is there for the first time. For what was before, take the [export](record.md#export-it). When the setting is taken out, what waited is deleted.
- A receiver that answers 413 gets less at once. Of an event that is too large even alone, it gets a line with `"problem": "too_large"` that has its number and its digest and not its content. `"problem": "value_lost"` stands in the line of an event whose content is no longer in the object store.
- `"formNotKnown": true` stands in the line of an event that a newer version of the Runtime wrote, after somebody went back to an older one. It has everything that the event has.
- With `personalData: true`, personal data leaves the Runtime. What was deleted later in the Runtime is then still in your system.

## Traces

```yaml
telemetry:
  openTelemetry:
    url: https://otel.example.com
    headers: { Authorization: { env: OTEL_TOKEN } }
```

The Runtime sends OTLP over HTTP, as JSON packed with gzip, to `<url>/v1/traces`, `<url>/v1/metrics` and `<url>/v1/logs`. The settings `headers`, `ca`, `certificate`, `key` and `requireTls` are the same as for the stream of the record. `traces: false`, `metrics: false` and `logs: false` each leave one of them out.

A **case** is one trace. In it there is one span for each run, and below it:

| Span | From when to when | Its own attributes |
| --- | --- | --- |
| `run <workflow>` | From the start of the run to its end. A run that a person let go on after an error has a second one | `nexgile.result`, `nexgile.release`, `nexgile.run.started_by`, `nexgile.run.parent_id`, `nexgile.cost.usd` |
| `invoke_agent <agent>` | A call of a helper in a [team](teams.md), within the step of the agent that asked it | `gen_ai.agent.name`, `nexgile.agent.called_by`, `nexgile.step`, `nexgile.result` |
| `step <id>` | A step, with the time for which it waited | `nexgile.step` with its places in loops, `nexgile.step.kind`, `nexgile.result` |
| `chat <model>` | A call of a model, as long as it was [measured](models.md#how-long-a-model-takes). One that was not measured begins with the last thing before it in the same step | `gen_ai.*`, `nexgile.role`, `nexgile.cost.usd`. Of a measured call too: `gen_ai.response.time_to_first_chunk` and `nexgile.model.first_word` in seconds, `nexgile.model.words_per_second`, `nexgile.model.tries`, `gen_ai.usage.reasoning.output_tokens` and `gen_ai.response.finish_reasons`. When [another model of the list](models.md#models-in-their-order) answers: `nexgile.model.passed_over`, with the ones before it and why, such as `house/model-a:away`. When it is a model for [easy or hard requests](models.md#easy-requests-go-to-a-cheaper-model), or the one that says how hard a request is: `nexgile.model.level`, with `easy`, `hard` or `decides` |
| `execute_tool <tool>` | A read or an action through the gateway, with the wait for an approval. When a step [tries again](package-format.md), there is one for each try, and it begins where the one before it failed | `gen_ai.tool.name`, `gen_ai.agent.name`, `nexgile.tool.kind`, `nexgile.result`. Of a [question about tables](questions.md#how-a-question-runs) and of a read of a warehouse too: `nexgile.database.took` in seconds, `nexgile.database.stated_bytes` as the database said before, and `nexgile.database.read_bytes`. How many lines came back stands in the record |
| `question over sources` | A question over [several sources](questions-across.md), within the call of its read, from the first source to the answer | `nexgile.across.sources` with how many of them were asked, `nexgile.across.together` with the seconds that it took to put the rows together, `nexgile.result`, and `error.type` with the code when there is no answer |
| `code <language>` | A program in a [sealed box](sealed-box.md), with its wait for a box | `nexgile.code.language`, `nexgile.result`, and in seconds `nexgile.code.waited` for a free box, `nexgile.code.started` until its first line and `nexgile.code.took` of the program itself |
| `settled` | From an unknown result to the time at which it was known what had happened | `nexgile.result` |
| `approval`, `question` | From the question to the answer of a person | `nexgile.result`, `nexgile.role` (`person` when one person was asked, and not a role) |

All of them have `nexgile.area`, `nexgile.package`, `nexgile.workflow`, `nexgile.case.id`, `nexgile.run.id` and `nexgile.event.number`, with which you find the place in the [record](record.md). A span with an error has `error.type` with the code.

- **What nobody told is missing.** Not every vendor says how many tokens a model spent on thinking or took from its cache. Then the attribute is not there, which is something else than 0.
- **The first piece and the first word** are two times. The standard counts until the first piece of any kind (`gen_ai.response.time_to_first_chunk`), and a thought or the call of a tool is a piece too. `nexgile.model.first_word` counts until a person could read something, and is missing when the model wrote nothing.
- **When a span comes.** At its end. The span of a run that is still open is missing, and its steps are there already.
- **To find the slow step of a case**, open its trace and look at the steps by their length. A step whose time went into an `approval` or a `question` waited for a person.
- **At most 10,000 spans for one case.** Then comes one with the name `more is left out`, and the span of each later run says in `nexgile.trace.left_out` how many are missing.
- **After a break**, spans come late. Grafana's Tempo leaves out of its lists what comes more than two minutes after its end (its setting `ingestion_time_range_slack`). Such a trace still opens by its number.
- **What waits for more than a week** because the collector is away is given up (`events_given_up` in the log). A span that the collector refuses is not sent again (`spans_refused`).
- **The names for AI** (`gen_ai.*`) are not final in the standard. They stand in one file, [`names.ts`](../../packages/agent-runtime/src/telemetry/names.ts), and each span carries the version of that file as the version of its scope.

### What is in them

Ids, counts, times, cost, codes, and names that stand in the package. **Never** what goes in or out of a step, the words of an error, the title or the reason of an approval, a person, or the key of the case, which can be an email address. The id of a trace is a hash with a secret of the installation. A name or a code that looks like a sentence or an address is sent as `_OTHER`.

An administrator can let the traces of one area hold what goes in and out, for 31 days at most. Then the spans of that time have `nexgile.input` and `nexgile.output`, and `gen_ai.tool.call.arguments` and `gen_ai.tool.call.result` for tools. The text of a program in a sealed box is its input, with at most 8,000 characters each. They do it on the page **People and keys** of the [Console](console.md) or with `PUT /api/v1/areas/<area>/telemetry/content`, and take it back in the same place. Who did it, until when and why stands in the record of the area (`telemetry.content_on`, `telemetry.content_off`). What the collector has got stays there, also after a deletion in the Runtime.

## Numbers

For looking into the runs of one area nobody needs a system of their own: [the page Runs of the Console](console.md#finding-runs-by-everything) has charts of time, errors and cost, and numbers by tool and by model.

Once a minute all numbers go out, those of all areas together. The attribute `nexgile.area` says of which area one is.

**What happened** is counted from the events of the record, since the setting is there for the first time. Each event counts once, also when a program stops in the middle, and a restart does not begin at 0 again. Test runs do not count. A duration is a histogram in seconds.

| Name | Of what | Its attributes |
| --- | --- | --- |
| `nexgile.runs.finished`, `nexgile.run.duration` | Runs | `nexgile.package`, `nexgile.workflow`; the first also `nexgile.result` |
| `nexgile.steps.finished` | Steps | `nexgile.package`, `nexgile.workflow`, `nexgile.step.kind`, `nexgile.result` |
| `nexgile.tool.calls` | Reads and actions through the gateway, those that it refused too | `nexgile.package`, `gen_ai.tool.name`, `nexgile.tool.kind`, `nexgile.result` |
| `nexgile.tool.refusals` | What the gateway refused | As above, with `nexgile.code` in place of the result |
| `nexgile.tool.duration` | From the request to the answer, without the wait for a person | `nexgile.package`, `gen_ai.tool.name`, `nexgile.tool.kind` |
| `nexgile.across.questions` | Questions over [several sources](questions-across.md), those without an answer too | `nexgile.package`, `nexgile.result` |
| `nexgile.across.duration` | From the question to the answer, of those that got one | `nexgile.package` |
| `nexgile.across.refusals` | Those without an answer | `nexgile.package`, and `nexgile.code` with the reason |
| `nexgile.code.calls` | Programs in [sealed boxes](sealed-box.md), those that were refused too | `nexgile.package`, `nexgile.code.language`, `nexgile.result`, and `error.type` with the limit that one came to or why it was refused |
| `nexgile.code.duration`, `nexgile.code.start.duration` | Of the program itself, and from its call to its first line with the wait for a free box | `nexgile.package`, `nexgile.code.language` |
| `nexgile.approvals.ended`, `nexgile.approval.duration` | Approvals, from the question to the answer | `nexgile.package`; the first also `nexgile.result` |
| `nexgile.model.calls`, `nexgile.model.duration` | Calls of models | `nexgile.package`, `gen_ai.provider.name`, `gen_ai.request.model`; the first also `error.type` |
| `nexgile.model.first_word.duration`, `gen_ai.client.operation.time_to_first_chunk` | From the request to the first word that a person could read, and to the first piece of any kind. Only of calls that were [measured](models.md#how-long-a-model-takes). Both have the ranges that the standard names, from 0.01 to 81.92 seconds | `nexgile.package`, `gen_ai.provider.name`, `gen_ai.request.model`; the second also `gen_ai.operation.name` |
| `nexgile.model.tokens` | Tokens | `nexgile.package`, `gen_ai.provider.name`, `gen_ai.request.model`, and `gen_ai.token.type` with `input` or `output` |
| `nexgile.model.thinking_tokens` | Those of the output that a model spent on thinking, for the vendors that tell it | `nexgile.package`, `gen_ai.provider.name`, `gen_ai.request.model` |
| `nexgile.model.cost.usd` | Cost in US dollars. What was spent on thinking is in it | As above, with `nexgile.workflow` |

**How things stand** is read at the moment at which it is sent. Ages are in seconds, and 0 when there is nothing.

| Name | Meaning |
| --- | --- |
| `nexgile.runs.open` | Runs that are not over, by `nexgile.state` |
| `nexgile.approvals.waiting`, `nexgile.approvals.oldest_age` | Approvals that wait for a person, and since when the oldest does |
| `nexgile.questions.waiting`, `nexgile.questions.oldest_age` | The same for questions |
| `nexgile.actions.unknown`, `nexgile.actions.unknown_oldest_age` | Actions of which nobody can say whether they happened |
| `nexgile.troubles.open` | Problems that no operator took note of, by `nexgile.code` |
| `nexgile.schedules.late` | How late the start of a schedule is that should have begun |
| `nexgile.watch.last_look_age` | How long ago the Runtime looked whether the tools of a connected MCP server, or the skills of an [agent of another platform](other-agents.md#when-the-card-changes), are still the same: of several, the one that waits longest. Missing when no active package needs one |
| `nexgile.telemetry.waiting`, `nexgile.telemetry.oldest_age` | What a receiver has not got yet, by `nexgile.receiver`. Not for each area |

When the collector is away, the numbers of that time are missing in your charts. The counts are right again with the next ones.

## Charts and alerts

Both are files of this repository, for Grafana and Prometheus. Prometheus writes the names above with `_`, a duration with `_seconds` and a count with `_total`: `nexgile.tool.calls` is `nexgile_tool_calls_total`.

- **The dashboard "Nexgile: agents"**, [`agents.json`](../../infra/observability/dashboards/agents.json). In Grafana: Dashboards, New, Import. It begins with the runs that are over. Sort them by their duration and open the trace of the slowest: each step is a bar on a line of time, and the longest bar is the slow step.
- **The alerts**, [`agents.yaml`](../../infra/observability/alerts/agents.yaml), as rules of Prometheus. Each names a page that says what it means and what to do:

| Alert | When | Who is called |
| --- | --- | --- |
| [`AgentActionUnknown`](../runbooks/agent-action-unknown.md) | For ten minutes nobody can say whether an action happened | Somebody in the day |
| [`AgentGatewayRefusesAll`](../runbooks/agent-gateway-refuses-all.md) | In half an hour at least five reads and actions of an area were refused, and none was let through. A stop that a person set, and the no of an approver, do not count | At once |
| [`AgentWatchStopped`](../runbooks/agent-watch-stopped.md), [`AgentScheduleLate`](../runbooks/agent-watch-stopped.md#a-schedule-is-late) | Nobody looked at the tools of a connected server for three hours, or a schedule is 15 minutes late | Somebody in the day |
| [`AgentRunsFail`](../runbooks/agent-runs-fail.md) | More than 5 % of the runs of the last hour failed or came too late, and at least three of them | Somebody in the day |
| [`AgentApprovalWaits`](../runbooks/agent-work-waits.md), [`AgentQueueLong`](../runbooks/agent-work-waits.md#many-runs-wait-for-their-turn) | An approval waits for more than a day, or 100 runs wait for their turn for 15 minutes | Somebody in the day |
| [`AgentRuntimeSilent`](../runbooks/agent-runtime-silent.md) | No numbers come any more. Then no other alert can come either | At once |
| [`AgentTelemetryWaiting`](../runbooks/agent-telemetry-waiting.md) | A receiver has not taken anything for 15 minutes | Somebody in the day |

When you use another tool than Prometheus, take the conditions from the same file. **Without any such tool**, the Runtime tells people itself, by email, in Microsoft Teams or Slack and with a webhook: [alerts](alerts.md). Where both ask the same, both have the same numbers.

**To try it on your machine** you need Docker, for Grafana only:

```sh
docker compose -f infra/compose.yaml --profile otel up -d otel   # Grafana with a collector, at http://127.0.0.1:3300
bun run agents:dev --telemetry --detach                          # the Runtime sends to it
```

The dashboard is there already, in the folder "Nexgile".

## The log

Each line that the program writes to its standard output goes to the collector too: `event` as the text, `level` as the severity, and the other fields as attributes. They are names, ids, codes and times, never a text from a run ([runtime.md](runtime.md#the-log)). The lines go out every five seconds. When the collector is away, 5,000 lines wait in memory. Then the oldest are given up, and `log_lines_given_up` says how many. The standard output has all of them.

## The decision record

A workflow that decides about a person says so in the package, with `decides_about` ([package-format.md](package-format.md)). Each run of it that is over then has a **decision record**: one document for the person about whom was decided. Nothing in it was written by a model for it. It is put together from the record of the run and from the words of the package, each time that somebody opens it.

| Address, below `/api/v1/areas/<area>/runs/<run>` | Gives |
| --- | --- |
| `GET /decision` | The document as JSON (`"format": "nexgile.decision-record/v1"`) |
| `GET /decision/page?language=en` | A page to print or to save as PDF, in English or in German (`de`) |

The page of the run in the [Console](console.md) has a link to it. The first sheet is for the person: what was decided and when, the reasons, who decided (a rule or a person), what an AI did, the data with where each value came from, who can look at the decision again, and how to ask for that. The second sheet is for the people who work here: the run, the release, the names of those who decided, and the last event of the record from which the document was made.

- **Who can read it**: `operator`, `auditor`, and who has the role that the package names for the review (`decides_about.review.by`). An operator does not read one that rests on data that was read with the own access of a person ([the rule](database.md#who-reads-what-was-read)). Everybody else gets a no that is the same for every run.
- **Nobody sends it out.** A person gives it to the person about whom was decided. The words of an approval and the values of the case stand in it, so read it before it leaves the house.
- **It is only as clear as the package.** The person reads the `message` of the `end` step, the title and the description of the rule, the words of its output, the titles of the fields and of the steps, and `review.how`. Write these for somebody outside. The texts of the package stay in its own language, also on the German page.
- **It says on what the decision rests**, and not everything that happened. When a person lets a failed step go again and it goes well, that it had failed is no reason any more, nor is what was decided because of that. When people are asked once more, their last word counts. The record of the run has all of it, and the second sheet keeps who took part.
- **There is none** while the run goes on (409), after the personal data of the case was deleted, and when the files of the release are gone (404, with the reason).

## When a receiver is away

The Runtime tries again after a second, then after two, and so on up to once a minute. It says it at once and then once an hour:

- in the log: `receiver_away` with a `code`, and `receiver_back` when it works again;
- in the problems of each area that has something waiting: `telemetry.away`. It goes away by itself when the receiver takes something again.

| `code` | Meaning |
| --- | --- |
| `connection` | Nobody answers at the address |
| `timeout` | No answer within ten seconds |
| `certificate` | The certificate of the receiver is not signed by somebody that the Runtime trusts, is for another name, or has ended. Set `ca` |
| `handshake` | No encrypted connection. Often the receiver wants a certificate from the Runtime: set `certificate` and `key` |
| `proxy` | The proxy (`network.proxy`, or `HTTPS_PROXY` of the environment) does not let it through |
| `host_refused` | The settings have a list `network.only`, and the host of the receiver is not in it |
| `http_401`, `http_503` and others | The receiver answered with this number. An address that sends the caller elsewhere (`http_301`) is not followed |
| `file_enoent`, `file_eacces`, `file_enospc` | The folder is not there, the program may not write there, or the disk is full |

Of several programs on one database, one sends. When it ends, another goes on, at the latest after a minute.
