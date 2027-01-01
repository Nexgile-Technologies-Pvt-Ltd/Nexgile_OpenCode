# Notes and terms in the company map

Before there was a [company map](company-map.md), people wrote down what their words mean in two places: in notes on a database ([data questions](data-questions.md)) and in the terms of Specs ([terms](../specs/terms.md)). Both stay where they are. While the switch `cloud.company_map` is on, a program reads each of them, and each meaning stands in the map once.

## What becomes of each one

A program looks once a minute for what is new or was changed. Each note and each term becomes one of these:

| Shown as | What it means |
| --- | --- |
| **A draft** | It became an entry: a word, a number, or a rule on a table. The entry holds the sentence, where it stands, and who wrote it, who is also responsible for it. It counts as soon as somebody else has approved it. |
| **Taken over** | Its entry counts. Whoever reads the note or the term gets the text of the entry. |
| **Says something else** | An entry is about the same word and says something else, such as "90 days" here and "12 months" there. Somebody has to decide. |
| **Both are right** | Somebody decided that both hold, each where it stands. |
| **No entry** | With the reason, as below. |
| **Not read yet** | The program has not come to it. |

Why one is no entry:

- It says nothing yet, such as "tbd".
- It describes a table and says nothing that somebody has to keep to, such as "The list of customers".
- It is a term of a project that not everybody may read. What stands there stays there.
- Its table may not be asked.
- An agent or a person proposed it, and nobody has taken it over or agreed to it.
- Somebody took its entry out of the map. It does not come back by itself.
- It has signs in it that no entry can have.

Nothing of a note or a term is changed or taken away. Whoever switches the map off finds every one of them as it was.

## With a model, and without one

Programs find the same word in its plural and in its other spellings, and see that "90 days" is not "12 months". The model that the organisation has chosen adds three things: that "Umsatz" and "turnover" are the same word, how a number is worked out, and whether two sentences mean the same that no program can compare. Its work counts toward the budgets of the organisation. Without a model, or when a budget is used up, the programs do their part alone. Two texts that nobody could compare stand side by side, and the next day they are compared again.

What a model says decides nothing. What the programs found to differ stays different whatever it says, because a text can try to talk it out of that.

## When two say something else

The page of the entry shows under **Where it comes from** each note and each term about it, who wrote it, and what it says instead. Somebody with the right to approve in the map decides:

- **The entry is right.** The note or the term belongs to it from then on.
- **The other one is right.** Its words become a draft of the entry. What was approved counts until somebody approves that draft, and that is not whoever chose it, nor whoever wrote it.
- **Both are right.** The note holds for its database and the term for its project. The entry holds everywhere else.

Whoever wrote the one, and whoever wrote the other or is responsible for it, hear what was decided. Nobody hears of an entry that they may not see. Before deciding, somebody can **ask the person who wrote it**, once a day. Whoever has left is not asked, and the page says so.

When somebody changes a note or a term, it is read again, and an earlier decision about it does not hold for the new words.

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
