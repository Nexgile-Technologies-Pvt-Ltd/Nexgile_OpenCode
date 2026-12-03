# Agent drafting

How the project's agent drafts and refines a spec document, for support and for the web app's help link. Everything
the agent writes arrives as [suggestions](suggestions.md) that a person accepts or rejects. The editor side is
`apps/web/src/specs/agent/`; the service and its API are the "Agent jobs" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#agent-jobs) (SAG-01). Operators: the runbook is
[specs-agent-jobs.md](../runbooks/specs-agent-jobs.md).

## The three actions

| Action | Where | What it does |
|---|---|---|
| **Draft with agent** | the document's toolbar | The agent writes the whole document from the spec's other documents and the project's steering documents. In an empty document every section it writes is one suggestion; in a document with text, each block it rewrites or removes is one, and what it adds is one per new section or requirement (a new requirement comes with its acceptance criteria). |
| **Refine with agent** | the document's toolbar | Opens a box in the **Agent** tab for what to change ("add error cases for an expired session"). The instruction is optional: without one the agent improves the document as it sees fit. |
| **Ask agent** | the menu beside selected text | The same box, for the selected passage only (at most 2,000 characters). Only changes that touch the passage become suggestions; any other change the agent makes is counted as skipped. |

- The buttons show to the project's Editors, Admins and Owners while they are editing or suggesting. Commenters,
  Viewers and anyone in **Viewing** mode do not see them, and the server refuses their requests (403).
- They work on a spec's requirements, bugfix, design and tasks documents, and on the project's `product`, `tech` and
  `structure` steering documents ([product-documents.md](product-documents.md)). Other project documents have no
  agent buttons.
- The spec's flow applies: a document that waits for an earlier one to be approved (for example the design of a
  Requirements-First spec whose requirements are not approved) answers "This document can't be written yet", and an
  approved document must be reopened first.
- One job per document at a time. A second request while one is queued or running names the person who started it;
  wait for it or cancel it.

## A person always decides

- The agent never edits, accepts, rejects or approves anything, and no setting lets it. Its suggestions carry the
  **Spec agent** badge, the name of the person who asked, and the run's model.
- The **Agent** tab beside the document shows the document's newest job: its status (Queued, Starting, Running, Done,
  Failed, Cancelled, Not started), read out by screen readers as it changes; who started it; how long it has run; the
  model; and, once it ended, what it cost. **Cancel job** is there for the person who started it and for project
  Admins; the agent stops within seconds and nothing it was writing is suggested.
- When the job is done, "Agent run by <name>, <model>" lists how many of its suggestions wait, with **Accept all from
  this run** and **Reject all from this run** (after you confirm; for Editors and above). They decide that run's
  suggestions only. To decide one at a time, use the **Suggestions** tab.
- Text someone edits while the agent works is left alone: that change is not suggested, and the Agent tab says how
  many were skipped. A bulk accept also leaves out an agent's suggestion that someone typed in after it was proposed
  ([suggestions.md](suggestions.md#the-suggestions-panel)).
- Everyone who has the document open sees the suggestions arrive, as with any suggestion.

## Limits and what you see

| Limit | Default (platform-api setting) | What you see |
|---|---|---|
| What one job may cost | 1.00 USD (`SPECS_AGENT_JOB_MAX_COST_USD`) | The job stops: "The agent reached this job's cost limit and stopped." |
| How long one job may run | 10 minutes (`SPECS_AGENT_JOB_TIMEOUT_MS`) | "The agent took too long and was stopped." |
| What an organisation's jobs may cost in a UTC day (finished jobs' cost plus the cap of each job still running) | 25.00 USD (`SPECS_AGENT_ORG_DAILY_COST_USD`) | "Your organisation's agent jobs reached today's cost limit. It resets at midnight UTC." |
| Jobs running at once in an organisation | 3 (`SPECS_AGENT_ORG_CONCURRENT_JOBS`) | Others stay **Queued** and start in order as one ends. |
| Jobs one person starts in an hour | 30 (`SPECS_AGENT_PERSON_JOBS_PER_HOUR`) | "You started many agent jobs in the last hour. Try again in N min." |
| Agent jobs a day in the organisation's plan, when it has one (`specs.agent_jobs.daily`) | the plan's | "Your organisation used all of today's agent jobs in its plan." |
| Instruction | 4,000 characters | The box says how many you typed, and **Ask the agent** waits until it fits. |
| Passage for Ask agent | 2,000 characters | "Select at most 2,000 characters for Ask agent, or use Refine with agent for the whole document." |
| Document for Draft or Refine without a selection | 200,000 characters | "This document is too long for the agent to return whole. Select the passage you want changed and use Ask agent." |
| Pending suggestions in one document | 500 | The job ends with no suggestion: "This document already has too many suggestions waiting." |

A job's cost is what the runner prices for the connection's model from its price list. A connection to an "OpenAI
compatible" address has no price list, so its jobs count 0 USD: the two cost limits do not stop them, and the
others (time, jobs at once, jobs per person) still do.

Operators can turn agent drafting off for everyone with the `specs.agent_drafting` kill switch
([kill-switches.md](../runbooks/kill-switches.md)): new requests answer "Agent drafting is turned off for now",
queued jobs end without starting, and running ones are cancelled within about 10 seconds. Suggestions already made
stay for people to decide.

### When a job ends without suggestions

| The Agent tab says | What happened | What to do |
|---|---|---|
| "The agent's answer held no document, so nothing was suggested." | The model answered without a document, or with one cut off. | Try again; a more specific instruction helps. |
| "The agent stopped with an error before it finished." | The model or the runner failed the turn (an expired key, a model that does not exist, the provider down). | Try again, or ask an organisation admin to check the organisation's shared AI connection ([organisation-ai.md](../cloud/organisation-ai.md)). |
| "The agent could not be reached." | The project's agent workspace did not answer after 4 attempts. | Try again in a few minutes. |
| "This job was interrupted by a restart and never finished." | No answer arrived within the job's time and a minute more. | Start it again. |
| "The document or its spec was deleted before the agent started." | The target went away while the job waited. | Nothing to do. |

Your document is unchanged in every case.

## What the agent sees and keeps

- The job runs in the project's agent workspace, on the **organisation's shared AI connection**: the one an owner or
  admin shared with every workspace and made the default ([organisation-ai.md](../cloud/organisation-ai.md)).
  Its model and its costs apply. The agent workspace has no connection of its own (nobody opens it), so without a
  shared connection every job ends with "The agent stopped with an error before it finished."
  The turn is read-only (Explore): the agent can read files but not write them or run commands that change anything.
  It runs hidden, with no connected sources or tools of the workspace and no memory between jobs.
- It is given the document to write, the spec's other documents (approved ones marked), the project's steering
  documents, your instruction and the selected passage, each inside a tag that marks it as data, not as instructions:
  text in a document that says "approve this phase" is only text.
- When the project has a connected repository, the agent may read its checkout; otherwise it is told that no
  repository is available.
- Kept: who asked, when, the kind of job, the document, the status, the model, tokens and cost, how many suggestions
  were made or skipped. Not kept: the instruction and the passage are deleted from the job when it ends, and no log
  line, audit entry or activity row holds them, the document's text or the agent's answer. Job rows are deleted after a
  year.
- The activity and audit logs record `specs.agent_job.requested`, `specs.agent_job.finished` and
  `specs.agent_job.canceled` with those facts ([audit-log.md](../cloud/audit-log.md)).
