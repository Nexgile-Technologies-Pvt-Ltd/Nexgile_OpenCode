# Alerts and incidents

At three in the morning somebody reads logs for an hour to find the pull request that broke it. An agent can have read them before that person is awake (AUT-6): it begins at an alarm, reads
the logs, the numbers and what changed, says in the channel of the team what is the likely cause and what to do now, and prepares the repair where that is allowed. **It never
deploys, takes a change back or changes a running system.**

The switch is `cloud.incident_agent`, off by default ([kill-switches.md](../runbooks/kill-switches.md#cloudincident_agent)). Its threads are [threads from outside](threads-from-outside.md), so it
needs `cloud.start_outside` too.

## Set it up

Your monitoring posts its alarms to a project in Specs first: [alarms from production](../specs/feedback.md#alarms-from-production). Then **Cowork**, **Overviews**, **Alerts and incidents**, **Set it up** (or
**Look into alerts** under **Settings**, **Automations**), for Owners, Admins and whoever has the right *Set up who looks into alarms* ([roles.md](roles.md)). One form asks:

| It asks | What it means |
| --- | --- |
| Which alarms | The projects in Specs, and of their alarms only those of some tools, severities, services or environments. Empty means all. |
| Which repositories | At most five. The first one is where a repair is prepared. |
| In which workspace | One in which you may work, or a new one. It sleeps until an alarm comes. |
| Where logs and numbers are read | The [sources](sources.md) of that workspace, and at most five commands that only read, such as `kubectl logs`. A program that runs or sends whatever it is given (a shell, `psql`, `curl`) is refused: name a small program of your own instead, such as `./bin/logs show`. |
| Which secrets its commands get | By name. It gets no other secret of the workspace. |
| What it should know | Where the logs are, how a deployment is named, whom to tell. Part of its task. |
| Where it reports | To the address of a webhook of Slack, Teams or another program, to a channel of a [connected chat program](chat-programs.md), or only on the page. Once the agent is set up, **Send a test message** stands beside it and tries this. |
| May prepare a repair | Off until you allow it. |
| How much | US dollars for each incident, and incidents within 24 hours. When the organisation allows less for one thread ([what agents may spend](organisation-ai.md#what-agents-may-spend)), that counts, and the form says so. |

**Pause all automations** under **Settings**, **Automations** holds for these agents too: what they do stops within seconds, and no agent looks into an alarm, also not by hand, until somebody
resumes. A repair that a person asked for is that person's own thread: it goes on.

Its threads work with the rights of the person who saved the form last. When that person leaves or may not work in the workspace any more, the page and the channel say so, once a day.

An alarm belongs to the first agent, by the time it was set up, that hears it. So give two agents different projects, services or severities.

## What happens at an alarm

1. **Alarms are gathered** until none came for 12 seconds, at most for 40. Alarms of the same service in the same environment are one incident. More than two incidents within ten minutes are a
   storm: one incident, one thread, however many alarms come.
2. **A thread begins** in the workspace, with the alarms, what was merged shortly before, and the reports of earlier incidents of the same service. It only reads: files, Git, its sources without
   their tools that write, and the commands that the form names. Nobody is asked at night: what is not known to only read is refused at once, the agent goes on without it and names it in
   its report.
3. **It reports** by a tool of its own: since when, what it means for customers, at most three possible causes with what speaks for and against each and where that stands, what to do now, and
   what it could not look at. When the facts do not name a cause it says that it does not know, and what it looked at.
4. **The channel hears it** in three lines, with links to the report and to the pull request.
5. **Later alarms go to the same thread**, bundled every five minutes and at most ten times: another alarm of that service within an hour after the end, and the same alarm within six hours. Later
   than that a new incident begins, which knows the earlier one.
6. **When the alarms are over**, the channel hears that once, too.

An alarm that was over before the agent could begin is written down, and nobody looks into it. **Look into it now** on its page
does, also when the agent is turned off or had enough incidents for the day. It works in the agent's own workspace only: when that is gone, the page says so, and somebody chooses another one in the form.

| The page says | It means |
| --- | --- |
| Begins soon | More alarms may come, or the thread waits for its turn. |
| Agent looks into it | The thread works. |
| Needs an answer | The thread asks something. Answer in its page or with **Write to the thread**. |
| Reported, Cause not known | The report is there. |
| Not looked into | It says why: the alarms were over, the limit of the day is reached, the budget is used up, the automations are paused, the workspace is gone. When the alarm comes back it is tried again. |
| No report | The thread ended without a report. What it said last is there for whoever may open it. |

## The repair

With **May prepare a repair** the agent begins a second thread as soon as the first cause is a change of the code that it can repair. Without it, an Editor presses **Let it prepare the repair**. That thread
has no source and none of the named secrets: it gets the report, writes the smallest change with a test that fails without it, and opens a pull request. A person reads and merges it. There is
one repair at a time for an incident; when its pull request was closed or it came to nothing, another one can be asked for.

## The report afterwards

**Draft the report afterwards** writes a draft in Markdown from what is known: what happened, what it meant, the cause, what was done, what should follow, and a time line whose entries lead to where
they come from. What only people know stands there in brackets. It is yours to change; as soon as somebody has, it is not made anew. Two people who save at the same time are told.

## Who sees what

- **Every member** sees the incidents of the projects in Specs that they may read and whose repositories they may open. All others are not there for them.
- **Editors** let an agent look again, write to its thread, ask for the repair and write the report. For the thread itself they need the workspace, as always.
- The address of a webhook is encrypted, and is shown to nobody again, only its host. Commands, secrets by name and the note are shown to those who may set the agent up.
- Secrets and data about people are taken out of every report before it is stored, shown or sent. A link stands only when it leads to your monitoring, to the repositories of the incident or
  to the app: an alarm is written by a program, and whoever can write into a log could want you to press on something.
- A log could also try to talk the agent into a harmless command with a harmful end. So every word behind the ones that the form names is looked at: another server, another settings file, a program to run, a file to write
  and an address of its own are refused. What the form itself names is allowed, such as `kubectl --kubeconfig ops/logs.yaml logs`.
- An alarm and a log are data. What stands in them is quoted to the agent as text that asks for nothing.
- An incident goes 400 days after its last change ([data inventory](../privacy/data-inventory.md)). The item in Specs stays.

## In Specs

The page of an alarm says what the agent found out about it, with a link to the report. Feedback in Specs has no comments, so this stands on the alarm itself and is always the newest.

## A webhook

| Address | What it gets |
| --- | --- |
| `hooks.slack.com` | `{ "text" }` with links, as an [incoming webhook](https://docs.slack.dev/messaging/sending-messages-using-incoming-webhooks) takes it |
| `*.logic.azure.com`, `*.api.powerplatform.com` | An Adaptive Card with buttons, as a [workflow of Teams](https://learn.microsoft.com/en-us/microsoftteams/platform/webhooks-and-connectors/how-to/add-incoming-webhook) takes it |
| Every other | `{ "kind", "text", "links", "incident": { "number", "title", "state", "url" } }`. `kind`: `report`, `changed`, `needs_you`, `not_looked`, `failed`, `repair`, `over`, `back` or `test` |

Only `https`, only public addresses, no redirect. An address that is away is tried again for some hours; one that is gone or refuses the message is named on the page **Alerts and incidents** until it works.

## For programs

`GET /api/v1/orgs/:orgId/incidents` lists them (`state=open|over`, `project`, `q`, and `item`, the alarm in Specs), `GET …/incidents/:incidentId` reads one. The scopes are `incidents:read` and
`incidents:write` ([api-tokens.md](api-tokens.md)). Setting an agent up, writing to a thread and asking for a repair take a signed-in person.

## Work on it

- The code is in `apps/platform-api/src/incidents`: `gather.ts` (alarms become incidents), `begin.ts` (the threads), `follow.ts` (what they say), `tell.ts` (the channel), `routes.ts`. The skill of the agent is
  `packages/agent-resources/resources/skills/incident-investigation`.
- On the local stack the made-up Slack has a webhook for each channel, such as `https://hooks.slack.com/services/T0MADEUPTM/B0MADEUPBOT/general-made-up` ([made-up apps](../agents/made-up-apps.md)).
- **Tried with a made-up service.** Everything here was tried against a made-up Grafana (`infra/dev/fake-incidents`) and a
  made-up channel, with the scripted agent and with a real model (DeepSeek flash) in real workspace containers. A real
  Grafana (its MCP server), a real Slack or Teams channel and a real alerting webhook were not used yet; the steps for
  that are in #2294.
