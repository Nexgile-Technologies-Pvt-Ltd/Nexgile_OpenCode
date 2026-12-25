# The business map

The business map says what an agent may know about a company: its **objects** (an invoice), the **links** between them (an invoice belongs to a customer), its **reads**, **rules** and **actions**. A machine drafts it from databases, service descriptions and documents. A person decides what an agent may use.

This page describes `@nexgile/agent-ontology/entry` (ONT-1, #1387): one entry, its states, and how a new find meets a map that is there. The files of a package are in `packages/agent-spec/src/schema`; a link is written into the file of its object, and is an entry of its own here, so that approving a name does not approve a guessed link.

## Four states

| State | Meaning | An agent may |
| --- | --- | --- |
| `draft` | A machine or a person wrote it, with its source | do nothing with it |
| `tested` | The automatic checks passed for exactly this content | search and explain with it, marked as not approved |
| `approved` | The owner signed exactly this content | decide and act with it |
| `outdated` | The source changed, or the last day is over | do nothing with it, until the owner confirms |

All 16 ways from one state to another, and who may take each. The table in the code is `STATE_CHANGES`, and a test asks for every one of them.

| From, to | `draft` | `tested` | `approved` | `outdated` |
| --- | --- | --- | --- | --- |
| `draft` | anyone, with a change | the checks | the owner, and the approval says that nothing was checked | no: nobody uses a draft |
| `tested` | anyone, with a change; or a check that does not pass | the checks, again | the owner | the watch |
| `approved` | anyone, with a change; the approved version stays in use | no: a check does not take an approval back | the owner, again | the watch, or the owner |
| `outdated` | anyone, with a change | no: the owner confirms it | the owner | the watch or the owner; the first reason stays |

- **Only a person approves.** `approve` takes who decides, and refuses a program with `not_a_person`, whatever it calls itself. The person has to be the owner of the entry, or to have the owner's role now.
- **An approval holds for one content.** It carries the digest of the content that the person saw. Change one field, and the entry is a draft again; the approved content stays in use beside it (`inUse`) until somebody approves the new one.
- **The digest** (`entryDigest`) is the SHA-256 of `nexgile.agents/v1 <kind>`, a line break, and the content as JSON with sorted keys, without `state` and `approved`, and without the time at which a source was read. It is the same in Bun, in Node.js and in a browser.
- **`usable(entry, 'act', day)`** is the one question that a program asks before it uses an entry. It gives the approved content that holds on this day in the time zone of the area, or null.

## A new find

`mergeDrafts(map, finds, by, at)` joins what a machine found with the map:

| The place of the find | What happens |
| --- | --- |
| is new | a draft |
| belongs to a draft of the machine that nobody touched | the draft is written anew |
| belongs to something that a person wrote or approved | the find waits beside it as a proposal |
| belongs to an entry that a person took out | the entry stays out, and the find is noted |

The place is the kind of the source, which one, and where in it; for a document also the quoted words. The name does not count: "customer" in finance and in service are two entries, and `sameNames` shows them side by side. The same find twice changes nothing, and a proposal that somebody turned down comes back only when the source says something new.

Within one list, finds name each other by the ids that they wish for: an action its object, its way back and the read that checks it, a link its two ends. When the map gives an entry another id (`customer-2` for the customer of the second system), all of these follow. So a list gives each find of a kind an id of its own.

An id stays when the title changes. An entry that went leaves its id behind, so that an old approval never points to something else.

## What is open

A machine does not know everything. What it guessed, what only a person can answer and what a reviewer has to look at comes with the find as `open`, and stands beside the content in the map:

| Kind | Example |
| --- | --- |
| `guess` | "Cancel a refund" looks like the way back of "Book a refund", with the value and the reason |
| `question` | Who says yes before this happens? The draft leaves the field out, or holds the most careful value |
| `warning` | This `GET` has "cancel" in its path, so it may change something |

Each point has a `code` that stays the same, the `field` that it is about, a `risk` (`high`, `middle`, `low`) and its text. When a person writes the field, its points are answered and go. When the owner approves the entry, all go, because the owner saw them. They are no part of the digest.

## Owners who left

`withoutOwner(map, people)` names the entries that nobody can decide about. What they approved stays in use, because they had the right when they signed. The new owner is a change of the entry, so the new owner approves it again.
