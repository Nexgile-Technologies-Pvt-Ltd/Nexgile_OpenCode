# Content for a decision

Half of what a search finds is old, and two documents say different things. An agent that takes the first hit is wrong with a good quote. So a read of documents says what it is for, and for a decision it gives only what somebody has approved ([#1400](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1400)).

What stands in the business map has its own approval ([map-review.md](map-review.md)): an agent gets only entries that are approved and hold today. This page is about documents, such as those in [SharePoint](sharepoint.md). Documents that an area keeps itself for many agents stand in [knowledge bases](knowledge-bases.md), which their owners approve as a whole.

## Who approves a page

The settings of the area name the roles that may own pages:

```yaml
areas:
  support:
    pageOwners: [support-lead, legal]
```

Without `pageOwners`, nobody can approve a page, and an agent that has to decide finds nothing. A person who has one of these roles looks for a document, reads it as an agent gets it, and approves this version. They read it with [their own account](person-access.md), so nobody sees here what they may not read in SharePoint.

They do it in the Console, on the page [Approved documents](console.md#approved-documents).

| Who | What they may do |
| --- | --- |
| The owner: somebody with the role of the page | Approve it, approve its new version, withdraw it |
| Another role of `pageOwners` | Nothing with this page. It has to be withdrawn first |
| An administrator | Withdraw it. That is the careful direction |
| Builder, operator, auditor | See all approved pages |

What is approved is what the document system has at this moment. When the document has another version than the person has read, nothing is approved. A draft, and a document without a version, cannot be approved.

Everybody with the role of the owner gets one email for all of their pages, and it names no document:

| When | What the email says |
| --- | --- |
| Somebody sees a new version | No agent decides with the page until its owner has looked at it |
| 14 days before its last day | Agents still decide with it. After that day none does, unless its owner approves it for longer |
| The day after its last day | No agent decides with it any more |

Each is said once, and not at all when the page was approved again or withdrawn before the email went out. A page that was approved for 14 days or less is told only when it is over. The Runtime looks at the last days once an hour. The Console shows the pages that need the reader first, and the Inbox has their number.

When nobody has the role, the operators read it on the page [Problems](console.md#problems) (`pages.nobody`): how many documents have a new version, and of how many the last day is near or over. The entry goes away when somebody has the role, who then gets the email, or when the documents are withdrawn.

The record of the area has `page.approved` and `page.withdrawn` with the person, the number of the page, its version, its owner and its days. The title is not in it, because nobody can delete from this record.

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
| A first and a last day | In the time zone of the area. Both count. Its owner [hears of the last one](#who-approves-a-page) before it comes. A first day that is still to come at the approval also says [of which orders it speaks](which-day-counts.md). A read can [name the day that counts](which-day-counts.md#a-search-can-say-which-day-counts) in place of today |
| The cases for which it holds | For example `country: DE, AT`. It is compared with the input of the step, as the workflow gives it, and never with what a model writes. A case that does not have the field is none of these. Nothing: every case |

A version that SharePoint does not tell cannot be approved. A draft that only its writers see does not end an approval.

## What an agent hears

| What happened | What comes back |
| --- | --- |
| An approved page fits | Its parts. Each page gives one part before one gives a second one, so that no page hides another that says something else |
| Others fit too | How many there are and why they may not be used: nobody approved them, another version was approved, they hold for other cases or other days. **Not** their titles and not a word of them |
| More than 10 approved pages fit | The 10 best ones. When another one has every word of the search, it may say something else, so the answer does not count: the agent has to search with more exact words, and after three tries the end is "I do not know". When the others have only some of the words, the agent hears that there is more |
| The person may not read an approved page | Nothing: it is as if it did not exist |
| An approved page cannot be read at the moment | The read fails. Without it nobody knows whether it says something else |
| The Runtime cannot look up what is approved | The read is refused |

The record of the run has every document that was found, with its address, version, date, owner and the reason why it was not used. It is encrypted with the key of the case, because a title can say something about a person.

## Before an answer counts

An agent with a read for `decide` cannot end with what it believes. Its answer counts when the approved sources say it:

1. The approved pages that its searches found, and the rules of the map that it knows, are its sources. A model reads **each one alone**: it sees the case and this one text, and not what another source or the agent says. For each field it gives the value and the passage from which it follows, or nothing.
2. Code looks whether the passage stands in this document, in its own words. What the document quotes from another one does not count, and neither does what is struck through in it.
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

An answer that has only free texts is not compared. The record says so (`not_compared`). For a text such as a letter, let [every sentence of it rest on a source](sources-of-answers.md): that works with everything the agent has read, approved or not.

## Two that disagree

The owners of both sources get one question with both passages, their versions, dates and addresses. The first answer counts: the one is right, or the other one, or none of them. When one owner is away, the other one answers. When both sources have one owner, the administrators are asked after two days. After four days without an answer, the end is "I do not know".

The answer is kept for this field of this agent and these two versions. Nobody is asked again as long as both stay the same, and other runs that wait with the same question go on with the same answer. A new version of one of them ends it.

Each answer that names the right one gives a draft of a rule for the [business map](map-review.md): a file for `ontology/rules` with the value, the cases, the owner and the quote. Its state is `draft`. Somebody puts it into the package and approves it there, and until then it decides nothing.

The passages are words of documents that not everybody may open. So the question, the passages of a kept answer and the draft are for the owners of the two and for auditors, and the question also for the person in whose name the run works. Whoever builds the package gets the file of the draft from an owner.

The record has the event `sources.compared`: the sources with owner, version, date and last day, what each of them says with its passage, who decided, and what was found and not used.

## Before something is done

An action names the reads on which it rests ([observations](observations.md)). When one of them is a search for documents, the gateway asks two more things:

| Question | When not |
| --- | --- |
| Was the answer behind it held to approved sources, as [above](#before-an-answer-counts), and does the action take its values from this answer? | A person decides about the action, with the sentence that nobody has checked these documents. The owner of the action is asked, unless the package names somebody. Several of these cannot be decided at once |
| Is each page still what was read? Right before the write, the gateway asks the document system for its version, as the person or the account that has read it, and the area for its approval | The action is refused with `data_changed`, and nothing is written. The same when the reader may not read the page any more. When the document system or the area does not answer at the moment, the action is refused with `unavailable` and can be tried again |

So an action waits for a person after each of these: a read with `explain`, an answer of free text only, and an agent that acts itself, because its answer is compared only at its end. Let the agent decide, and let the next step of the workflow act. The [check of a package](checks.md#documents) says before the release when an agent does it another way.

After the yes of a person, the pages are looked at once more. A new version that came meanwhile stops the action. For a page that was read with `explain`, only its version counts, because nobody has approved it.

**After a refusal, it is enough to search again.** The message names the search, such as "a document from "Search the handbook"". A page counts as it was read last, for whoever has seen both answers:

- An agent that searches again goes on with the new version. With `decide`, this version has to be approved, and the answer has to be held to it. A later search that only explains does not take the place of the one behind the decision.
- With `explain`, the same question asked again takes the place of the first one as a whole. So a page that is not found any more does not stop the action, and a person decides about it.
- When a decision has read a page and a later search does not give this page any more, the action is refused all the same: nobody can tell whether the answer still rests on it. The agent has to decide anew.
- Two steps of a workflow that have seen two versions of a page do nothing together, [as with every other read](observations.md).

### When another agent hears of the decision

Another agent can say something else than what was decided, so what was decided counts only for whoever takes its values:

| What the action takes | What happens |
| --- | --- |
| The answer of the step that has decided, also when other agents have heard of it meanwhile | It is done |
| The answer of a later agent that was told of the decision | It waits for a person |
| The answer of an agent whose [helper](teams.md) has decided, with the same values under the same names | It is done. The agent may add a text, and leave a value out |
| The same with another value, or with one more number, day or choice | It waits for a person |
| Nothing: an agent that was told of the decision acts itself | It waits for a person |

This also holds when one of the steps is in a [run of its own](interpreter.md). For what another agent has said, the record has a second number of each read, `<read>~<step>`, and under this one the read is not decided.

**To test all this without a SharePoint**, write the pages [into the test](tests.md#documents): who approved which version, for which cases, until when, and what changes while a person thinks.

One thing is not checked. When the last day of a rule of the map is over between the decision and a later action, the action is still done: it was decided while the rule held.

## Forty questions

`packages/agent-runtime/src/knowledge/__tests__/forty` has the handbook of a made-up shop with 50 documents and 40 questions about it: ten that an approved document answers, ten that only an old one answers, ten about which two approved ones disagree, and ten without an answer. For each one an agent decides, and something is booked by its answer.

A test asks them with made-up models: an agent that listens to its sources, one that insists on a wrong guess, and readers that invent what a document says. No old document, no conflict and no guess leads to a booking. What an agent books before its answer is clear waits for a person.

A made-up model cannot show how well a real one reads. `forty/real-models.ts` asks the same questions with a model of a vendor, and says how often it was right, did not know, asked the owners, and booked something that is not right:

```sh
TEST_DATABASE_URL=postgres://… bun packages/agent-runtime/src/knowledge/__tests__/forty/real-models.ts models.yaml
```

Two models of DeepSeek on 2026-12-29, one round each:

| Model | Right | "I do not know" | Wrong | No usable answer | Booked and not right |
| --- | --- | --- | --- | --- | --- |
| deepseek-v4-pro | 17 | 22 | 0 | 1 | 0 |
| deepseek-flash | 16 | 23 | 0 | 1 | 0 |

A reader says of each passage what it speaks of, and whether that is the very thing that is asked for, before it writes the value. Without this, 19 of 4,080 passages that `deepseek-v4-pro` read answered another question than the one that was asked: how long a pallet takes, for a delivery to an island. With it, none of 3,400 did.

**What stays open.** Code looks whether a passage stands in the document. Whether the value follows from this passage only the reader says, so a model that misreads a sentence can still be wrong. And a document that shares no word with the search is not found, so nobody learns that it says something else.

## In a document

A paragraph that quotes another document begins with `> `: quotes on web pages and pages of SharePoint, and the styles "Quote" and "Intense Quote" of Word. So an old rule that a new document quotes does not read like a rule. Words with a line through them come as `[struck out: …]`, in each part for itself. The line is noticed in Word files (also in one of their styles), in pages (the elements `s`, `strike` and `del`, and `text-decoration: line-through` in a `style` or in a class of the page) and in Markdown (`~~…~~`), and not in a PDF, where it is only a drawing.

## For developers

- `packages/agent-runtime/src/knowledge`: `holds.ts` (cases, days, the closer page), `found.ts` (what may be used), `pages.ts` (the approved pages for the gateway), `compare.ts` (what holds when several speak of one field), `statements.ts` (what a model reads in one source, and the check of its passage), `answers.ts` (what people said before), `desk.ts` (approving and withdrawing), `draft.ts` (the draft of a rule). The tables are [`approved_pages` and `source_answers`](database.md). `gateway/gateway.ts` asks before an action; the pages of a read and the step that held them to the sources stand in `observations`.
- `packages/agent-runtime/src/agent-step/decision.ts` is the way from the answer of the agent to its end. Every call, question and event is a step that is kept, so a restart asks nobody twice.
- A connector for documents gets `onlyPages` in the call and names in `documents` what it has found. For a decision, one that does not name its documents is refused.

## Documents of a package

Many companies have what agents need in a few files: a manual, a price list, a policy for returns. Nobody needs a document system for them. They are put into the project in Studio, on the page **Documents**, and go with the package through its versions, its tests and its release ([#1765](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1765)).

The page shows what was read of each file before it is added, takes a new version of a file in the place of the old one, and answers a question with the parts that an agent would get, without a model and without a Runtime. There a person also says which agents may search.

Two things are needed besides the document. Studio makes both, and the policy, when the first agent is allowed to search:

```yaml
# connections.yaml
connections:
  documents: { kind: documents, access: itself }
```

```yaml
# ontology/reads/search-documents.yaml, shortened
connection: documents
call: { search: "${input.question}", limit: 5 }
```

An agent finds documents only when this read is one of its `tools` and a policy allows it.

| | |
| --- | --- |
| Files that Studio takes | PDF, Word, HTML, Markdown and text, up to 20 MB each, and Excel, PowerPoint, CSV, emails and zip files with all of these where the switch `studio.gaps.fil` is on. The browser opens an archive of up to 100 MB and an email with attached files, and each file in it (200 at most) becomes a document of its own. Files that are attached to a PDF are not opened, and Studio says so. Studio says what of a file is hidden or was not read. Scanned pages have no text: Studio says how many of them there are, and nothing of them is found |
| Size | At most 500 documents of 900,000 characters each. A longer one is divided into two documents |
| Its class | With the switch `studio.gaps.saf`, the page of a document says which [class of information](classes-of-information.md) it has, such as PROTECTED. It stands as `class` in its head. A marking in its text counts too, and the higher one holds |
| How it is searched | By words, in every language, with the usual endings of a word. Words that every text has, such as "the" or "der", do not count. So who asks for "vacation" does not find "holiday". With `by: both` in the `call`, the Runtime compares the meaning, too, when that is switched on for the area ([search.md](search.md)). An agent that finds nothing is told to ask again with other words and with the words translated, so that a German question finds an English document |
| What comes back | The best parts, at most `limit` of them, each with the title of its document and the headings above it, so that an answer can name the place |
| Nothing fits | The agent hears that nothing was found, and never gets the next best text |
| Who may read them | Everybody for whom the agent works. A text that only some people may see stays in the [document system](sharepoint.md), where each person has their own rights |
| For a decision | Not possible (`use: decide`): nobody approves these documents one by one. A rule of the business map decides |
| Orders in the text | They stay a text. A document gives no right, whatever stands in it, and the [checks of the content](content-checks.md) look at each part before a model reads it |
| Changing a document | A new version of the project, with a comparison like every other change. A Runtime uses it after the next release |

The record of a run names each document that was found with its version, the first 12 digits of the SHA-256 of its text. A test of the package searches in the same documents: `start` cannot give others.

## Facts out of documents

A search finds the parts of a document that fit a question. It does not answer a question whose answer goes over several documents: "Which sites are touched when the contract with Alder ends?" For this, a package can say what its documents say, one fact at a time ([#1774](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1774)):

```yaml
# facts/supply-contract.yaml: what the document documents/supply-contract.md says
id: supply-contract
things:
  alder: { kind: supplier, name: Alder GmbH }
  valve-7: { kind: part, name: Valve V-7 }
facts:
  - id: alder-valve
    from: alder
    link: supplies
    to: valve-7
    words: Alder GmbH supplies the valve V-7 until the end of 2027.
    state: approved
```

`supplier` and `part` are objects of the business map, and `supplies` is a link of it. An agent asks with a read:

```yaml
# ontology/reads/look-up-facts.yaml, shortened
connection: documents
call: { facts: "${input.thing}", to: "${input.other}", steps: 4, limit: 50 }
```

Studio makes the read, and the assistant can draft the facts out of the documents. A person approves them on the page **Documents**, each beside the words that say it.

| | |
| --- | --- |
| What an agent hears of | Only facts that a person has approved and whose words still stand in the document. When a new version of the document no longer says it, or says it only struck out, the fact is out until somebody has looked |
| Without `to` | Everything that belongs to a thing, the nearest first, over at most four links |
| With `to` | Every shortest way between two things. Each fact on it comes with its own document and place, so an answer out of three documents names all three |
| Two names of one thing | They become one only when a person gives them the same name in `things`. Studio shows which ones could be the same |
| Two things with one name | They stay two. An answer has the facts of both, each with its own number (`from_id`, `to_id`), and `about` says what tells them apart |
| Facts that cannot both be true | A link says how many can belong to one: a machine stands at one site. When two documents name two sites, the agent hears both, each with `contradicts: true`, and is told to name both and to choose none. The check of the package says it too |
| A document that is taken out | Its facts go with it |
| Limits | 10,000 facts in a package and 2,000 in one document. One read gives at most 200, and says when there are more |
| Orders in the words | They stay a text, like everything in a [document of a package](#documents-of-a-package) |
