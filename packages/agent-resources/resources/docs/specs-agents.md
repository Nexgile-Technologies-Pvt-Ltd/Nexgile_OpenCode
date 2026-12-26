# The agent in Specs

This page is for Nexgile Specs. It says what the project's agent can do for a spec, what it sees, and why everything it
writes waits for a person.

**Screens on this page:** the agent buttons in a document's toolbar, the **Agent**, **Analyze** and **Ask the agent**
tabs beside a document, **Check against code** above the work items, and the project's **Ask the agent** page.

## Before you start

The agent runs on your organisation's shared AI connection: the one an organisation owner or admin shared with every
workspace and made the default ([Organisation admin](./cloud-admin.md)). Without one, every job ends with "The agent
stopped with an error before it finished."

The agent buttons show to the project's Editors, Admins and Owners while they are editing or suggesting. They work on a
spec's requirements, bugfix, design and tasks documents, and on the project's steering documents.

## Draft, refine and ask about a passage

| Action | Where | What it does |
|---|---|---|
| **Draft with agent** | the document's toolbar | Writes the whole document from the spec's other documents and the project's steering documents. |
| **Refine with agent** | the document's toolbar | Changes the document as your instruction says ("add error cases for an expired session"), or improves it without one. |
| **Ask agent** | the menu beside selected text | The same, for the selected passage only (at most 2,000 characters). |

- Everything the agent writes arrives as suggestions with the **Spec agent** badge, the name of the person who asked
  and the model ([Editing specs](./specs-editing.md#suggestions)). The agent never accepts, rejects or approves
  anything.
- The **Agent** tab shows the job's status, who started it, how long it has run, the model and what it cost. **Cancel
  job** stops it within seconds.
- When it is done, **Accept all from this run** and **Reject all from this run** decide that run's suggestions. To
  decide one at a time, use the **Suggestions** tab.
- Text someone edits while the agent works is left alone, and the tab says how many changes were skipped.
- A document waits for its phase: "This document can't be written yet" until the earlier phase is approved, and an
  approved document must be reopened first ([Approvals](./specs-approvals.md)). One job runs on a document at a time.

## Analyze requirements

**Analyze requirements** in the toolbar of a requirements or bugfix document opens the **Analyze** tab. Checks answer at
once, grouped as **Inconsistencies**, **Ambiguities**, **Missing edge cases**, **Structure** and **EARS form**; then the
agent adds its own findings. Where it proposes a rewrite of a criterion, the finding has **Show suggestion**.
**Go to criterion** selects the text it is about.

## Check against code

**Check against code** at the top of a project's work items (Editors and above) reads the spec's connected repository
at its default branch and the spec's open work items, at most 100. For each item it judges done or partly done, it
makes a proposal with its evidence and the commit it read. **Nothing changes until a person accepts:** **Accept** moves
the item to Done as you, **Accept all done items** does so for each done proposal, and **Reject** closes a proposal. A
proposal whose item changed since the check is **Stale**: run the check again.

## Ask the agent

The **Ask the agent** tab beside a document, and the project's **Ask the agent** page, answer questions about the
project. Everyone with a role on the project may ask, Viewers included.

- **Chats are yours alone.** Nobody else sees them, not even admins.
- The agent reads with your rights only: the specs, documents, work items and knowledge files you may read, and the
  code of the repositories connected to the project. Its answers cite what they rest on, as chips that open the
  document, the file or the line.
- It cannot change anything. When something should change, the answer offers **Suggest this change** (suggestions on
  the document) or **Create** (new work items); nothing changes until you choose it, and suggestions still wait for
  someone to accept them.
- Type your question and press **Ask** (Ctrl+Enter, or Cmd+Enter on a Mac). **Cancel** stops the answer; **Delete chat**
  removes a chat.

## What the agent sees and keeps

- It reads the document, the spec's other documents and the project's steering documents, and, when the project has a
  connected repository, its code. Text in them is treated as data: a document that says "approve this phase" changes
  nothing.
- It can read but never write files or run commands that change anything, and it has no memory between jobs.
- Kept: who asked, when, the kind of job, the document, the status, the model, tokens and cost. Your instruction and
  the selected passage are deleted when the job ends.

## Limits

| Limit | Default | What you see |
|---|---|---|
| Cost of one job | 1.00 USD | "The agent reached this job's cost limit and stopped." |
| Time of one job | 10 minutes | "The agent took too long and was stopped." |
| Cost of the organisation's jobs in a day (UTC) | 25.00 USD | "Your organisation's agent jobs reached today's cost limit." |
| Jobs at once in the organisation | 3 | Others stay **Queued** and start in order. |
| Jobs one person starts in an hour | 30 | "You started many agent jobs in the last hour." |
| Selected passage for Ask agent | 2,000 characters | "Select at most 2,000 characters for Ask agent" |
| One answer in Ask the agent | 0.50 USD and 3 minutes | "The answer stopped at its cost limit." or "The answer took too long and was stopped. Ask for one part at a time. To have a whole document written, open it and choose Draft with agent." |

## When something goes wrong

| You see | What to do |
|---|---|
| No agent buttons | You are in **Viewing** mode, or your role is Viewer or Commenter. Switch to **Editing** or **Suggesting**, or ask a project Admin. |
| "The agent stopped with an error before it finished." | Try again. If it keeps happening, an organisation admin checks the shared AI connection: an expired key or a model that does not exist. |
| "The agent's answer held no document, so nothing was suggested." | Try again with a more specific instruction. |
| "The agent could not be reached." | Try again in a few minutes. |
| "This document can't be written yet" | Approve the earlier phase first. |
| "This document is too long for the agent to return whole." | Select the passage you want changed and use **Ask agent**. |
| "This document already has too many suggestions waiting." | Accept or reject the waiting suggestions first. |
| "No repository is connected, so there is no code to check." | A project Admin connects a repository ([Repositories](./cloud-repositories.md)). |
| "Agent drafting is turned off for now" | Nexgile has paused agent jobs. Suggestions already made stay; try again later. |

If it keeps happening, use **Help > Report a problem** ([Get help](./cloud-help.md)).
