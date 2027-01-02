# Find, read, decide and write in the company map

For everybody who wants to know what a word or a number means in their company, and for the people who say so. What the map is, who may do what, and the life of an entry stand in [the company map](company-map.md). The words of this page are those of [the word list](company-map-words.md).

The page is **Map**, **Entries**. It is there when the switch `cloud.company_map` is on. To see it with something in it, press **Open the made-up company** on the first page of an empty map.

![The list of the entries on the left, and on the right the entry Turnover with what it means, how it is counted and where it comes from](assets/company-map-entries.webp)

## Find an entry

Type a word into **Find a thing, a number or a word**, such as "turnover", or "takings" when somebody wrote that down as another word for it. The list shows what has it in its name, in its description or in the other words that people say for it. Do you know the table and not the word? Open **Sources**, or **Filter** and choose the source.

Below the field are the filters that most people need, with how many each of them finds: what waits for a decision, things, links, numbers and words. One of which there is nothing is left out. **Filter** has the rest: the state, the kind, the source, who is responsible, the area and the risk. They work together, and they stand in the address, so a link shows somebody else the same list.

When somebody has left the organisation or has no account any more, their entries go on as they are. Under **Who is responsible** all of these people are one line, *Somebody who is no longer here*: choose it, and give what it finds to somebody else. Until then whoever approved an entry last hears when its source changes, or else everybody who may approve.

A link stands in every list with what it joins, such as *Contacts belongs to Customers*. When you may not see one of the two ends, the link keeps its own name alone.

What can do the most harm comes first: numbers of money and guesses before the names of tables. Press **To decide** to see only what waits for a decision.

You only find what you may see: what was approved, over the sources that you may ask. Whoever may write or approve sees the drafts too.

## Read an entry

The page of an entry says, from the top:

1. **What it means**, in the words of a person, and below it how it is counted, with the names that people use and not with those of the tables.
2. Who is responsible, the area, the source with its table, and in how many places it is used.
3. **What it builds on:** the other entries that it names. Each one opens with a press.
4. **What is missing or wrong:** questions, guesses and warnings of whoever found it, and what the entry still needs. An approved number over a table that nobody has approved says so at the top, because nobody gets an answer out of it until then. When the description of a column says that some rows do not count, such as "void: entered by mistake", and a number looks at no such column, both pages say it: that of the number, and that of the table with the names of all these numbers. Leave the rows out in the condition of the number, or write into its description that all of them are meant and what the column is called. A draft shows it under **What it builds on**, with the state of each. Programs hold an entry against the whole map too, and warn of three things: another entry has the same name and means something else; a thing or a link finds its rows by a column that may not bring tables together, so every question that goes this way would be refused; or a thing that came from a file has the same id as a table, and a question with this name means the table.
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
| Match | Clients of Support with Customer | two lists that have no common number, and the fields by which they are compared: name, address, phone and a few more |
| Number | Turnover | what is counted or added up, of which rows, in which unit, by which day |
| Word | Takings | what it stands for, and the words that nobody should use for it. Of the word for your business year, such as "Fiscal year", also in which month it begins ([what agents know then](../agents/questions.md#a-year-that-does-not-begin-in-january)), and of the word for your working days which days of the week, which public holidays and which days of your own those are ([how they are counted](../agents/questions.md#how-many-working-days)). One word says one of the two |
| Rule | Free delivery | the cases: when this holds, then that |
| Lookup | Look up a refund | what it needs, what it gives back, and how the system is called |
| Action | Pay a refund | the same, and how it is checked, whether it can be taken back, how much is allowed, and when a person has to say yes |
| Example | Turnover of a year | a question and what was asked to get the right answer |

- Type a few letters wherever the form asks for a table, a column or another entry, and take one that it proposes.
- **A source that keeps a day as `20261104`** tells nobody that it is a day. Open **Other words and examples** of the column and choose under **Days in this column** how it stands there. Then questions can ask for a month or a year ([days that are kept as digits](../agents/questions.md#days-that-are-kept-as-digits)). A draft of the agent finds such columns by itself.
- **Cents and thousands** look like amounts a hundred times too large or a thousand times too small. Open **Other words and examples** of the column and choose under **How the source keeps it** what fits, such as "4,711 means 47.11". From then on every answer, every number and every limit has the amount in full ([cents and thousands](../agents/questions.md#cents-and-thousands)). A number that divides by 100 itself is named by the checks until the division is taken out.
- **The exchange rate of each row** stands beside an invoice in dollars, and nothing says which way round it is. Open **Other words and examples** of the column and choose under **Exchange rate of each row** whether an amount is taken times it or divided by it, and in which currency it is then. From then on `net * kurs` is an amount in euros everywhere, and the wrong way round is refused with the formula that is right ([the rate of each row](../agents/questions.md#the-rate-of-each-row)).
- **Groups that lie in groups**, such as product groups in larger ones, departments and cost centres, are one table with a link to itself. Open this link, or write one: both sides are the same table, and the field that names the larger one is equal to the key. Then tick **Each "Product group" lies in the one that it points to**. From then on a question takes "Garden" with everything below it, and adds up by the main groups ([groups that lie in groups](../agents/questions.md#groups-that-lie-in-groups)).
- **An amount with the tax and one without it** are both euros, and nothing in them says which is which. Open **Other words and examples** of the column and choose under **Tax in this amount**. From then on no question and no number adds the two up or compares them, and each answer says what its amounts are ([with the tax, or without it](../agents/questions.md#with-the-tax-or-without-it)). A number of the company says it below its formula, when its columns do not.
- **Kilograms and pieces in one column** are added up without a word, and the sum is nothing that anybody has. Open **Other words and examples** of the column and choose under **What it is counted in**: the same unit in every row, or the column that names the one of each row. From then on a question takes one unit, or has one line for each, and no number adds two of them up. Nothing is converted ([several units](../agents/questions.md#several-units)).
- **What it says now** stands below the form and changes while you type: the sentence that everybody will read, what is still missing, and what the checks say. Of a mistake in a formula it also says at which place. Nothing is saved for that.
- **Save as a draft** works too when something is missing. It can be approved when nothing is.
- **Write all of it as text** shows the same as a file. You never need it.
- A name that is taken is said while you type. Press **Save as a draft** all the same, and a link leads to the entry that has it.

## One thing in several systems

A customer is a row in the CRM and a row in the ERP, with a number of its own in each. The page of the thing has two cards for that, and a match has a page of its own.

**Where it lies, and how its key is read** says for each system by which key a record is found, and what is taken off the key first, such as zeros in front. Press **Try the rules** and type the key that one customer has in two systems: the page says whether they are found as one. Nothing is asked there.

**Which system leads for a field** says for each field that several systems have whose value counts, and in how many records they differ.

1. **See the records** reads them now, with what each system says.
2. **Decide** lets one of them lead, or **Nobody yet**. The program proposes one and says why. It is a change like every other one: somebody else approves it. The page stays here, so that you can go on with the next field.
3. Read what stands below a system before you choose it. When the map keeps the field out of every answer there, nobody gets an answer about it any more.
4. **Count again** brings new numbers. They also come by themselves, when the map changes and once a week.

An answer then has the value of the system that leads, and about single records it says what the others have. Where nobody has decided, it says that too, and who can.

**When one of the systems does not know the number of the other one**, write a match: **New entry**, then Match.

1. Choose the two lists. The form proposes what to compare. Each of these fields has to allow at its object that lists are joined by it, and the form names those that do not.
2. **Match now** compares them and says how many are surely the same, how many somebody should look at, and how many have no partner.
3. When somebody has approved the match, questions use it. With **Keep pairs of this match** the two keys of each pair are kept, encrypted, and no name or address. Without it the lists are compared anew for each question.
4. **Look at them** shows the doubtful pairs one after the other: **The same**, **Two things** or **Later**, or the keys Y, N and S. After 20 answers the program works out again from where on a pair is sure.
5. Under **What people said** each answer can be taken back.

How it is counted and compared stands in the guides for [who counts](../agents/who-counts.md) and for [matches](../agents/matching.md).

## What you typed stays

- It is kept in this tab until you save it or press **Cancel**, also when you reload the page, look at another entry or are signed out meanwhile.
- When saving fails, the page says so and the form stays as it is. Press the button again: it never makes two entries.
- **Somebody else changed the same entry while you were writing:** what they wrote comes into your form beside what you wrote, and the page names the fields. When you both changed the same field, yours stands there, and below it what they wrote. Nothing of theirs is replaced before you save.
- **You lose the right to write while a form is open:** the form stays with what you wrote, and the page says that you may read the map but not write in it. Saving works again once you have the right back. Cancel closes the form.

## For who runs it

- Writing and deciding needs a person in front of the page: a token can send drafts and nothing else ([who may do what](company-map.md#who-may-do-what)).
- Each step stands in the audit log as `company_map.entry_…`, with the name of the entry and its digest, and without its text.
- The form asks a source for the names of its tables and columns, never for a row. Those names are the ones that Cowork read last ([what is in a source](company-map-sources.md#for-who-looks-after-it)).
- With 1,000 entries the list stands within a second, and so does an entry that somebody opens by a link. A page of the list has up to 100 entries, and a map up to 20,000. The part of the page for an open entry is loaded after the list; when it does not arrive, the page says so beside the list and offers to load the page again. An open entry fills from the top down: what stands below a part that waits for its answer is not seen before it, for two seconds at the most, so nothing moves away from under a press.
- The tests are `apps/web/e2e/company-map.e2e.ts` (each kind, decisions, rights), `company-map-typed.e2e.ts` (what was typed, the audit log, the switch), `company-map-screens.e2e.ts` (phones, the dark, longer texts, 1,000 entries), `company-map-entries-ahead.e2e.ts` (an entry opened by a link) and `company-map-jumps.e2e.ts` (nothing moves while an entry fills).
