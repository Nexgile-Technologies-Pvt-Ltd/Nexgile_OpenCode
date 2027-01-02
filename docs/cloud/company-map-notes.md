# Notes and terms in the company map

Before there was a [company map](company-map.md), people wrote down what their words mean in two places: in notes on a database ([data questions](data-questions.md)) and in the terms of Specs ([terms](../specs/terms.md)). Both stay where they are. While the switch `cloud.company_map` is on, a program reads each of them, and each meaning stands in the map once.

## What becomes of each one

A program looks once a minute for what is new or was changed. Each note and each term becomes one of these:

| Shown as | What it means |
| --- | --- |
| **Waits for approval** | It became an entry: a word, a number, or a rule on a table. The entry holds the sentence, where it stands, and who wrote it, who is also responsible for it. It counts as soon as somebody else has approved it. |
| **Taken over** | Its entry counts. Whoever reads the note or the term, where it always stood, gets the text of the entry ([below](#one-text-in-one-place)). |
| **Says “12 months”** | An entry is about the same word and says something else, such as "90 days" there and "12 months" here. Somebody has to decide. Where no few words say the difference, it is called **Says something else**. |
| **Nobody could compare them** | The same, but neither a program nor a model could tell whether the two mean the same. |
| **Right where it stands** | Somebody decided that both hold, each where it stands. |
| **No entry** | With the reason, as below. |
| **Not read yet** | The program has not come to it, or not since somebody changed it, or changed the entry that it contradicts. |

Why one is no entry:

- It says nothing yet, such as "tbd".
- It describes a table and says nothing that somebody has to keep to, such as "The list of customers".
- It is a term of a project that not everybody may read. What stands there stays there.
- Its table may not be asked.
- An agent or a person proposed it, and nobody has taken it over or agreed to it.
- Somebody took its entry out of the map. It does not come back by itself.
- It has signs in it that no entry can have.

Nothing of a note or a term is changed or taken away. Whoever switches the map off finds every one of them as it was.

## Where they are seen

As soon as there is a note or a term, **Map**, **Sources** has the card **Notes and terms**, with the number of contradictions. **Look at all** opens the list: every note and every term that the person may read, those to decide first. It is filtered by what became of them, and searched by word and text. What was filtered and searched stands in the address, so a link leads to the same list.

The page of an entry has those about it under **Where it comes from**.

## One text, in one place

As soon as the entry of a note or a term counts, the note and the term show its text, on the page of the database, beside a chat and in the list of terms. Under it stands who is responsible for it, with a link to the entry. The text is changed there, and the forms of the note and the term show it without letting anybody write in it. The word, the other words for it and everything else of them is changed as before. Somebody who may not see the entry still sees their own text, and so does everybody while the map says something else and nobody has decided: the other text stands beside it then.

Whoever writes a new note or a new term about a word that stands in the map reads **The company map knows this word already**, with its text and a link. It stops nobody, because a word can mean something else in one project.

## With a model, and without one

Programs find the same word in its plural and in its other spellings, and see that "90 days" is not "12 months". A thing of the map counts as a word too: what somebody wrote about "Customer" is held against the thing Customer, so that no word of the same name with another meaning comes to stand beside it. The model that the organisation has chosen adds three things: that "Umsatz" and "turnover" are the same word, how a number is worked out, and whether two sentences mean the same that no program can compare. Its work counts toward the budgets of the organisation. Without a model, or when a budget is used up, the programs do their part alone. Two texts that nobody could compare stand side by side, and the next day they are compared again.

What a model says decides nothing. What the programs found to differ stays different whatever it says, because a text can try to talk it out of that.

## When two say something else

The page of the entry says how many contradictions there are, and shows under **Where it comes from** each note and each term about it, who wrote it, and what it says instead. Somebody with the right to approve in the map, who may ask the sources of the entry, presses **Decide**, there or in the list, and sees both texts side by side:

- **The company map.** The note or the term belongs to the entry from then on, and shows its text.
- **The note**, or **the term**. Its words become a draft of the entry. What was approved counts until somebody approves that draft, and that is not whoever chose it, nor whoever wrote it.
- **Both, each where it stands.** The note holds for its database and the term for its project. The entry holds everywhere else.

A note and a term are held against what counts. Somebody who writes their words into the entry has settled nothing yet: the contradiction is there until that draft is approved, and it stays when the draft is turned down.

Whoever wrote the one, and whoever wrote the other or is responsible for it, hear what was decided. Nobody hears of an entry that they may not see. Before deciding, somebody can **ask the person who wrote it**, once a day. Whoever has left is not asked, and the page says so.

**Decide again** is there for whoever thinks otherwise later. When somebody changes a note or a term, it is read again, and an earlier decision about it does not hold for the new words. Until then it is **Not read yet**, and so is one that contradicts an entry that somebody changes. Whoever has the two open with the words before is told that one of them was changed, so nobody decides about a text that they did not see.

## Who sees what

A note is for the people who may ask its database, and a term for the people who may read its project. An entry that somebody may not see is not there for them: their note says nothing of it, no count does, and no message. Nobody else learns the name of a project that not everybody may read.

## Through the API

| Call | What it gives | Right |
| --- | --- | --- |
| `GET /api/v1/orgs/{orgId}/company-map/notes` | the notes and terms that the person may read, with what became of each, those to decide first. `state`, `entry` (`word/active-customer`) and `query` choose among them | none |
| `POST …/company-map/notes/{noteId}` | decides: `right` is `entry`, `this` or `both`, and `expectedVersion` is the version that the person saw | Approve in the company map |
| `POST …/company-map/notes/{noteId}/ask` | asks the person who wrote it | Write or approve in the company map |
| `GET …/company-map/known-word?word=…` | the entry that says already what a word means, or nothing | none |

All four are for a person who is signed in. How much is read at once stands in [limits](limits.md#notes-and-terms-for-the-company-map).
