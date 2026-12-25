# Content for a decision

Half of what a search finds is old, and two documents say different things. An agent that takes the first hit is wrong with a good quote. So a read of documents says what it is for, and for a decision it gives only what somebody has approved ([#1400](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1400)).

What stands in the business map has its own approval ([map-review.md](map-review.md)): an agent gets only entries that are approved and hold today. This page is about documents, such as those in [SharePoint](sharepoint.md).

## Two uses

```yaml
# ontology/reads/find-rules.yaml, shortened
connection: handbook
call: { search: "${input.question}", limit: 5 }
use: decide
```

| `use` | What an agent gets | For |
| --- | --- | --- |
| `explain`, or nothing written | Every document that the person may read | An answer that a person reads |
| `decide` | Only pages that their owner has approved, in exactly the approved version | An answer with which something is done |

Only a read with `search` has `use`. A read with `decide` gives a list that can be empty, so its `output` is an array without `minItems`.

## An approved page

| What it has | |
| --- | --- |
| Its number in its system | Another name or another folder changes nothing. A copy is another page |
| One version | A new version is not approved. From the moment on in which anybody sees it, with `explain` too, the page is not used until its owner has looked at it |
| An owner | A role of the area |
| A first and a last day | In the time zone of the area. Both count |
| The cases for which it holds | For example `country: DE, AT`. It is compared with the input of the step, as the workflow gives it, and never with what a model writes. A case that does not have the field is none of these. Nothing: every case |

A version that SharePoint does not tell cannot be approved. A draft that only its writers see does not end an approval.

## What an agent hears

| What happened | What comes back |
| --- | --- |
| An approved page fits | Its parts. Each page gives one part before one gives a second one, so that no page hides another that says something else |
| Others fit too | How many there are and why they may not be used: nobody approved them, another version was approved, they hold for other cases or other days. **Not** their titles and not a word of them |
| The person may not read an approved page | Nothing: it is as if it did not exist |
| An approved page cannot be read at the moment | The read fails. Without it nobody knows whether it says something else |
| The Runtime cannot look up what is approved | The read is refused |

The record of the run has every document that was found, with its address, version, date, owner and the reason why it was not used. It is encrypted with the key of the case, because a title can say something about a person.

## Before an answer counts

An agent with a read for `decide` cannot end with what it believes. Its answer counts when the approved sources say it:

1. The approved pages that its searches found, and the rules of the map that it knows, are its sources. A model reads **each one alone**: it sees the case and this one text, and not what another source or the agent says. For each field it gives the value and the passage from which it follows, or nothing.
2. Code looks whether the passage stands in this document, in its own words. What the document quotes from another one does not count.
3. Code compares the values, field by field. Fields that can be compared are numbers, amounts, days, choices, and yes or no, also in a list or in a field of a field. A free text cannot be compared.
4. The answer of the agent has to have these values. When it does not, the agent hears which source says what, and answers again. After three answers that do not fit, the step fails (`answer_invalid`).

| What the sources say about a field | What happens |
| --- | --- |
| One says it, or several say the same | It holds |
| Two say different things, and one of them holds more closely for this case: for Germany, and the other one for everywhere | The closer one holds. The record has both |
| Two say different things, and none is closer | [Their owners decide](#two-that-disagree) |
| None says it, and the answer needs it | The step fails with `not_known`: "I do not know", with how many documents were found that may not be used, and why |
| None says it, and the answer can be without it | The agent has to leave it out |

The agent has to search, and its searches may find at most 12 sources. Each of them costs one call of the model. These calls count for the budget of the agent and not for its `modelCalls`, because nobody can know before how many there are.

An answer that has only free texts is not compared. The record says so (`not_compared`).

## Two that disagree

The owners of both sources get one question with both passages, their versions, dates and addresses. The first answer counts: the one is right, or the other one, or none of them. When one owner is away, the other one answers. When both sources have one owner, the administrators are asked after two days. After four days without an answer, the end is "I do not know".

The answer is kept for this field of this agent and these two versions. Nobody is asked again as long as both stay the same, and other runs that wait with the same question go on with the same answer. A new version of one of them ends it.

The record has the event `sources.compared`: the sources with owner, version, date and last day, what each of them says with its passage, who decided, and what was found and not used.

## Before something is done

An action names the reads on which it rests ([observations](observations.md)). When one of them is a search for documents, the gateway asks two more things:

| Question | When not |
| --- | --- |
| Was the answer behind it held to approved sources, as [above](#before-an-answer-counts)? | A person decides about the action, with the sentence that nobody has checked these documents. The owner of the action is asked, unless the package names somebody. Several of these cannot be decided at once |
| Is each page still what was read? Right before the write, the gateway asks the document system for its version, as the person or the account that has read it, and the area for its approval | The action is refused with `data_changed`, and nothing is written. The same when the reader may not read the page any more. When the document system or the area does not answer at the moment, the action is refused with `unavailable` and can be tried again |

So an action waits for a person after each of these: a read with `explain`, an answer of free text only, and an agent that searches and acts in the same step, because its answer is compared only at its end. Let the agent decide, and let the next step of the workflow act.

After the yes of a person, the pages are looked at once more. A new version that came meanwhile stops the action. For a page that was read with `explain`, only its version counts, because nobody has approved it.

## In a document

A paragraph that quotes another document begins with `> `: quotes on web pages and pages of SharePoint, and the styles "Quote" and "Intense Quote" of Word. So an old rule that a new document quotes does not read like a rule.

## For developers

- `packages/agent-runtime/src/knowledge`: `holds.ts` (cases, days, the closer page), `found.ts` (what may be used), `pages.ts` (the approved pages for the gateway), `compare.ts` (what holds when several speak of one field), `statements.ts` (what a model reads in one source, and the check of its passage), `answers.ts` (what people said before). The tables are [`approved_pages` and `source_answers`](database.md). `gateway/gateway.ts` asks before an action; the pages of a read and the step that held them to the sources stand in `observations`.
- `packages/agent-runtime/src/agent-step/decision.ts` is the way from the answer of the agent to its end. Every call, question and event is a step that is kept, so a restart asks nobody twice.
- A connector for documents gets `onlyPages` in the call and names in `documents` what it has found. For a decision, one that does not name its documents is refused.
