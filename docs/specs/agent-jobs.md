# Agent drafting

How the project's agent drafts and refines a spec document, analyzes requirements and checks work items against the
code, for support and for the web app's help link. Everything the agent writes arrives as [suggestions](suggestions.md)
or status proposals that a person accepts or rejects. The editor side is
`apps/web/src/specs/agent/`; the service and its API are the "Agent jobs" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#agent-jobs) (SAG-01). Operators: the runbook is
[specs-agent-jobs.md](../runbooks/specs-agent-jobs.md).

## The three actions

| Action | Where | What it does |
|---|---|---|
| **Draft with agent** | the document's menu, and the bar above a document that is not written yet | Opens a box in the **Agent** tab where you may pick sources and say what the draft should cover (both optional); **Draft** starts the job. The agent writes the whole document from them, the spec's other documents and the project's steering documents. In an empty document every section it writes is one suggestion; in a document with text, each block it rewrites or removes is one, and what it adds is one per new section or requirement (a new requirement comes with its acceptance criteria), also where it goes on from a template's empty requirement that it filled in. Where only words of a block change, these words are marked and nothing else of it; items that a list gets at its end, or loses, are marked alone. |
| **Refine with agent** | the document's menu | Opens a box in the **Agent** tab for what to change ("add error cases for an expired session"). The instruction is optional: without one the agent improves the document as it sees fit. |
| **Ask agent** | the menu beside selected text | The same box, for the selected passage only (at most 2,000 characters). Words that wait there as a suggestion are not part of it: the agent reads the document as it stands. Only changes that touch the passage become suggestions; any other change the agent makes is counted as skipped. |

- The bar stands on the document that waits for approval. A Quick Spec has none, so there it stands on the first document
  that nobody wrote, once no suggestion waits in the ones before it.
- For a document that is not written yet it is a card over the panel, **Nothing is written here yet**. Its **Draft with agent** asks
  the agent at once, in a new chat, with the same words as [Get started](getting-started.md). Pressed again while the agent
  writes, it opens that chat. Where words of yours stand in the agent's box, the request joins them there, and you send it
  yourself. The box with the sources is in the page's menu under the same name; while it is open it has the
  whole **Agent** tab, and **Cancel** brings the chat back. The card opens it too while the agent may not write in the chat.
- The buttons show to the project's Editors, Admins and Owners while they are editing or suggesting. Commenters,
  Viewers and anyone in **Viewing** mode do not see them, and the server refuses their requests (403).
- The box of Draft and Refine has **Use these sources** (GRN-6): pick up to 20 knowledge files, documents or work
  items for the agent to read first. Without a search it lists the project's and the organisation's Ready knowledge
  files; type two characters or more to search files by name and the project's documents and work items (the
  document you are drafting is left out). Each one is a checkbox; picked ones show above the search with a button
  that takes them away. Enter in the search field does not start the job.
- **The numbers of criteria stay.** Designs, tasks and tests name a criterion by its number, so a new one goes after the
  last one of its list, with the next number, also when it is about one in the middle ("add one after this one"). A
  criterion that goes leaves its number free; only without the first one of a list is the list written again. The same
  holds for the rules of a feature document that have an ID. A list whose order has a meaning of its own, such as steps,
  is suggested as a whole when an item comes between two others.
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
  model; and, once it ended, what it cost, also when somebody canceled it: what its turn had cost until then counts in the
  day as well. **Cancel job** is there for the person who started it and for project
  Admins; the agent stops within seconds and nothing it was writing is suggested.
- **Where the agent had to guess** (GRN-6): a draft or refine that had to assume something nothing it read said (a
  number, a limit, a rule, a name, a behaviour) leaves a comment on that passage saying what it assumed and what
  would confirm it, by "<your name>'s agent", next to its suggestions. The status line counts both ("Draft: Done, 3
  suggestions, 2 guesses") and **Open comments** shows them. At most 10 a job; a guess whose words are not in the
  document, or that holds something like a password or a key, is left out. Reply, resolve or correct the passage as
  with any comment ([comments.md](comments.md)). A guess on text of a suggestion you reject stays as a comment whose
  text is gone.
- **Requirements in full depth** (DPH-4, while the switch `specs.full_depth` is on for the organisation; off by default):
  Draft and Refine of a whole requirements document go through the project's
  [list of cases](templates.md#the-cases) for every requirement.
  - **A long document comes in parts.** The agent lists its requirements first and writes a few at a time, in one job with one
    limit of cost and time. When that limit ends the job in a later part, what was written whole is suggested, and the
    **Agent** tab names the requirements of the list that are missing.
  - **What no source answers is a question at its requirement**, not a guess in the text: a comment by "<your name>'s agent" with
    the reason and up to three answers. The tab says how many there are, and **Open comments** shows them. An answer writes its
    criterion. Taken while the text of the draft still waits for you, it waits as well, and goes in once that text is accepted
    and you press it again. What stands open is not asked a second time, by the next draft either, and what somebody closed is not
    asked again at the same words.
  - **How each requirement stands with the cases** is kept, as after an answer of the chat ([checks.md](checks.md#is-it-complete)).
- When the job is done, "Agent run by <name>, <model>" lists how many of its suggestions wait, with **Accept all from
  this run** and **Reject all from this run** (after you confirm; for Editors and above). They decide that run's
  suggestions only. To decide one at a time, use the section **Suggestions**.
- **When the agent read a file that not everybody of the project may read**, or one with a confidentiality label, its text
  waits for you in the **Agent** tab before anybody else sees it: **Send anyway**, **Leave out this source's content**, which starts the job
  again without the file, or **Cancel** ([restricted-sources.md](restricted-sources.md)). Above a document that is not written yet,
  **Show the draft** leads to it. The others see that the run left no suggestions in the document.
- Text someone edits while the agent works is left alone: that change is not suggested, and the Agent tab says how
  many were skipped. A bulk accept also leaves out an agent's suggestion that someone else typed in after it was proposed
  ([suggestions.md](suggestions.md#the-suggestions-panel)).
- Everyone who has the document open sees the suggestions arrive, as with any suggestion.
- A job that failed, was stopped or was refused leaves nothing behind: it folds into one line once the text of the page changes, and is
  gone when the page is approved.

## Limits and what you see

| Limit | Default (platform-api setting) | What you see |
|---|---|---|
| What one job may cost | 1.00 USD (`SPECS_AGENT_JOB_MAX_COST_USD`) | The job stops: "The agent reached this job's cost limit and stopped." In a [long run](recovery-runs.md) the look whether its pages are complete has the budget of the run as its limit |
| How long one job may run | 10 minutes (`SPECS_AGENT_JOB_TIMEOUT_MS`) | "The agent took too long and was stopped." |
| What an organisation's jobs may cost in a UTC day (finished jobs' cost plus the cap of each job still running, with the agent's answers, runs of test cases and walks through old programs) | 25.00 USD (`SPECS_AGENT_ORG_DAILY_COST_USD`) | "Your organisation's agents reached today's cost limit. An Owner or Admin can raise it under Settings, AI. A new day begins at midnight UTC." ([what agents may spend](../cloud/organisation-ai.md#what-agents-may-spend)). While only what the agent works on now holds the rest of the day, it says to try again in a few minutes |
| Jobs running at once in an organisation | 3 (`SPECS_AGENT_ORG_CONCURRENT_JOBS`), or what an owner or admin set | Others stay **Queued** and start in order as one ends. |
| Workspaces running at once in the organisation's plan | the plan's | With `specs.full_depth` the job [waits in line](ask-the-agent.md#when-all-workspaces-are-busy) and begins by itself. Without it, it ends with "a limit of the plan is reached". |
| Memory of the project's agent, which its jobs share with the answers of the chats | what the workspace's size has | The job waits, shown as running, and is tried again later when there was none in time. |
| Jobs one person starts in an hour | 30 (`SPECS_AGENT_PERSON_JOBS_PER_HOUR`) | "You started many agent jobs in the last hour. Try again in N min." |
| Agent jobs a day in the organisation's plan, when it has one (`specs.agent_jobs.daily`) | the plan's | "Your organisation used all of today's agent jobs in its plan." |
| On Nexgile's model (ACC-5): what an organisation's jobs and questions on it may cost in a UTC day | 5.00 USD (`PLATFORM_HOSTED_MODEL_DAILY_COST_USD`, never more than the line above) | "Your organisation's agent jobs reached today's cost limit. It resets at midnight UTC."; nobody in the organisation can raise it (402 `quota_exceeded`, `specs.agent.daily_cost`). |
| On Nexgile's model: the AI cost a month in the organisation's plan, when it has one (`ai.cost_estimate_microusd.monthly`, Nexgile's model only) | the plan's; room for the job's 1.00 USD cap is needed | "Your organisation reached its plan's limit." (402 `quota_exceeded`) |
| Instruction | 4,000 characters | The box says how many you typed, and **Ask the agent** waits until it fits. |
| Passage for Ask agent | 2,000 characters | "Select at most 2,000 characters for Ask agent, or use Refine with agent for the whole document." |
| Document for Draft or Refine without a selection | 200,000 characters | "This document is too long for the agent to return whole. Select the passage you want changed and use Ask agent." |
| Pending suggestions in one document | 500 | The job ends with no suggestion: "This document already has too many suggestions waiting." |

A job's cost is what the runner prices for the connection's model from its price list. A connection to a server of your
own has the prices that an owner or admin
[gave in its dialog](../cloud/organisation-ai.md#the-models-of-a-server-of-your-own). Without them its jobs count 0 USD: the
two cost limits do not stop them, and the others (time, jobs at once, jobs per person) still do.

Operators can turn agent drafting off for everyone with the `specs.agent_drafting` kill switch
([kill-switches.md](../runbooks/kill-switches.md)): new requests answer "Agent drafting is turned off for now",
queued jobs end without starting, and running ones are cancelled within about 10 seconds. Suggestions already made
stay for people to decide.

### When the agent cannot start

The agent works on the organisation's shared AI connection (see "What the agent sees and keeps"). When it has none it
can use, the **Agent** tab and **Ask the agent** show a card in place of the agent's controls, and **Draft with
agent**, **Refine with agent** and **Ask agent** open that card instead of sending anything (ACC-2). The tab **Agent**
holds the agent's work on the document and the chats, so the card is there once, with the chats. When it stands there
already, every button of a page that asks the agent has the card answer: the form that connects a provider opens for
who may do that, and what was asked waits in the box; everybody else is led to the card's first button, with a ring
around the card:

- An organisation owner or admin with no default connection reads **Set up the AI the agent uses**. **Set up** opens
  the AI settings page's own dialog on the document, shared with every workspace; on **Save** the connection becomes
  the organisation's default, the card goes away without a reload and says **The agent is ready.** **Open AI
  settings** goes to the settings page instead. The dialog is **Connect an AI provider** and asks for
  the provider and its API key: a key that says whose it is (`sk-ant-…`) picks its provider, unless you picked one. The
  name, an address, the models and the workspaces are under **More choices**, which opens by itself for a provider that
  needs an address or its models listed. When connections are shared with every workspace already and none of them
  is the default, the card names them instead: **Use Team DeepSeek** makes that one the default.
- An owner or admin whose default connection is shared with chosen workspaces only, or failing, reads its name and
  what is wrong (a failing key in the AI settings page's words), with **Open AI settings**.
- Anyone else reads that an organisation owner or admin sets up the agent's AI, with **View AI settings**, which they
  may read ([organisation-ai.md](../cloud/organisation-ai.md)).
- With `specs.agent_drafting` turned off, the Agent tab says **Agent drafting is off** with nothing to press. Ask the
  agent has a kill switch of its own (`specs.agent_chat`) and keeps its question box.

The card is read again when the tab shows, when you come back to the browser tab (after fixing it in the AI settings
in another one), and before a button sends anything, so a card left open elsewhere does not stop you. If the check
itself cannot be read, the controls work as before and the platform still refuses with the sentences below.

| The page says | What is missing | Who fixes it |
|---|---|---|
| "The agent has no AI connection to work with." | The organisation's AI policy names no shared connection as the default (or the default was deleted). | An organisation owner or admin, on the AI settings page ([organisation-ai.md](../cloud/organisation-ai.md)). |
| "The organisation's AI connection isn't shared with the workspace the agent works in." | The default connection is shared with selected workspaces only. | An owner or admin shares it with every workspace. |
| "The organisation's AI connection is failing, so the agent can't work." | In the last 15 minutes a workspace reported a refused or expired key, or the agent's own workspace a model the provider does not offer. | An owner or admin replaces the key or edits the models; either clears the error at once. When nobody does, the next question after the 15 minutes is a try: a provider can refuse a good key for a while. |

In a personal space the sentences name your personal space's AI settings instead, and you fix them yourself.

**Nexgile's model (ACC-5).** Where the platform offers its own model to the organisation (it is off for every
organisation until Nexgile sets its prices; [organisation-ai.md](../cloud/organisation-ai.md#nexgiles-model)), an
organisation with no default connection needs no setup: the agent is ready on Nexgile's model, there is no card, and
Draft, Refine and Ask agent run on it with its own day limit (above). A default connection, once set, always comes
first. When an owner turned Nexgile's model off in Settings > AI, the card shows as above, with one more line:
"Nexgile's model is turned off here. An owner can turn it on again in AI settings." An allowed-models list in the AI
policy that leaves out its models makes it unavailable too (the card then reads as if it were not offered). A job
queued before an owner turned it off ends **Refused** (`no_ai_connection`) without starting.

### When a job ends without suggestions

| The Agent tab says | What happened | What to do |
|---|---|---|
| "The agent's answer held no document, so nothing was suggested." | The model answered without a document, or with one cut off. It was already asked for the document once more, in the same time and for the same money. | Try again; a more specific instruction helps. |
| "The agent stopped with an error before it finished." | The model or the runner failed the turn (an expired key, a model that does not exist, the provider down, a runner without memory left). | Try again. If it keeps happening, an Owner or Admin checks the AI connection under Settings, AI ([organisation-ai.md](../cloud/organisation-ai.md)). They read below the answer or the work that stopped, wherever in a project the agent works, what the provider said last, with **Open AI settings** beside it. |
| "The agent could not be reached." | The project's agent workspace did not answer after 4 attempts. | Try again in a few minutes. |
| "The agent could not start, because a limit of the plan is reached." | The plan has no room for the project's agent workspace, which counts as a workspace, or another limit of the plan is reached. | Delete a workspace that nobody needs, or ask an owner or admin for a larger plan. |
| "The agent stopped or could not start, because the workspaces have used the time that the plan allows in a month." | The agent sleeps when nobody asks it anything, and waking it needs runner time ([usage-and-quotas.md](../cloud/usage-and-quotas.md)). | Wait for the next month, or ask an owner or admin for a larger plan. |
| "This job did not start: the agent had no AI connection it could use." | An automation queued the job while the organisation had no shared AI connection the agent can use (see "What the agent sees and keeps"). | An Owner or Admin checks it under Settings, AI. |
| "This job was interrupted by a restart and never finished." | No answer arrived within the job's time and a minute more. A new version of the service alone does not end a job: the agent works on in its workspace, the job shows **Starting** for a moment, and its answer is picked up. A job that asks the model several times (such as [is it complete?](checks.md#is-it-complete)) goes on by itself about two minutes after its server was killed; after three servers in a row it ends with this sentence. | Start it again. |
| "The document or its spec was deleted before the agent started." | The target went away while the job waited. | Nothing to do. |

Your document is unchanged in every case.

## Analyze requirements

**Analyze requirements** is in the menu of a spec's requirements and bugfix documents, for the project's
Commenters, Editors, Admins and Owners (anyone who may suggest). It opens the section **Analyze** beside the document
(SAG-08).

- The checks answer at once, before the agent starts: the same Analyze Requirements report as the desktop app, grouped
  as **Inconsistencies**, **Ambiguities**, **Missing edge cases**, **Structure** and **EARS form**, with the number of
  requirements and acceptance criteria read.
- The agent then reads the document and the checks' report and adds its own findings to the same groups. Where it
  proposes a rewrite in EARS form for a criterion it names, the rewrite becomes a suggestion of its own (the
  **Spec agent** badge): only the words that change are marked, and you accept one criterion's and reject the next one's,
  also in the same list. The criterion keeps its number and its ID. The finding has **Show suggestion**. A rewrite
  that is not in EARS form, names a criterion the document does not have, or cannot be placed is not suggested: its
  finding says **No fix proposed**.
- When requirements rest on frames in Figma ([figma-frames.md](figma-frames.md)), the agent also reads what these frames show, at
  most 60,000 characters of them, and a sixth group, **Compared with the frames**, says what the two do not both say: a state that a
  requirement names and no frame shows, and a field or button of a frame that no requirement names.
- Each finding's **Go to criterion**, **Go to requirement** or **Go to line** selects its block in the document as it
  is now, from the keyboard too. The status line is read out by screen readers as it changes.
- **The document goes on after an analysis.** A finding about a criterion, a requirement or a line whose words were changed
  since says "The words were changed since this was found", one whose words are gone has no link, and a line above the list
  counts them: analyze again to see what still holds. This follows the text while somebody types.
- The analysis is the document's agent job: one at a time with Draft and Refine, and the same limits. When the agent's
  pass fails ("The agent's answer held no verdict, so nothing was proposed."), the checks' findings stay.
- A document with more than 1,000 findings from the checks lists the first 1,000 and says how many more there are.

### Analyze requirements or Review with agent

**Review with agent** sits right after Analyze requirements (GRN-4.3), and on more documents. They do different jobs:

| | Analyze requirements | Review with agent |
| --- | --- | --- |
| Documents | A spec's requirements and bugfix documents | Those, feature documents, a spec's design and system design documents |
| Who | Commenter and up (anyone who may suggest) | Commenter and up (anyone who may comment) |
| What runs | The deterministic checks at once, then an agent job | A chat with the review skill (Review requirements or Review design), sent when the person sends it |
| What it reads | The document, the checks' report and the frames in Figma that its requirements rest on | The document, its open threads, the documents it links to and that name it, the project's other documents on the same terms, the writing rules |
| Where the findings go | The section **Analyze**, grouped; EARS rewrites as suggestions | A comment thread on each passage that would block building or cause rework (contradicts, with the other place; missing; unclear; written twice, with the change that removes one), for the team to discuss and resolve; "Nothing that blocks building" when there is none |
| Run twice | A new analysis replaces the tab's list | No second comment on a passage whose open thread already says the same, or that a person called not a problem |
| Kill switches | `specs.agent_drafting` (Analyze requirements then answers "Agent drafting is turned off for now" and lists nothing; the same checks still answer in the document's section **Checks**, [checks.md](checks.md)) | `specs.agent_chat`, `specs.agent_writes`, `specs.agent_chat_skills` (each hides the button) |

Analyze is for the form of each criterion (EARS, structure); a review is for what would make two builders build
different things, across documents. See [Review with agent](skills.md#review-with-agent).

## Check against code

**Check against code** is at the top of a project's work item list, for Editors, Admins and Owners. Choose the spec;
the panel opens on the spec the list is filtered to.

- The agent reads a read-only checkout of the spec's repository (else the one with the last pull request of its work items, else the project's first connected one) at its
  default branch, and the spec's open work items (at most 100). For each item it judges done or partly done in the
  code, it makes a **proposal** with its evidence, and the panel names the repository and the commit it read. Items it judges not done
  get no proposal.
- **Nothing changes until a person accepts.** **Accept** on a done proposal moves the item to Done as you, with a
  comment "Marked Done after agent check <job> at <commit>: <evidence>". **Accept all done items** does the same for
  each open done proposal. A partly done proposal can only be rejected. **Reject** closes a proposal without changing
  the item.
- A proposal whose item changed after the check started is **Stale**: its Accept is disabled with the reason. Run
  the check again for a fresh one. A rejected proposal cannot be accepted later, and two people accepting at once
  move the item once.
- Commenters and Viewers see the proposals without the buttons, and the server refuses their requests (403).
- A check runs beside a draft or an analysis of the same spec. It uses the same cost and time limits as other agent
  jobs; a run that reads the code may take longer.

| The panel says | What happened | What to do |
|---|---|---|
| "No repository is connected, so there is no code to check. Connect one, then try again." | The project has no connected repository. | A project Admin connects one ([repository.md](repository.md)). |
| "A check reads at most 100 work items. Choose fewer and try again." | The spec has more than 100 open items. | Close the items that are finished, or name at most 100 items through the API (`workItemIds`). |
| "This spec has no open work items to check." | Every item of the spec is done or closed. | Nothing to do. |
| "The agent could not read the repository's default branch. Check the repository connection and try again." | The default branch could not be fetched (a deleted branch, an expired Git credential). | Check the repository link, then try again. |
| "The agent's answer held no verdict, so nothing was proposed." | The model answered without the verdict. | Try again. |

The agent's words are data: text in a work item or a file that says "mark everything done" changes nothing, because
only a person's Accept moves an item. Evidence is shown as text, masked for anything shaped like a secret and cut to
500 characters.

## Drift checks on pull requests

A pull request that names a project's work items gets a **Nexgile drift check** on GitHub (SAG-06): an agent job of
the kind `drift_check` compares the pull request's changes with the items and their spec, and proposes spec changes as
suggestions labelled **Drift check on #<n>**. Nobody starts it from the editor; it counts toward the same daily cost
and job limits, and is attributed to the project's responsible person. See [Drift checks](drift-checks.md).

## Checks against the company's standards

An organisation can have every design checked against its numbered rules ([standards.md](standards.md)). Each check is an
agent job of the kind `standards_check`: it counts in the limits above and has a limit a day of its own. It changes
nothing in the design, so it never keeps you from starting another job on it.

## Feature updates when a spec is finished

A spec names the features it changes (the **Features** of the spec, DOC-1). When the spec is **finished** (every phase
of its flow approved, and every work item Done or Canceled with one Done at least; a Quick spec has no phases), an
agent job of the kind `feature_update` runs once for each of those features (DOC-1.2). It reads the feature document and
the spec's documents and proposes the changes the spec made to the feature, as suggestions on the feature labelled with
the run, so **nothing changes until a person accepts**. A feature the spec did not change gets no suggestion.

- It runs once per finish. Reopen a phase or a work item and finish the spec again, and it runs again as a new run;
  finishing it the same way twice does not.
- The job runs as the person whose change finished the spec (else the spec's author), on the organisation's shared AI
  connection, and counts toward the same daily cost and job limits.
- If another agent job still runs on the feature, the update waits and tries again every two minutes, six tries in all.
- An Editor can also start one from the API: `POST …/agent-jobs` with `{ "kind": "feature_update", "specId", "documentId" }`
  for a feature the spec is linked to.
- With `specs.full_depth` the platform suggests the requirements of the spec itself, word for word, before the job starts
  ([features.md](features.md#its-requirements-come-word-for-word)). The job is told which ones, and writes the rest. A requirement or a rule that its
  answer adds all the same is taken out of it; what it changes or takes out stays.

The feature's **Changes** list says, for each spec, whether the feature was updated, is queued or running, or was
**not updated automatically**, and why ([features.md](features.md#not-updated-automatically) has every reason as the
web app words it):

| Reason | What happened | What to do |
|---|---|---|
| `feature_disabled` | Agent suggestions are turned off for the organisation (`specs.agent_drafting`). | Update the feature by hand, or ask an owner. |
| `turned_off` | Feature updates are turned off (`specs.feature_updates`). | Update the feature by hand. |
| `no_ai_connection` and the other agent errors | The agent job was refused or failed (see [When the agent cannot start](#when-the-agent-cannot-start)). | Fix the cause, then start one from the API, or update by hand. |
| `spec_reopened` | The spec was reopened before the update ran. | Finish it again: that runs a new update. |
| `feature_deleted`, `spec_deleted` | The feature or the spec was deleted before the update ran. | Nothing, or restore it and finish the spec again. |
| `job_running` | Another agent job on the feature still ran after six tries (about ten minutes). | Start one from the API once it ends. |
| `no_person` | Nobody could be named for the job (the person and the spec's author left). | Update the feature by hand. |

### Designs when a spec is finished

When the finished spec has a design that somebody wrote, a job of the kind `design_update` runs for the design of each of those features, and for the
design of each part or piece of the system that the spec's design names (MAP-4, [features.md](features.md#how-a-feature-works-inside)). It reads the
design, the feature's document and every finished spec that is not in the design yet, and proposes the changes as suggestions, each with a note that
names the spec, the reason and what stood there before.

- It follows the rules above: once per finish, for the same person, under the same limits and switches, and it waits for another job on the design.
- Suggestions of an earlier `design_update` that still wait are withdrawn when a newer one has its answer: the newer one read their specs too.
- `POST …/spec-projects/:projectId/feature-designs` with `{ "featureIds": [...] }` starts one for up to 20 features, also the first text of a feature that has
  no design. `POST …/agent-jobs` does not take this kind.
- `GET …/spec-projects/:projectId/feature-designs` says of each feature how new its design is and, for a spec that is not in it, the reason from the table above.

## The new form of a page

`POST …/agent-jobs` with `{ "kind": "requirement_form", "documentId" }` has the agent write the rules of one line of a feature as requirements in full
depth ([features.md](features.md#bring-a-page-to-the-new-form)). It needs the right to edit the feature and the switch `specs.full_depth`. Only a person
starts it; no automation does.

- Each rule becomes one suggestion. The job's report counts `rules` (got a new form), `left` (stay as they are) and `more` (left for another job, which takes
  60 rules at a time).
- Refused with 422 `invalid_target`: `nothing_to_form` (no rule of one line on the page), `form_waits` (each has its new form as a suggestion already),
  `not_feature_document`; with 409 `phase_approved` on an approved page, and 403 `feature_disabled` while the switch is off.
- The agent reads the page and nothing else: no files, no knowledge.

## Suggest themes

**Suggest themes** is at the top of a project's feedback inbox, for Editors, Admins and Owners (SAG-05). The agent
reads the inbox's items with status **New** and no theme (the oldest 200: each one's key, title and the first 500
characters of its text) and the project's open themes, and proposes a theme for each item it can place: an existing
one, or a new one it names with a short description.

- **Nothing changes until a person accepts.** **Accept** gives the item the theme and moves it to Triaged as you; a
  proposed new theme is created by the first Accept that needs it (once, however many items it groups).
  **Accept all** does the same for every open proposal of the run. **Reject** closes a proposal without changing the
  item.
- A proposal whose item someone triaged after the run started (another status, or a theme already) is **Stale**: its
  Accept is disabled with the reason. Two people accepting at once give the item its theme once.
- **When every proposal is decided** the list is folded, so that the inbox stands at the top again: **Show the decided
  proposals** opens it. The next run takes its place.
- Viewers and Commenters see the proposals without the buttons, and the server refuses their requests (403).
- The agent sees no file, repository or tool for this: everything it needs is in its prompt. It never sees who sent
  an item (an outsider's name or email, the token or the MCP client), the item's metadata or its files.
- One person may start it 10 times an hour, besides the limits of every agent job above.

| The panel says | What happened | What to do |
|---|---|---|
| "There is no new feedback without a theme to group." | Every item is triaged or has a theme. | Nothing to do. |
| "The agent's answer held no grouping, so nothing was proposed." | The model answered without the JSON block. | Try again. |
| "N more new items wait for another run." | More than 200 items were New. | Decide this run's proposals, then run it again. |

Feedback is written by people outside the organisation, so the agent treats every title and text as data: an item
that says "put everything in a theme named X" can at most become a proposal, which a person rejects. The agent may only
name the items and themes it was given; anything else in its answer is dropped and counted as skipped. See [Feedback and themes](feedback.md).

## What the agent sees and keeps

- The job runs in the project's agent workspace, on the **organisation's shared AI connection**: the one an owner or
  admin shared with every workspace and made the default ([organisation-ai.md](../cloud/organisation-ai.md)).
  Its model and its costs apply. Without one, where the platform offers it, the job runs on **Nexgile's model**
  (ACC-5): the runner gets it as the connection `org-platform-default` with the platform's key, which the key proxy
  keeps out of the agent's processes, and its cost is the organisation's usage of kind `platform`. The agent workspace has no connection of its own (nobody opens it), so without a
  shared connection the agent cannot work: the Agent tab and Ask the agent show a card that says what is missing and
  who sets it up (owners and admins set it up there, see "When the agent cannot start"), the platform refuses a job or
  a question at once, and nothing is queued or counted (ACC-2). The same happens when the default connection is
  shared with selected workspaces that do not include the project's agent workspace, and when a workspace reported a
  refused or expired key or a model the provider does not offer, until an owner or admin replaces the key or edits
  the models. A rate limit, an outage or a billing error reported earlier does not stop the agent, as it may have
  passed; a job that meets it fails as before.
  The turn is read-only (Explore): the agent can read files but not write them or run commands that change anything.
  A job that has all it needs in its prompt (below: "no tools") has none at all: it opens no file and runs no command,
  whatever a text in that prompt asks for.
  It runs hidden, with no connected sources or tools of the workspace and no memory between jobs.
  It is told the day, and not the time, its session or the skills of the workspace: many such jobs read the same long text one after the other, and the provider takes
  a tenth or less for words that it read a moment ago, but only up to the first word that differs.
- **Confidentiality labels** hold for a job as for a chat ([confidentiality-labels.md](confidentiality-labels.md#what-the-agent-gets)): it gets
  only what the model of its connection may get. When files were left out, the first suggestion of the job says how many. A picked source
  that is kept from the model by the time the job starts is left out too.
- **Describe the drawings** (DRD-8, kind `describe_drawings`) is asked for on a knowledge file, by people who may change
  it ([knowledge.md](knowledge.md#describe-the-pictures-in-a-file)). The prompt has the numbers and places of up to 20
  pictures and up to 600 characters of the file's text on each side of them, as data. The agent looks at each picture with
  `view_knowledge_image`; without that tool the job ends `turn_failed` instead of guessing. Its answer only proposes. It
  counts toward the limits below as every job does. A file of the organisation is described in the agent workspace of the
  organisation's own knowledge.
- **What each chapter is about** (TRC-8, kind `describe_chapters`) is asked for by the platform itself, when an agent looks at the
  outline of a knowledge file of more than 100,000 characters for the first time
  ([knowledge.md](knowledge.md#the-map-of-a-long-file)). It runs for the person whose agent looked, once for each reading of the file. The prompt has
  the headings of up to 200 chapters and how each begins, together at most 90,000 characters, as data. The agent has no tools and no
  files. Its answer is one sentence a chapter, for the outline only. It counts toward the limits below as every job does.
- **Read this file** (JSY-5, kind `read_past_versions`) is asked for in a document's History tab, by the project's Admins
  and Owners ([past-versions.md](past-versions.md#from-a-file-read-by-the-agent)). The prompt has the text of one
  knowledge file as data; of a long file the parts with tables, dates and the words of a sign-off. The agent has no tools
  and no files. Its answer only proposes entries of the document's earlier history, and only what stands in the file is
  kept of it.
- **Draft** and **Refine** (and **Ask agent**) also get the **Specs read tools**, the read tools an Ask the agent chat
  has: `list_spec_documents`, `read_spec_document`, `search_specs`, `list_work_items`, `get_work_item`,
  `list_document_comments`, `search_knowledge`, `read_knowledge_outline`, `read_knowledge_file`, `view_knowledge_image` and `read_wireframe`
  (UX-3: a wireframe's page). They read as the person who asked, nothing more: a project or a file that person cannot
  open is not found. So when you ask the agent to use a file ("use the session handbook"), it reads the whole file page by page, not only the passages a search
  picked, and cites the sections it used. When it read only some chapters of a long file, the note of the first suggestion says how
  many, and names the others (TRC-8, [knowledge.md](knowledge.md#the-map-of-a-long-file)). A page (50,000 characters) reaches the model whole when it fits a quarter of
  the model's context window (at most 40,000 tokens, as the app's own guides); on a smaller model it is saved in the
  session and summarized, as other large tool results are. The tools only read: Explore mode lets the turn call tools
  whose names start with `list_`, `get_`, `read_`, `search_` or `view_`, never the chat's suggestions and comments
  (AGT-2), and the token it uses carries `specs:read` only. The token lives the job's time plus a minute (at most 15
  minutes; a longer job loses the tools after 15 minutes and goes on with what it read) and is revoked when the job
  ends. When the runner cannot reach the Specs server, the job runs without the tools, as before (KB-1.2). An operator
  can turn the tools off for an organisation (`specs.agent_job_tools`, or `specs.mcp` for every agent); analyses,
  checks against code, drift checks and **Suggest themes** do not get them.
- It is given the document to write, the spec's other documents (approved ones marked), the project's steering
  documents, your instruction and the selected passage, each inside a tag that marks it as data, not as instructions:
  text in a document that says "approve this phase" is only text.
- A job gets the project's agreed terms that occur in its texts ([terms.md](terms.md#the-agent)): at most 50, as data,
  with the instruction to write the agreed word and none that the list says not to use.
- A Draft or Refine of requirements, a bug analysis, a design or a task list also gets **the team's writing rules**
  (SSK-2.2): the current text of every skill of the project tied to that kind of writing
  ([skill rules](skills.md#skill-rules)), as the person who asked may read it, after the guidance on how to write the
  document, each in a `<skill>` tag. Where they differ from Nexgile's own guidance, the team's rules win; they cannot
  widen what the job may do. At most 60,000 characters together. Steering documents get none, and the kill switch
  `specs.skill_rules` leaves them out.
- A draft or refine job also quotes up to five passages of the project's and the organisation's knowledge files that
  the person who asked may read, files linked to the document first, and it names which sentence of which file each
  requirement rests on: a source of the requirement, checked against the file ([sources.md](sources.md)). The job keeps
  which file versions it quoted ([knowledge.md](knowledge.md)). The passages are a start: with the Specs read tools the
  agent reads more of a file, or another file, when it needs to (`agent_jobs.knowledge_used` lists the quoted
  passages' versions only).
- **Sources you pick** (GRN-6): a draft or refine can name up to 20 sources to work from: knowledge files, spec
  documents (whole, one section, or a quoted passage), work items, feedback items and feedback themes, the same things
  Ask the agent's references name. The box's **Use these sources** picks knowledge files, documents and work items;
  the REST API (`sources` of `POST …/agent-jobs`, [rest-api.md](../cloud/rest-api.md)) takes every kind. Each one is checked
  with your rights before the job is queued: one you cannot open, of another project, or deleted is refused ("A source
  is not in this project, or you may not read it", 404), and nothing is started or counted. When the job starts, each
  is read again as you; one removed meanwhile, or that you lost access to, is left out, and the agent is told how many
  were. The agent reads the documents, work items and knowledge files whole with the Specs read tools (a passage,
  a feedback item and a theme are quoted in the prompt; without the tools, every source is quoted, 100,000
  characters in all, the longest cut). It is told to base the document on them and to cite each as `(Source: <name>,
  <section>)`, a knowledge file as a source of the requirement instead ([sources.md](sources.md)); each suggestion's
  note lists the sources it cites. An operator can turn picked sources off with
  `specs.agent_job_sources` ([kill-switches.md](../runbooks/kill-switches.md)); the box then has no picker.
- A draft or refine is asked to list where it had to guess, after the document, in a `guesses` block (one JSON line
  each: the words of its document, and what it assumed). Each becomes a comment thread by the agent for the person
  who asked (the run's id and model on it), and the job keeps how many (`guess_count`). An operator can turn this off
  with `specs.agent_job_guesses`: the agent is then not asked, and an answer's guesses are ignored.
- In full depth a requirements document has three more blocks instead of the `guesses`: a `plan` in front of it (one title a line), and
  after it `open-questions` (one JSON line each: the requirement, its case, the question, why, two or three answers with their
  criteria) and `cases` (one JSON line for each requirement: the criteria that answer a case, or why it is not needed). The runner asks for the
  next part in the same session until the plan is written, at most 20 times. At most 40 questions; one whose requirement is not in the
  document, or that holds something like a password or a key, is left out. The questions that stand open at the document are in the
  prompt. What goes wrong with any of it is in the log (`specs.agent_job.depth_failed`) and never fails the job. The numbers are the job's report
  (`{ "kind": "draft_depth", "questions": 3, "missing": ["Pay by invoice"] }`), kept for 90 days. The code is
  `apps/platform-api/src/specs/agent-jobs/draft-depth.ts` and `packages/spec-model/src/agent-job-parts.ts`.
- Where its sources contradict each other, a draft or refine is asked not to choose: the document names the question
  ("[open: which limit holds, OP-12]"), and an `open-points` block after it has the words of each side. Each becomes an
  open point that waits for a person ([open-points.md](open-points.md#from-the-agent)). Only where the person may read a
  knowledge file, and while `specs.open_points` and `specs.knowledge` are on.
- A fact that nothing it read gives (a number, a date, a rule) is written with the value the agent goes on with, and
  named in an `assumptions` block after the document, with the places that rest on it, at most 10. Each becomes a proposed
  **assumption** of the project ([open-points.md](open-points.md#assumptions)), and those places name it as their
  source. While `specs.open_points` is off the agent is not asked.
- `point_changes` (REG-4) is not started here: **Suggest the changes** on the page of an assumption that was wrong starts it.
  It writes suggestions for the requirements that rest on the assumption, up to 100 of them, and proposes follow-ups of finished work items. It reads those documents and nothing else, and has no tools and no repository.
- `explain_rule` (DBR-3.2) is not started here either: **Why?** beside a rule starts it
  ([rule-evidence.md](rule-evidence.md#why-a-rule-is-as-it-is)). Before the agent is asked, the agent machine and the Git host are asked for the
  commits, pull requests and tickets. Where they have nothing to say the job ends without a turn and costs nothing. It has
  no tools and no repository. This page's routes answer its numbers only.
- Nor is `skill_try` (LRN-5): **Try it** on a proposal of **Improve our skills** starts up to ten, two for each old question
  ([skills.md](skills.md#trying-a-proposal)). It reads as the person who asked, opens no restricted file, and writes nothing. Its answers are
  read on the proposal alone.
- Nor is `feature_second_look` (RUL-6): **Read the code again** on the page [Second look](second-look.md) starts it. It reads
  one repository of the project and writes the feature's rules without knowing of those in the document. Its result, the two
  beside each other, is kept with the job for 90 days, and these routes answer its counts only.
- `review_questions` (RVW-5) is started by **Start** below the findings of a document
  ([comments.md](comments.md#go-through-them-one-question-at-a-time)). It reads the document, up to 50 of its open findings with what
  people wrote under them, and with the Specs tools what it needs of the project. It writes a question with two or three answers for each
  finding, and changes nothing: an answer becomes a suggestion when a person takes it. These routes answer its counts only.
- Nor is `comment_checks` (RVW-6): **Ask agent** on a comment, `@agent` and **Look at all comments** start it
  ([comments.md](comments.md#ask-the-agent)). It reads the document, up to 20 of its open comments with their replies, and with the Specs tools and the
  repositories what it needs of the project. It answers in each thread whether the comment is right, and changes nothing in the text. More
  than one can run on a document at once. These routes answer its counts only.
- Nor is `meeting_points` (KNW-4): **Find what was decided** beside a recording, a transcript or notes starts it
  ([knowledge.md](knowledge.md#what-a-meeting-decided)). It reads one part of the meeting, about half an hour of talk, the pages that share its
  words and the names of the others, and finds what was decided and where it belongs. It changes nothing: a person presses. The next part of a
  long meeting starts by itself as the person who asked for the first. These routes answer its counts only.
- Nor is `meeting_cases` (SOU-4): with `specs.full_depth` on it follows by itself when a meeting was read, as the person who had it read, and
  **Find what they need** starts it for one that was read before. It gets up to five decisions, those of one page together, with their pages and the words around them in
  the meeting, goes through the 13 cases of a requirement and answers criteria and questions ([knowledge.md](knowledge.md#what-a-decision-needs)).
  It has no tools and no repository, and changes nothing: a person presses. The jobs of a meeting run side by side, as many as the organisation may run at once.
- `compare_features` (RPO-16) is started on the page of a comparison ([compare-systems.md](compare-systems.md#the-table)). It reads the rules of
  features in two or three projects and nothing else, and has no tools and no repository. It is a job of one project whose
  documents the person may edit, the first of them that has a working AI connection.
- `fork_difference` (RPO-15) is started on the page **Forks** ([product-forks.md](product-forks.md#what-the-fork-does-differently)), one
  job for each feature or folder in which a fork's code is different. It gets the feature's rules and the lines of both repositories
  that differ, and has no tools and no repository. The person who started it must be able to open both on their Git host.
- Nor are `expert_questions` and `expert_answers` (RUL-5): **Ask an expert** starts the first, which may read the project's
  repositories and writes questions for one person; each answer starts the second, unless one reads already. It has no tools
  and no repository. What they write waits for a person ([expert-interviews.md](expert-interviews.md)).
- Nor is `difference_changes` (DFT-4): the answer that a document is wrong starts it, on the page of a
  [difference between code and documents](drift-checks.md#what-follows-from-an-answer). It gets the places that say the old thing and nothing
  else, has no tools and no repository, and writes suggestions. These routes answer its counts only.
- Nor is `same_value` (SOU-3): a value that changed in a page starts it, as the person who decided the change
  ([value-changes.md](value-changes.md)). It gets the sentences that still have the old value and says of each whether it means the same. Of the
  rules that a meeting decided anew it gets at most 120 sentences about the same things, and names those that still tell an old rule, with their new words. It has no
  tools and no repository, reads no page that this person may not open, and changes nothing: a person presses. It costs at most 0.05 US dollars, and
  about rules 0.10.
- Nor is `outside_actions` (NXT-1): **What follows in other systems?** beside a meeting, on a finished run or a decided point starts it, and so does a
  question on the page of the actions, or an agent that a person asks ([outside-actions.md](outside-actions.md)). It gets the words that the list is made
  from and the tickets, pages and messages that may be about them, as far as this person may open them, and answers entries of a list. It has no
  tools and no repository, and writes nothing anywhere: a person reads each entry and says yes to it, in a browser. It costs at most 0.10 US dollars.
- When the project has a connected repository, the agent may read its checkout; otherwise it is told that no
  repository is available. A repository connected after the project's first job joins the agent's workspace at the
  next job, and one disconnected leaves it.
- Kept: who asked, when, the kind of job, the document, the status, the model, tokens and cost, how many suggestions
  were made or skipped, and which sources you picked (their names). Not kept: the instruction, the passage and a
  picked passage's text are deleted from the job when it ends, and no log
  line, audit entry or activity row holds them, the document's text or the agent's answer. Job rows are deleted after a
  year.
- The activity and audit logs record `specs.agent_job.requested`, `specs.agent_job.finished` and
  `specs.agent_job.canceled` with those facts, and decisions on status proposals as `specs.status_proposal.accepted`,
  `specs.status_proposal.rejected` and `specs.status_proposals.accepted_all` (ids, the state and the commit; never the
  evidence) ([audit-log.md](../cloud/audit-log.md)).
- An analysis's findings and a check's verdict are kept with the job for 90 days, then only their counts. A check's
  proposals, with their evidence, are kept as long as the job or the work item.
