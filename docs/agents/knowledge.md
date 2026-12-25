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

## In a document

A paragraph that quotes another document begins with `> `: quotes on web pages and pages of SharePoint, and the styles "Quote" and "Intense Quote" of Word. So an old rule that a new document quotes does not read like a rule.

## For developers

- `packages/agent-runtime/src/knowledge`: `holds.ts` (cases, days, the closer page), `found.ts` (what may be used), `pages.ts` (the approved pages for the gateway). The table is [`approved_pages`](database.md).
- A connector for documents gets `onlyPages` in the call and names in `documents` what it has found. For a decision, one that does not name its documents is refused.
