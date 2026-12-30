# Topics that are missing altogether

A review reads what is written. It cannot find what is not there: that nobody said how an order is taken back, what
happens while the payment service is down, or how long a customer's data is kept. Such gaps are found when the product
is built, or later. The page **Topics** (SCP-12) goes through what a product of its kind needs an answer to and says
which questions the project's documents do not answer. This page is for people who use the app and for developers.

The product asks the questions, people answer them. No answer is made up, and no text is written without yours.

## The page

**Topics** in a project (`/o/<organisation>/specs/<KEY>/topics`) has every topic with its question, by how it stands:

| State | What it means |
|---|---|
| Missing | Nothing in the documents answers the question |
| Partly covered | Something is decided, and a part of the question is open; the note says which |
| To check again | The words that answered it are no longer in the documents |
| Perhaps not relevant | The agent thinks that it does not matter here; a person decides |
| Not checked yet | Nobody has looked |
| Covered | The documents answer it, with the words that do and a link to the place |
| Not relevant | A person said so, with the reason |

On top stand the **kind of system** (web shop, internal tool, API, batch processing, mobile app, data platform, machine
control; a project can be more than one), which decides the topics, and the day of the last check with the person who
asked for it.

- **Check with the agent** opens the agent with the built-in skill [Missing topics](skills.md#missing-topics) and a
  question you can still change. It looks for every topic in the project's documents and records what it found here.
  Nobody chose the kind of system yet? The agent takes it from the documents and says which it took. **Choose the kind
  of system** or **Change** sets it yourself, and the agent keeps to that.
- Each topic that is not covered has its next steps, for people who may edit the project's documents:
  - **Add an open point** opens the form of an [assumption](open-points.md) with the question filled in: who has it
    settled, until when, and what the team goes on with until then. The topic shows the point and its state.
  - **Ask the agent for a text** opens a chat about this one topic. The agent asks what it needs to know, then suggests
    a text in the document where it belongs, for you to accept or reject.
  - **Ask people** begins [questions for the people who know](question-sets.md) with this topic's question. The button above
    the missing topics does so with all of them that have no open point yet.
  - **Not relevant** asks why. No later check asks about the topic again, and the reason stays readable. **It matters
    after all** takes that back.
- A topic that has a place of its own in the product leads there: numbers for speed and load are
  [quality targets](quality-targets.md), what happens during an outage of somebody else is listed under
  [Integrations](design-documents.md#integrations) of the designs.

A document that changes later is looked at again whenever the page opens: the link of a covered topic follows its words
when their criterion gets another number, and a topic whose words are gone is **To check again**.

**Approving.** The Approve dialog of a spec's requirements says how many topics are missing in the project, which ones
and when somebody last checked. It never keeps anyone from approving, and says nothing before the first check.

## What counts as covered

The agent has to name the words that answer the question and the document they stand in. The server looks for these words
in that document and refuses a topic without them, so nothing is called covered that you cannot open. The other way
round, the server gives the agent the passages that have a word of the topic in English, German or French, and the agent
searches with other words before it calls a topic missing.

A sentence can stand in the document and still leave the question open. "The service gives the sum of the durations" reads
like an answer to **Totals of things at the same time** and does not say whether an hour in which two of them ran is one
hour or two. For this topic the server also wants words that speak of the case itself, such as "overlap", "at the same
time" or "once"; without them the topic is partly covered at most.

It reads the project's product and steering documents (the constraints among them), its designs and feature documents,
and the requirements and design of every spec: at most 2,500 documents or 16 MB, the ones changed last first. The agent says
when some were left out. Plans and tasks do not count, and neither does what stands under Knowledge: a tender that asks for
something is not a decision to do it ([demands](demands.md) are the page for those).

It is no proof that nothing else is missing. The list has the topics that products like this one usually need; your team
knows its own, and can add them.

## The topics

25 topics come with the product: accounts and rights, admin screens, accessibility, wrong input, empty and first use,
undo and cancel, deletion and keeping, export, search, notifications, times and time zones, money and rounding,
languages, printing, limits, several at once, outages of others, support, reports and figures, how figures are
counted, totals of things at the same time, audit record, moving old data, switching off, and the quality targets.
Each has a question, two examples of an answer and the kinds of system it matters for: nobody asks an API about
printing. They are data in
[`topic-catalogue.ts`](../../packages/spec-model/src/topic-catalogue.ts).

### Your own

Specs, **Topics to check** (`/o/<organisation>/specs/topics`) lists them all. Every member reads the page. Owners and
Admins add topics of the organisation's own (at most 50), change and delete them: a name, a question, two examples, the
kinds of system, and, if you like, the beginnings of words that belong to it. Every project of these kinds has the topic
from then on, as **Not checked yet**. Deleting one takes away what projects said of it.

The product's topics cannot be changed. One that does not matter is taken out in its project, with the reason.

## Who may do what

| | Viewer, Commenter | Editor and above | Owner, Admin of the organisation |
|---|---|---|---|
| Read the topics of a project they are on | Yes | Yes | Yes, as in [roles.md](roles.md) |
| Let the agent check, add an open point, Not relevant, kind of system | | Yes | as their role on the project |
| Read the organisation's topics | Yes | Yes | Yes |
| Add, change, delete the organisation's topics | | | Yes |

Somebody a single document is shared with has no list of topics.

## For developers

| Part | Where |
|---|---|
| The topics; the passages that have their words | `packages/spec-model/src/topic-{catalogue,passages}.ts` |
| What the agent may record, without a database | `apps/platform-api/src/specs/topics/judge.ts` |
| A project's topics, an organisation's own; tables `project_topics`, `project_topic_checks`, `organization_topics` | `apps/platform-api/src/specs/topics/{project,own}.ts` |
| The agent's tools [`list_topics`](mcp.md#list_topics) and [`record_topics`](mcp.md#record_topics) | `apps/platform-api/src/mcp/tools/topics.ts` |
| The pages, the notice in the Approve dialog | `apps/web/src/specs/topics/` |

| Route | Who | What |
|---|---|---|
| `GET /api/v1/orgs/:orgId/spec-projects/:projectId/topics` | a role on the project | the whole list: kinds of system, last check, each topic |
| `PUT …/topics` | `document.edit` | the kinds of system |
| `PUT …/topics/:topic/excluded`, `DELETE …/excluded` | `document.edit` | not relevant with a reason; 409 `stale_revision` when somebody gave another reason first; back again |
| `PUT …/topics/:topic/point` | `document.edit` | the open point about it, or none |
| `GET /api/v1/orgs/:orgId/spec-topics` | every member | the product's topics and the organisation's own |
| `POST …/spec-topics`, `PUT`, `DELETE …/spec-topics/:topicId` | Owner, Admin | an own topic (`Idempotency-Key`); `revision`, 409 `stale_revision`; 422 `limit_reached` past 50 |

A change of a project's topics answers the whole list, and sends the project event `topics.changed`. The project's
activity and the audit log have the topic's id, states and counts, never a question of your own, a reason, a note or a
quote.
The [kill switch](../runbooks/kill-switches.md) `specs.missing_topics` takes the page, the agent's tools, the notice and every
change away; what was found stays and can be read. The skill has the higher limits of a
[guided workflow](reverse-engineering.md): 15 minutes and 5 USD.
