---
owner: PRV-4
last_reviewed: 2027-01-01
alerts: [CompanyMapAnswersFail, DataSourcesMostAway, DataSourcesAway, DataTogetherWaiting, CompanyMapTogetherSlow, DataQuestionsLost, DataClockLate, CompanyMapDraftLate]
---
# Questions to databases and to the company map fail, wait or come late

Status: Proposed with PRV-4 (#2479). Alerts: `CompanyMapAnswersFail` and `DataSourcesMostAway` (page), and six tickets, in
`infra/observability/alerts/company-map.yaml`. Kill switches: `cloud.company_map` and `cloud.data_agent`
([kill-switches.md](kill-switches.md#cloudcompany_map)). How it works for people:
[databases that a chat can ask](../cloud/data-connections.md) and
[questions over several sources](../cloud/questions-over-several-sources.md).

## What it means

People ask their company's databases: in a chat, in Ask, on a kept page, by the clock. Each question goes to the sources
through platform-api and comes back at once; no row is kept. A question over several sources is put together in a closed
process, a small program that gets the rows, works, says the answer and ends. It is all or nothing: when one part is
missing there is a sentence that names the source and the reason, and no number.

So nothing that breaks here makes a wrong number. What people notice is that there is none, that it comes late, or that
the message of 8 o'clock does not come.

- **`CompanyMapAnswersFail`** (page): for 15 minutes more than one in ten questions ended without an answer for a reason
  of ours: `no_room` (this machine had no memory for the closed process), `lost` (the program was stopped while it
  worked), `failed` (a mistake of ours).
- **`DataSourcesMostAway`** (page): more than half of all connected databases, and at least five, did not answer their
  last check. They do not break at the same moment, so our own way out is the first suspect.

The others are tickets, and each has its own heading below. Not an alarm: one source that is away. Its organisation sees
it under **Settings, Databases** and on the page **Sources** of the company map within a minute, and the questions work
again by themselves when it answers.

## Dashboard

In Explore of Grafana (locally `http://127.0.0.1:3300`). A label is a kind or a code. No number names an organisation, a
person, a source or a question.

- How questions to one source end: `sum by (system, state, reason) (increase(data_questions_total{job="nexgile-platform-api"}[15m]))`.
- How questions in the names of the map end: `sum by (state, reason) (increase(data_across_questions_total{job="nexgile-platform-api"}[15m]))`.
- How long they take: `histogram_quantile(0.95, sum by (le) (rate(data_across_question_seconds_bucket{job="nexgile-platform-api"}[15m])))` as a whole,
  `data_question_seconds_bucket` by `system` in the sources, `data_across_together_seconds_bucket` in the closed process.
- What is going on now: `data_together_processes`, `data_together_waiting`, `sum by (system) (data_connections_open)`, `data_connections_waiting`.
- Who waits for a source, over all instances: `sum by (kind, outcome) (increase(data_turns_total[15m]))`, `histogram_quantile(0.95, sum by (le, kind) (rate(data_turn_wait_seconds_bucket[15m])))`. `kind` is `person` or `program`; many `late` or `hour` of programs is the [budget of a source](../cloud/data-connections.md#the-budget-of-a-source) at work, and no fault. `max by (system) (data_sources_slow)`: sources that get fewer questions because they answer slower than usual.
- What was read: `sum by (system) (increase(data_question_read_bytes_total[1d]))`.
- How the sources are: `max by (system, state) (data_sources)`. `away`: it does not answer. `refused`: it answers, and does not let us in or lets us do too much.
- By the clock: `max(data_clock_late_seconds)`, `sum by (state) (increase(data_clock_answers_total[1h]))`. Drafts: `max by (state) (company_map_drafts)`, `max(company_map_draft_late_seconds)`.
- Logs: Loki `{service_name="nexgile-platform-api"} | event =~ "data\\..*|company_map\\..*"`. `data.asked_across` has the id of a question, its state, reason and
  milliseconds. They hold no statement, no value and no name of a source.

**Which organisation and which source** stands in the record of questions, as a role that sees every organisation (`nexgile_system`):

```sql
select q.org_id, q.connection_id, c.system, q.state, q.reason, count(*), round(avg(q.ms)) as ms, max(q.asked_at) as last
from data_questions q left join data_connections c on c.org_id = q.org_id and c.id = q.connection_id
where q.asked_at > now() - interval '1 hour' group by 1, 2, 3, 4, 5 order by count(*) desc limit 30;
```

The same for questions over several sources: `select org_id, state, reason, count(*), round(avg(ms)) from data_questions_across where asked_at > now() - interval '1 hour' group by 1, 2, 3 order by 4 desc`.
Do not copy `statement`, `question`, `title` or `message` into a ticket: they are a customer's words.

## First 5 minutes

1. Ours or a source's? `data_across_questions_total` by `reason`. `part` is a source that gave no answer. `no_room`, `lost` and `failed` are ours.
2. One organisation or many? The statement above. One is nearly always its own database, its network or its account.
3. Did a program end? Look for `startup` lines of platform-api without a `shutdown_done` line before them, for `OOMKilled` at its pods, and whether a deploy runs ([deploy-and-rollback.md](deploy-and-rollback.md)).
4. Is there memory? `process_resident_memory_bytes`, and `data_together_processes` beside it: each closed process takes up to 1 GB, and 8 work at once in each program, or 10 when questions go to Salesforce, SAP, ServiceNow or Dynamics.
5. Is the database of the platform well? `db_pool_waiting`, [database.md](database.md). A question waits 45 seconds for it, and then ends.

## Mitigations

**`CompanyMapAnswersFail`**, by its reason:

- `no_room`: the container has no memory left. Give it more or start another one; what it needs stands in the
  [table of sizes](../agents/sizing.md). Until then people are told to ask again in a moment, and other questions go on.
- `lost`: programs are killed while they ask. See [a program that is stopped](#dataquestionslost).
- `failed`: the line `data.asked_across` with this reason has an error line beside it with the same `request_id`. If it began with a deploy, roll it back.
- Nothing helps, and the rest of the product suffers: switch `cloud.company_map` off ([how](kill-switches.md#cloudcompany_map)). Databases can still be asked one by one, and nothing is lost.

**`DataSourcesMostAway`**: try one of them from a pod of platform-api (`nc -vz <host> <port>`; the address stands in `data_connections.settings`, do not copy
it). Nothing gets out: the network, a firewall rule or the name service changed, mostly with the last change of the infrastructure. Only those behind a relay are away: see `relay_tunnels_total` and
[systems in a company's network](../cloud/inner-systems.md). Only one kind (`system`): look at the status page of that provider. Nothing has to be done afterwards: the next question to each of them, or its check, finds that it is there again.

### DataSourcesAway

The same as above with fewer of them. Find out what they have in common (organisation, `system`, region, relay). If it is one organisation, tell whoever looks after it there; the product has told them already.

### DataTogetherWaiting

More questions over several sources come than 8 processes can put together. They wait in their order and get their answer. Look at `data_across_together_seconds`: if each takes long, see the next heading. If there are simply many,
start one more instance of platform-api. Is it one organisation that asks without a pause? The statement above shows it; its limits stand at its connections.

### CompanyMapTogetherSlow

Our own work on the rows takes long. Either the machine has no processor to spare (`process_cpu_seconds_total`), or some questions bring very many rows: `select id, org_id, together, ms from data_questions_across where asked_at > now() - interval '1 hour' order by (together ->> 'ms')::int desc nulls last limit 10`.
Up to 20 seconds are allowed for each, and the closed processes stand behind everything else when the processors are busy, so pages stay quick.

### DataQuestionsLost

Whoever asked reads "The question was lost, because the platform was started anew while it ran. Ask it once more." A question that runs says every ten seconds that somebody waits for it; the next program finds one that was silent for 90 seconds and ends it.
Answers by the clock and drafts are not lost: another worker goes on with them. So find out why programs end: a deploy every few minutes, `OOMKilled`, or a probe that fails.

### DataClockLate

`data.due` looks each minute for what is due, and `data.by_clock` asks it. Look at `jobs_queue_depth{kind=~"data\\..*"}`: a long queue means that the workers do not keep up (a quarter of their places is for these), and
`jobs_dead_total{kind=~"data\\..*"}` that a job has given up ([jobs-dead.md](jobs-dead.md)). No worker at all: [platform-tickets.md](platform-tickets.md). A time that has passed for more than 12 hours is left out, and whoever ordered it is told.

### CompanyMapDraftLate

The jobs are `company_map.draft` and `company_map.draft_due`. A draft that somebody has to answer is in the state `asking` and never late. One whose source is away waits longer each time, for about eight hours, and is not late either.
Everything that a draft has found is kept, so the next worker goes on where the last one stopped.

### What breaks, and what puts itself right

Each of these was made to happen under load, alone and two at a time ([M1](../../infra/load/README.md)). Nobody got half an answer or a wrong number, nothing was done twice, and nothing of it has to be cleaned up afterwards.

| What breaks | What people read | What happens by itself | What is left for you |
| --- | --- | --- | --- |
| A source does not answer, or its line is cut in the middle | which source gave no answer and since when, and that one question tries it every half a minute | one question tries it every half a minute, so it answers again at most half a minute after it is back. One whose line was only cut is asked again with the next question | nothing |
| A source sleeps, is slow, or sends one row each second | the answer, later. After the time limit of the connection: that it took too long | the question is ended in the source too | nothing. Its owner can raise the limit of the connection |
| A source refuses the account (a new password, an account that is locked or has run out) | that the account of this connection is refused there | it is tried again after 1, 4 and 16 minutes and then every hour, so that we do not lock the account | nothing. Whoever looks after the source enters the new password, or presses **Check now** |
| A source refuses one table, or has it no more | which table it shows no more, and which thing lies in it | it is looked for again after 1, 4 and 16 minutes, an hour, and then ever more seldom | nothing. Whoever looks after the source gives the right back and presses **Check now** |
| One program that answers is killed | the page asks again at the other one and gets the one answer. In a chat: that the question was lost | the other copies go on. What the killed one had begun ends after 90 seconds | find out why: [DataQuestionsLost](#dataquestionslost) |
| The worker is killed at the full hour | nothing. Their answer comes some seconds later | the next worker goes on, and each time is said once | [no worker at all](platform-tickets.md) |
| The closed processes are killed, mostly because the container has no memory left | that the machine has no memory left at the moment, and to ask again | the next question has a new process | more memory, or one more copy: [sizes](../agents/sizing.md#the-company-map) |
| Very many questions over several sources at once | the answer, later: 8 are put together at once in each program | they wait in their order | nothing. Is it so each day, one more copy |
| The database of the platform is away for 30 seconds | the answer, later. After 45 seconds: that it is not possible at the moment | questions wait for it, and answers by the clock go on | [database.md](database.md) when it stays away |
| The disk of that database is full | that it is not possible at the moment | it goes on as soon as there is room | [database.md](database.md) |
| The runner of a chat is gone | nothing: nobody is there | the question ends, in the source too | nothing |
| The clock of one machine is three minutes wrong | nothing. Is it the one that does the jobs, kept answers come three minutes early or late | each time is said once all the same, and nobody loses a question | set the clock |
| An update while people ask, with two versions beside each other | the answer: a program that is told to end takes no new question and ends those that it has | nothing has to be done | nothing |
| The platform is made anew out of its backup | the map, kept answers, drafts and the record as they were at that moment. Open pages show it within seconds, and what somebody typed there can still be saved | answers by the clock go on from there, so what was told since the backup may be told once more. What was approved since and stands in the repository that is [the home of the map](../cloud/company-map-as-code.md#a-repository-as-the-home-of-the-map) comes back as a proposal, also out of a pull request that is merged later | [restore-database.md](restore-database.md). Tell the people who look after the map: what they approved since is missing where the map has no home, and a version number may stand for another state than in a message or a file from before |

## When to escalate

- `failed` stays after a rollback, or a number turns out to be wrong: call the owner of PRV-4, and switch `cloud.company_map` off for that organisation until it is understood.
- Somebody got an answer with rows that they may not see, a statement changed something in a source, or a value of a source stands in a log line, a label, a file or the database of the platform: switch `cloud.data_agent` off at once, and follow
  [security-incident.md](security-incident.md) and [data-breach.md](data-breach.md).
- A source is asked without a pause and its owner complains: whoever looks after the connection gives it a smaller [budget](../cloud/data-connections.md#the-budget-of-a-source), which counts at once. If nobody can, pause the connection, or switch `cloud.data_agent` off for the organisation. Questions that run there end within seconds.
