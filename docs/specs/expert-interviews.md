# Questions to a person who knows the work

"On the last day of the quarter we stop the job by hand." The most important rule can be in one person's head, and in no
file. An editor has the agent look for what nobody has written down, and it writes at most 15 questions for that person
(RUL-5). They answer one at a time, when they like, in their own words. The answers become proposed rules of the product's
documents, which the same person reads before they count.

For rules that are written down and that somebody has to confirm: [rule-checks.md](rule-checks.md). To ask several people
of different roles, also outside the project: [question-sets.md](question-sets.md).

## Asking

On the page [Progress of the checks](rule-checks.md#progress-of-the-checks) (`/specs/<project>/checks/progress`), **Ask an
expert** asks two things: who knows the work, and whether the questions are about the whole product or some features. The
person must be able to suggest in the project's documents: a Commenter and above. They hear nothing yet.

The agent then looks for gaps:

| Gap | Where it comes from |
| --- | --- |
| Something not settled | [open points](open-points.md) that are open or were proposed, with what the team goes on with, the questions that agents left as comments in the features, and the open questions of a [program without source](lost-programs.md#questions) |
| A rule nobody read anywhere | rules that were [only concluded](rule-evidence.md#read-concluded-or-confirmed), and in a feature whose rules rest on code those without a line of it |
| A number without a reason | rules with a number for which nobody gave a [reason](rule-evidence.md#why-a-rule-is-as-it-is) |
| Code that no document is about | folders of the project's repositories, when the questions are about the whole product |
| What the code does but does not explain | found by the agent in the code: a switch or a setting without a word on who turns it and when, something that is started or corrected by hand, an exception for one customer |

Beside each gap the agent has what the project's files say about it. **What a file answers is not asked**; the page says how
many gaps that were. A draft, or a file that another one replaced, answers nothing. Nor is what somebody was asked before.

The questions wait for the editor first, on a page of their own (`…/checks/interviews/<id>`). Each has one sentence on why
it is asked, an example, and answers to choose from where only a few are possible. The editor changes, orders, removes and
adds them, may choose somebody else, and sends them. The last question is always **What did we not ask?**

A person has one open interview in a project. A second one waits until the first is answered or stopped.

## Answering

The questions stand on the page **Rules to check** (`/specs/<project>/checks`), before the rules that wait there. The
notification leads to it, and so does the project's home under **Waits for you** ([**Needs attention**](getting-started.md#waits-for-you) without the new
screens).

- **One question at a time**, on a phone too. The person chooses an answer, or writes in their own words.
- **Later** puts a question behind the others.
- **I do not know** asks who may: a person, a team, a department. That is optional.
- **They stop at any point.** Each answer is on the server at once, and what was typed and not sent stays in this browser tab
  while other pages are looked at. Days later they go on with the next question.
- **An answer can be changed** until something of it was confirmed, or somebody else was asked.
- After an answer the agent **may ask one further question**, never more. When the person changes the answer before they
  answered that question, it goes, and the agent may ask one about what they say now.

## "Did we understand you?"

An agent reads the answers and writes what they say as single sentences:

- **a new rule**;
- **other words for a rule** that says something else;
- **a yes** to a rule;
- **the reason** of a rule.

**Nothing is added that was not said.** Each sentence names the words of the answer it rests on. The server drops one whose
words are not in the answer, and one with a number that is in neither the answer nor its question; the editor sees how many
were dropped. Numbers and times count however they are written: `三天` and "3 days", `下午两点半` and "14:30". When many words
of a sentence are the agent's own, it names them and asks whether they are right.

**In the language of the document.** An answer can be in any language; the sentences are in the one of the feature they go
into. The answer stands under each sentence, in the person's own words.

The person reads each sentence and says **Yes, that is right**, **Correct it** or **No, that is wrong**. Only then something
becomes of it:

| Sentence | What becomes of it |
| --- | --- |
| A new rule | A suggestion in the feature in the person's name, with an ID of its own and the source "Said by <name> on <date>" |
| Other words for a rule | A suggestion on the words that differ, with the same source |
| Other words for a rule that **was read in the code** | No suggestion: the code says something else than the person. It becomes a [rule that looks wrong](open-points.md#a-rule-that-looks-wrong), and somebody decides whether the code or the rule changes |
| A yes | The rule is [confirmed](rule-evidence.md#read-concluded-or-confirmed) in the person's name. When its [check](rule-checks.md) needs a second person, or people disagree, the answer counts and the page says that the rule is not confirmed yet |
| A reason | A source of the rule, with the person's words |

Once somebody who decides suggestions accepts one, the rule is confirmed in the name of the person who said it. They are not
asked again.

## What the editor sees

The page of the interview shows each question with its answer and what became of each sentence, while the person answers.
What does not go on by itself is counted on **Progress of the checks**:

- **A question the person could not answer.** When they named somebody of the project by their full name, that person is
  chosen already; **Ask** gives them the question, among the ones they have or in an interview of their own. Of "ask
  Purchasing" the editor sees the words and chooses.
- **A sentence that found no place**: it belongs to no feature, the rule reads otherwise by now, the document takes no more
  suggestions. The editor chooses a feature, tries it again, or leaves it out.
- **Answers that no agent could read**, for example without an AI connection, with **Read the answers now**.
- **A person who can no longer answer** because they left the project: their open questions can go to somebody else.

**Stop** ends the asking at any time, and **Go on** takes it up where it was. The person then hears of it again.

The interview is done once every question is answered and every sentence read; whoever asked gets a notification.

## Limits

- 14 questions and the last one. A question has at most 400 characters, an answer 4,000.
- With further questions and those that others passed on, a person has at most 60 questions in one interview.
- A project has at most 500 interviews.
- An answer becomes at most 6 sentences.
- Questions that are passed on to a person one after the other are one notification a day.

## Who may do what

Who may edit the project's documents asks, sees the interviews with their answers, and passes questions on. Only the person
who was asked answers, and only they confirm a sentence. Everybody else, the project's Admin too, gets 404 for a question of
somebody else. Guests are not asked, and people with a role on a part of the project only ([areas.md](areas.md)) neither ask nor
answer. No API token, agent or automation asks or answers.

Answers are what a person said about their work, with their name. Everybody who may edit the documents reads them. The
activity and the audit log say that questions were sent, answered, passed on or stopped, with numbers and never with a
question or an answer; notifications and mails neither. Everything goes with its project; when a person's account is deleted
the answers stay without a name.

## API

A person's browser session only, below `/api/v1/orgs/:orgId/spec-projects/:projectId`:

| Route | Needs | |
| --- | --- | --- |
| `GET /expert-interviews` | `document.edit` | the interviews, the newest first, with their counts |
| `POST /expert-interviews` | `document.edit` | `{ expertId, documentIds? }`: an agent writes the questions (202) |
| `GET /expert-interviews/:interviewId` | `document.edit` | the questions, the answers and what became of them |
| `PUT …/:interviewId/questions` | `document.edit` | `{ updatedAt, expertId, questions }`, before it is sent |
| `POST …/:interviewId/state` | `document.edit` | `{ to: "sent" or "stopped" }`: sends it, stops it, goes on with it |
| `POST …/:interviewId/read` | `document.edit` | has the answers read that no agent has read |
| `POST …/:interviewId/questions/:questionId/pass` | `document.edit` | `{ personId }`: asks somebody else |
| `POST …/:interviewId/statements/:statementId/place` | `document.edit` | `{ documentId? }` or `{ leave: true }` for a sentence that found no place |
| `GET /expert-questions` | `project.view` | one's own: what waits, the sentences to read, and what one said |
| `PUT /expert-questions/:questionId` | `document.suggest` | `{ answer: "said", option?, text }` or `{ answer: "unknown", who? }` |
| `PUT /expert-questions/statements/:statementId` | `document.suggest` | `{ answer: "right", text? }` or `{ answer: "wrong" }` |

409 `conflict` with `details.reason`: `open_interview`, `changed` (somebody else changed the questions), `state` (stopped,
answered or passed on meanwhile). 409 `agent_not_ready` without an AI connection. 422 `limit_reached` (`expert_interviews`,
`expert_questions`).

## For developers

- Server: `apps/platform-api/src/specs/expert-interviews/`. `gaps.ts` collects what nobody wrote down, `questions-kind.ts` and
  `answers-kind.ts` are the two agent jobs (`expert_questions`, `expert_answers`), `service.ts` asking and answering,
  `carry.ts` what becomes of a confirmed sentence, `notify.ts` who hears of it.
- Shared: `@nexgile/spec-model/expert-interview` has the prompts and what is kept of an answer (pure). `wordsNotIn` of
  `@nexgile/spec-model/rule-comparison` finds the words nobody said.
- Pages: `apps/web/src/specs/expert-interviews/`, shown by the two pages of `rule-checks/`.
- Tests: `expert-interview.test.ts` (spec-model), `expert-interviews/__tests__/expert-interviews.integration.ts`,
  `apps/platform-api/test/skill-harness/expert-interview.test.ts` (an interview about the demo shop, with a script as the model)
  and `apps/web/e2e/specs/specs-expert-interview.e2e.ts`.
- The kill switch is `specs.expert_interviews` ([kill-switches.md](../runbooks/kill-switches.md#specsexpert_interviews)); the
  limits are in [limits.md](../cloud/limits.md).
