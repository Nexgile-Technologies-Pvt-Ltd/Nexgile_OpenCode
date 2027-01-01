# Find, read, decide and write in the company map

For everybody who wants to know what a word or a number means in their company, and for the people who say so. What the map is, who may do what, and the life of an entry stand in [the company map](company-map.md). The words of this page are those of [the word list](company-map-words.md).

The page is **Map**, **Entries**. It is there when the switch `cloud.company_map` is on. To see it with something in it, press **Open the made-up company** on the first page of an empty map.

![The list of the entries on the left, and on the right the entry Turnover with what it means, how it is counted and where it comes from](assets/company-map-entries.webp)

## Find an entry

Type a word into **Find a thing, a number or a word**, such as "turnover", or "takings" when somebody wrote that down as another word for it. The list shows what has it in its name, in its description or in the other words that people say for it. Do you know the table and not the word? Open **Sources**, or **Filter** and choose the source.

Below the field are the filters that most people need, with how many each of them finds: what waits for a decision, things, links, numbers and words. One of which there is nothing is left out. **Filter** has the rest: the state, the kind, the source, who is responsible, the area and the risk. They work together, and they stand in the address, so a link shows somebody else the same list.

What can do the most harm comes first: numbers of money and guesses before the names of tables. Press **To decide** to see only what waits for a decision.

You only find what you may see: what was approved, over the sources that you may ask. Whoever may write or approve sees the drafts too.

## Read an entry

The page of an entry says, from the top:

1. **What it means**, in the words of a person, and below it how it is counted, with the names that people use and not with those of the tables.
2. Who is responsible, the area, the source with its table, and in how many places it is used.
3. **What it builds on:** the other entries that it names. Each one opens with a press.
4. **What is missing or wrong:** questions, guesses and warnings of whoever found it, and what the entry still needs. An approved number over a table that nobody has approved says so at the top, because nobody gets an answer out of it until then. A draft shows it under **What it builds on**, with the state of each. Programs hold an entry against the whole map too, and warn of two things: another entry has the same name and means something else, or a thing or a link finds its rows by a column that may not bring tables together, so every question that goes this way would be refused.
5. **Everything it says, field by field**, and where somebody proposed a change, what stood there before. **As a file** has the same as text, for people who want to copy it or put it in Git.
6. **Where it comes from**, with the [notes and terms](company-map-notes.md#when-two-say-something-else) that people wrote about it and the number of those that say something else, what it was tried against and when (**Automatic checks**), **Who uses it**, and **What was decided**.

## Decide

Whoever may approve has these buttons below an entry. After each of them the next one that waits opens by itself.

| Button | What it does |
| --- | --- |
| **Approve** | It counts from now on for everybody who may see it |
| **Approve with a note** | The same, with a sentence that stays in the history |
| **Change** | Opens the form. What is saved is a draft until somebody approves it |
| **Reject** | With a reason. What nobody had approved goes out of the map. Of a change, what counted before goes on |
| **Give to somebody else** | Somebody else, or a role, is responsible from now on |
| **Later** | Nothing. It comes back at the end |
| **Not right any more** | With a reason. It stays readable, and no answer uses it any more |
| **Take out** | With a reason. It can be brought back, as a draft |

Whoever may write and not approve has three of them: **Change**, **Give to somebody else**, and **Propose to take it out** with a reason, which waits for somebody who may approve. Their own draft, which never counted, they take out themselves with **Take out**.

In a personal space nobody else is there, so **Give to somebody else** is called **Change who is responsible**. Escape closes the field for a reason while nothing is written in it.

You cannot approve what you wrote yourself, unless you are alone in the organisation. The page says so, and who can. It also says when an action needs two people.

**Several at once**, for whoever may approve: each entry of the list has a box. Choose up to 50, or press the line above the list that chooses all that can be approved together. You see each of them in plain words, and take out the ones that you are not sure of, before you approve the rest with one press. Some have no box, because they are read one by one: actions, numbers and rules about money, whatever has a high risk, what something speaks against, what has a question, and guesses that are not sure. When somebody else decided one of them meanwhile, nothing is approved, and the page says which one it was.

## Write an entry

Nobody has to write all of it: **Let the agent draft** has the agent read the sources and write drafts ([how](company-map-drafts.md)). For one entry press **New entry**, then say what it is:

| Kind | Such as | What the form asks |
| --- | --- | --- |
| Object | Order | its source and its table. The columns come with it, and you say what each one is called and what agents may do with it |
| Thing | Customer | which objects are this thing, and by which key one of them is found in each |
| Link | Order belongs to customer | the two ends, and the column by which they find each other |
| Number | Turnover | what is counted or added up, of which rows, in which unit, by which day |
| Word | Takings | what it stands for, and the words that nobody should use for it |
| Rule | Free delivery | the cases: when this holds, then that |
| Lookup | Look up a refund | what it needs, what it gives back, and how the system is called |
| Action | Pay a refund | the same, and how it is checked, whether it can be taken back, how much is allowed, and when a person has to say yes |
| Example | Turnover of a year | a question and what was asked to get the right answer |

- Type a few letters wherever the form asks for a table, a column or another entry, and take one that it proposes.
- **What it says now** stands below the form and changes while you type: the sentence that everybody will read, what is still missing, and what the checks say. Of a mistake in a formula it also says at which place. Nothing is saved for that.
- **Save as a draft** works too when something is missing. It can be approved when nothing is.
- **Write all of it as text** shows the same as a file. You never need it.
- A name that is taken is said while you type. Press **Save as a draft** all the same, and a link leads to the entry that has it.

## What you typed stays

- It is kept in this tab until you save it or press **Cancel**, also when you reload the page, look at another entry or are signed out meanwhile.
- When saving fails, the page says so and the form stays as it is. Press the button again: it never makes two entries.
- **Somebody else changed the same entry while you were writing:** what they wrote comes into your form beside what you wrote, and the page names the fields. When you both changed the same field, yours stands there, and below it what they wrote. Nothing of theirs is replaced before you save.

## For who runs it

- Writing and deciding needs a person in front of the page: a token can send drafts and nothing else ([who may do what](company-map.md#who-may-do-what)).
- Each step stands in the audit log as `company_map.entry_…`, with the name of the entry and its digest, and without its text.
- The form asks a source for the names of its tables and columns, never for a row. Those names are the ones that Cowork read last ([what is in a source](company-map-sources.md#for-who-looks-after-it)).
- With 1,000 entries the list stands within a second. A page of the list has up to 100 entries, and a map up to 20,000.
- The tests are `apps/web/e2e/company-map.e2e.ts` (each kind, decisions, rights), `company-map-typed.e2e.ts` (what was typed, the audit log, the switch) and `company-map-screens.e2e.ts` (phones, the dark, longer texts, 1,000 entries).
