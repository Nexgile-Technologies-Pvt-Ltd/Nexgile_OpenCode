# Question sets: questions for people

What a product must do is known by people: dispatch knows until when an order may be changed, the works council knows
what may be measured, the customer knows what the contract meant. They have no time for a workshop, and no reason to
learn another program. **Question sets** (SCP-6) ask each of them what they know, in their own time, and put the
answers side by side. This page is for people who use the app and for developers.

You ask, people answer, and people decide what follows. No answer changes a document until somebody accepts a suggestion.
To have the agent look for what no file says and ask one person of the project: [expert-interviews.md](expert-interviews.md).

## Writing and sending

The project's page **Question sets** (`/o/<organisation>/specs/<KEY>/question-sets`, under **All tools**) lists the project's sets: the ones
not sent yet, the ones people are answering, and the closed ones. A **set** is what one role is asked: a title, an
introduction, up to 30 questions, up to 30 people and the last day for an answer.

**New questions** is the button in the bar of the page, and **Let the agent propose** and **See the answers** are behind its
three dots. While answers wait for a decision, a line above the list leads to them.

A question is answered with **one of several answers**, **several answers at once**, **a number** with its unit, or **their
own words**. Whoever chooses from answers can always write something else, and everybody can say that they do not know. An
explanation stands under the question. Two things are for you alone, under **More about this question**:

- **The requirement it makes**, with `{answer}` where the answer goes: "WHEN an order is older than {answer}, THE SYSTEM
  SHALL refuse a change."
- the **requirements document** this belongs into.

Three ways to begin:

- **New questions** is an empty set. **Copy for another role** starts one from an earlier set, without its people.
- **Let the agent propose** opens the agent with the skill
  [Questions for each role](skills.md#questions-for-each-role). It reads what is open in the project, writes a set for
  each role and leaves out what is answered already or waits for somebody. It may take up to 15 minutes. Its sets are not
  sent by themselves: you read them, change what you like and add the people.
- **Ask people** on an [open point](open-points.md) or on the page [Topics](missing-topics.md) makes a set of this point
  or of the topics that are missing.

**Several sets are sent in one step:** choose them in the list, press **Send**, and give a last day to those that have
none. Everybody gets one email with a link for each set. A set that lacks questions or people is named, and none of them
is sent. The questions cannot be changed after that; the last day can, and people can be added, taken out and reminded.

### Whom you can ask

- **Every member of the organisation**, also somebody without access to the project, or with [a part of it](areas.md) only.
  Being asked gives them none.
- **Somebody outside it**, by their email address, when you may invite guests to the project and the organisation allows
  guests. They become a [guest](guests.md) who sees these questions and nothing else, and the organisation's rules for
  guests hold: the allowed mail domains, the number of guests, the number of emails a day. Somebody who is a guest already,
  also one with [a role on a project](guests.md#a-role-on-a-whole-project), keeps what they have and gets the questions too.

## Answering

The email leads to a page with the introduction and one question at a time; somebody who works in the project finds the
questions that wait for them on its home too. It works on a phone, in a few minutes.
Each answer is stored when the person goes on, so they can stop and continue later, on another device too. At the end
they read all their answers and can change each one until the last day is over or somebody closes the set.

People see **their own questions, their own answers, the introduction and the name of whoever asked**. They do not see
who else was asked, what others said, the requirement an answer makes, nor anything of the project.

- **I do not know** is an answer too. It can name who would.
- **Somebody else knows this** hands the question on. A member chooses another member, who gets the question at once. A
  name of somebody else goes to whoever asked, who decides whether to ask them.
- A **note** holds what belongs to the answer, such as an exception.

Whoever still has questions is reminded on the working day before the last day and on the day itself, never twice on one
day. **Remind** does it by hand, once a day. Somebody outside the organisation who has not opened their link gets a new one.
The link ends with the last day (days are UTC days). A set can be closed early, and opened again with a new last day:
whoever still has a question hears of it, and members can change what they said. Somebody outside the organisation who
had answered everything gets no new link; what they said stays.

While the system of the project [is switched off](close-old-system.md#close-it), nobody answers, whether they are a member or not. They
still read the introduction, the questions and their own answers; the page says that the project can only be read, and asks
for nothing until the system is opened again.

The sets and the answers side by side are still read by whoever could edit the project's documents. They send, remind and close nothing there,
and nobody decides any more what becomes of an answer.

## The answers side by side

**See the answers** has each question once, with everybody who was asked it, in whichever set of the project. Two
questions are the same when their words, their kind, their answers to choose from and their unit are; capitals, spaces and
the mark at the end do not count. Of somebody who was asked twice, the newest answer counts; what they said before stands
under **Earlier answers of people who answered again**.

| It says | What it means | What fits |
|---|---|---|
| Everybody agrees | the same answer from all who gave one | **Suggest a requirement** |
| One answer | only one person gave one | **Suggest a requirement**, or ask somebody else first |
| People do not agree | different choices or numbers | an open point, which is made by itself |
| Different words | two texts; a person reads whether they mean the same | either of them |
| Nobody knows | everybody said so | **Make an assumption** |
| Waiting for answers | somebody can still answer | nothing yet |

- **An open point by itself.** Different choices and numbers make one [open point](open-points.md) as soon as nobody is left
  to answer, with what each side says and who said it. It belongs to whoever sent the questions. When the question came
  from an open point that still waits, the answers go there instead, as a comment.
- **Suggest a requirement** shows the sentence with the answer in it, for you to change, and the document it goes into. It
  waits there as a suggestion with the answers as its [source](sources.md), like every other
  [suggestion](suggestions.md), until somebody accepts or rejects it.
- **Nothing more to do** asks why, and keeps the reason beside the answers.

Somebody can change an answer after that, while the set is open. The page then says so and offers the steps again. When an
answer arrives while you decide, your step is refused and you see the new answer first.

## Who may do what

| | Viewer, Commenter | Editor and above | Project Owner, Admin |
|---|---|---|---|
| Answer what they were asked | Yes | Yes | Yes |
| Write, send, remind, close; read the answers and decide what follows | | Yes | Yes |
| Ask somebody outside the organisation | | | Yes |

Answering needs no role on the project. A copy of a project has none of its questions and answers: they are what people
said for this project. They go when it is deleted for good. Somebody who deletes their account leaves their
answers, without their name.

An Owner or Admin of the organisation has the questions and all answers in [the export of its data](../cloud/organisation-settings.md#data).
Whoever was asked, also from outside, has their own answers in the export of their account.

## For developers

| Part | Where |
|---|---|
| Contract, limits, every route | `packages/platform-client/src/schemas/specs-question-sets.ts` |
| Sets, their people, sending; the hourly job that closes and reminds | `apps/platform-api/src/specs/question-sets/{sets,daily}.ts` |
| One person's answers; when two questions or answers are the same | `…/question-sets/{answers,same}.ts` |
| The answers side by side; what becomes of them | `…/question-sets/{merge,settle}.ts` |
| What the agent is told is known, so that it does not ask again | `…/question-sets/known.ts` |
| The agent's tool [`propose_question_sets`](mcp.md#propose_question_sets) | `apps/platform-api/src/mcp/tools/question-sets.ts` |
| The pages; those of whoever is asked | `apps/web/src/specs/question-sets/`; `/answer/<organisation>/<set>` for members, `apps/web/src/guest/GuestQuestionsPage.tsx` for guests |

Tables: `question_sets`, `question_set_questions`, `question_set_people`, `question_asks` (one row for a question and a
person, with the newest answer) and `question_outcomes` ([database.md](../cloud/database.md)). A guest's access is a row
of `org_guest_grants` with `question_person_id`, so all rules for guests hold without code of their own.

- `value_key` is what makes two answers the same: the chosen options, the number (`24` is `24.0`), or the words.
- `answersKey` stands for the answers a person saw. An outcome sent with an older one answers 409 `stale_revision`.
- The job `specs.question_sets.daily` runs every hour: it closes sets whose last day is over, makes the open points of
  answers that differ, and reminds from 06:00 UTC on. A Monday's reminder goes out on the Friday before.
- Every change of a set sends the project event `question_set.changed`; of the answers, the last one of a person and each
  that they change after it. The activity, the audit log, notifications and job results have ids and numbers, never a
  question, an answer or an address.
- The [kill switch](../runbooks/kill-switches.md) `specs.question_sets` takes the page, the buttons, the agent's tool, the
  reminders and the pages for answering away. Open points and suggestions made from answers stay.
