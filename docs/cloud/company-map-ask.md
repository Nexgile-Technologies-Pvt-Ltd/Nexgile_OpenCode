# Ask: one line for everybody

Somebody who wants a number types a question and gets an answer with what it rests on, without a workspace and without knowing where the number stands. This is the part
**Ask** of the company map. It is there when the switch `cloud.company_map` is on. It asks the databases of the organisation, so it needs `cloud.data_agent` too
([the switches](company-map-run.md#the-switches)).

![An answer out of two sources: the number, which entries counted, when each source was asked, and how many rows found no partner](assets/company-map-ask.webp)

## What a person gets

- **An answer**: the number with its unit and its time, the change from the period before where there are several, which source it comes from and when it was asked, the
  tables behind it, and whether it was counted in two ways. It is the same card as in a chat ([questions about data](data-questions.md)), with the same buttons: keep it as a
  page, see the statement, say that it is wrong.
- **A question back**, with two to four answers to choose from, when theirs can mean things that give different numbers and nobody has written down which one counts.
- **Why there is no answer**, and [what comes closest and can be answered](questions-over-several-sources.md#all-or-nothing): nobody has said what a word means, the sources have nothing about it, it asks what will be, it may
  not be seen, it asks for a list or for a reason, it wants something changed, or it is no question about the company.
- **Whoever does not see the page hears the same.** When the answer comes, a screen reader says the number together with what stands beside it on the card, such as how many orders have no customer. It says a question back with its choices, and why there is no answer. The words are in `asked-words.ts` (`saidOf`, `warningsOf`), one for the page, the chats and the desktop app.
- **The next question goes on from the last one**: "and in Berlin?", "by month".
- **What they asked before**, for 90 days. It is theirs alone: nobody else sees it, also not whoever looks after the databases. Words that they
  asked more than once stand there once, with the last time. They can delete what they asked, one by one or all at once, and it goes for each time that they asked it.

## Where a person asks

- **On the page Ask**, the first part of the map (`/o/your-company/map/ask`). Below the line stand examples that fit this person: pages that people keep, words that somebody explained,
  and tables that nobody warns of. Beside it stand what they asked before, which sources they may ask, and who sees what a source was asked. That is said before the first question.
- **On Home.** Words that ask for a number ("how many", "turnover", "wie viel") lead to Ask, and the button says so. Everything else goes where it went before. The words are read in the
  browser. Somebody who cannot start anything else, and may ask, has the box for this alone.
- **In a chat of Cowork without a workspace.** The model of the chat hands a question for a number over, and the same card stands below it. The same words
  asked again in this chat go to the company map without the model of the chat, and are counted again. The chat keeps the question and never the
  number: after the page was loaded again the last card is counted again by itself, an earlier one when somebody presses **Count it again**. The model of the chat does not get the
  number, and it is told that it does not have it.

- **In a chat on somebody's own computer**, in the [desktop app](../desktop/company-map.md): the same card, and the agent of the chat does not get the number.
- **In a terminal and in a script**, with [`nexgile data "turnover of December"`](../terminal/data.md): the same question, with the sign-in of the computer or with a token.

**Go on in Cowork** on a card begins a chat that knows the question, the answer, what is missing in it, how it was counted and which source it is from. What no source can answer, such as a reason or a list, can go
to Cowork too: **Ask it in Cowork** puts the question into its box. Both are there for whoever may start a workspace.

The chat begins with the card itself, and the next question for a number goes on from it in Ask. The model of the chat gets the words of the card as an answer that the app gave, never as words of
its own (`byMap` of a turn, `messagesOf` in `cowork-models.ts`): a model that finds such an answer among its own words writes the next one like it, with a number that nobody counted.

With [dictation](dictation.md) on, a question can be spoken: the microphone stands in the line, as in every long field. Enter asks, Shift+Enter begins a new line.

On paper (Ctrl+P, "Save as PDF") stand the question, the answer with its warnings, and its sources with the day. The buttons, the line and what the person asked before stay away. The plan and the
counting are on the sheet when they are open on the page.

The question stands in the address as a number that means nothing outside (`?question=…`), never with its words. Whoever opens the address of somebody else reads that it is not there.

## Who may ask what

| | |
| --- | --- |
| The right | `data.ask`: Owner, Admin and Editor, and an own role that has it. A Viewer is told that they may read and not ask. |
| The source | Only databases that are open for this person. Another one is nowhere: not in what the model is told, in an example, in a name or in a message. |
| Columns, limits, record, audit log | Those of the database, as in a chat: there is one way to ask, `data-connections/ask.ts`. Every statement stands in the record of the database with the person's name and its title, so whoever looks after the databases sees what a source was asked. |
| Rows | Those that the person may see, by the rule of each database ([who sees which rows](data-rows.md)). When one refuses, the answer is the reason, and never a 0 or a part of the sum. |
| In the middle of an answer | Before each step it is looked whether the person is still signed in and may still ask. A number is given only to whoever may have it at that moment. |
| Money | The budgets of a person, a group and the organisation ([budgets](budgets.md)). Each question to the model is held and counted by itself, in the use of AI under `company_map`. |
| Rules for messages | They hold for the question, for what stands in a source, and for rows ([rules for messages](message-rules.md)). The model sees a sign where a value was hidden; the source gets the value. |

## With the company map, over several sources

When there is a [company map](company-map.md) that this person may ask something of, it comes first. "How much turnover do we make with customers that have an open complaint?" needs the
ERP and Support, and gets one number out of both.

- **The model gets what counts in the map for this person today**: the things, the numbers and the links that fit the question, in full, and the names of the others. A draft, an entry
  that is over, and what rests on a source that they may not ask are not there. It reads more with `read_map`, and looks at rows with `look_with_map`.
- **It ends with one question with the names of the map** (`count_with_map`), and a second way where there is one. A number that people approved is used as it is, and not written anew. A
  program makes the plan and asks the sources, as [One question over several sources](questions-over-several-sources.md) says: all or nothing, in the name of this person, with one line in the
  record for the whole question.
- **How many things fit** ("how many customers were sent more than 50,000 euros?") is how many rows such a question gives, one for each of them. The program counts them, and takes no more than
  1,000: when there are more, or when the question has a `LIMIT` or makes up its lines with a `CASE`, there is no number, and the model has to ask in another way. Nobody reads these lines, so they may be
  grouped by a column that is only shown, such as the number of a customer. A question without `GROUP BY` that gives numbers alone is no list of lines: its number is the answer.
- **The second way never takes a right number away by a mistake of its own.** When only the second way is not understood, the model hears that, and that its question is fine. When it is wrong once more, it is left out, and the card says that
  the number was counted in one way. Two ways that give different numbers give none, as before.
- **A number that was counted, and only asked about, is not lost.** When the rounds end with a mistake in something newer, this number is given with what there is to say of it.
- **The sources are not asked the same twice for one answer.** The model hears what may be wrong with its count, and most often sends the same once more, as it is or with a second way beside it. Then the
  program takes what the sources have said a moment ago, after it has looked again whether this person may have it and whether the map says the same. When the answer is there, nothing of it is kept.
- **A card shows one number, or the numbers of one row.** Several whole-company numbers of one unit ("how many letters in December, and how many in November?") stand on the card one below the other, each with
  its name. Of two numbers for each region ("how much did each region buy, and how many complaints did they have?") the card shows one, and says beside it which one it is and what has to be asked by
  itself. The time on the card is the one of what it shows: when one of the numbers that stand there has no day it says none, also when the question is about December.
- **A value that people call otherwise** stands on the card in their words ("web", not "10"), when the map has a word for each value of that column in the answer.
- **The card names the sources** and has the question with the names of the map in place of the statement. **How it was worked out**, at the card, opens below it what each source was asked, how long it took and what it read ([the plan](questions-over-several-sources.md#how-it-was-worked-out)).
- **What the map does not know** is asked of one source with its own statement, as before. The card then says that it is not out of the company map.
- **A word that means several things** goes by what this person [chose in a chat](data-questions.md#with-the-company-map), and that stands on the page with **Forget**. Otherwise the model asks back. A
  question that was counted before is worked out anew after another choice. What the page Quality measures goes without the choices of anybody.
- **An entry that changed in between** asks anew: what was counted with the map is counted again the same way only while the map says what it said.

A card of the map, also one over several sources, can be [kept as a page](data-questions.md#a-page-over-the-company-map) and asked again. An organisation without a map notices nothing of all this.

## How a question is answered

1. The question is looked at by the rules for messages. Nothing is kept or asked before.
2. **Was it counted before?** The same words of the same person, or a page that people keep under these words, are counted again the same way, without a model, as long as
   nobody changed a note of that database since. So the same question does not get two numbers, and the second time takes as long as the database does. A statement that has the
   days of then ("last week" as two dates) is not used on another day.
3. Otherwise a model works it out (`company-map/ask/answer.ts`). It gets the sources that the person may ask, with their notes, tables and columns, and tools that only read: find
   tables, read columns, look at some rows. It ends with one of three tools: **count**, **cannot answer** or **ask back**. With a map it has three more, which
   [the part above](#with-the-company-map-over-several-sources) names. What it writes beside them is read by nobody.
4. **Count** takes two statements. Both go to the database at the same moment. When they do not give the same, there is no number: the model is told and tries again, and at the
   end the person reads that two ways of counting did not agree.
5. The card is made from the rows. What the model says beside the number (the unit, the time, how the second way counts) is shown only when it has no number, name or address that
   the question, the statement or the source did not bring, and no claim such as "approved" (`packages/shared/src/databases/model-words.ts`). The same holds for the words of a page that somebody else
   keeps. A statement that holds its own answer, such as `select 318 from orders` or `count(*) * 0 + 318`, is refused. What was tried against all this stands in the
   [list of tries](../security/company-map-tries.md#questions-without-a-workspace).

It takes at most nine questions to the model and two and a half minutes. All limits are in [limits](limits.md).

What asks for something that is [stopped](company-map-changes.md), such as a number whose column is gone, gets the reason before a model is asked: a word of the question is the name of the entry, or
one of its other words. The model hears the same of every other question. When it goes by a stopped number all the same, nothing is asked and the reason is shown.

**A time that was forgotten.** When the question names one ("2026", "last quarter") and nothing in what the model wrote chooses days, the model is told once. The card never names a time that nobody chose. A name is no time: `SELECT turnover AS turnover_2022` counts all years.

**A share, an average, a median or a sum so far that was forgotten.** When the person asks for one of them and the model wants to count plain amounts, it is told once how it is written
([out of the lines of an answer](../agents/questions.md#out-of-the-lines-of-an-answer)). When it means the amounts after all, it stays with them. The card says of how many lines its number is made.
The other way round too: "by how many did our orders change?" asks for a number of orders, and a percentage is no answer to it.

**How it is for most of them.** "How long does an answer usually take?" and "how long do most customers wait?" ask for [the one in the middle](../agents/questions.md#how-it-is-for-most-of-them), and "within how many days do nine of ten
have their answer?" for a place among all of them. When the model takes `avg(…)` for the first, or anything else for the second, it is told once how `median` and `percentile_cont(0.9)` are written. A number of the company stays: the
company has said how it counts that. The words are known in eleven languages (`packages/shared/src/databases/model-words.ts`).

**Too many lines, and a shorter way.** "The best product group in each region", with the region that the CRM has for each customer, needs a line for each customer and group from the ERP, and that can be more than one question may
read. When the map knows a nearer table with the same groups, such as the sales office of the order, the model is told that way once. Otherwise the person reads which limit it was and who can change it.

**A question in another language than the map.** People ask in their own language, and the map stays as the company wrote it (`packages/shared/src/databases/asked-in.ts`).

- No word of the question stands in the map then. The model hears the names of the words that the company explained, and in a map that is too long to be told in full it can look for entries by words of the map (`read_map` with `words`).
- A month or a day below the number is written by the program in the language of the question, with its digits: "2026年12月", "ديسمبر ٢٠٢٦". The names of things and the unit of a number of the company stay as the map has them.
- What the programs read in a question by themselves is read in every language of the app, and in Hindi and Arabic: whether it names a time and which one ("le mois dernier", "先月", "vor zwei Wochen", "지난 세 달", "قبل شهرين";
  `time-words.ts`), a month by each of its names ("十二月", "सितम्बर", "كانون الأول"), a quarter or a half of a year ("4e trimestre", "1/4분기", "H2 2026"), a country ("the US", "ब्रिटेन", "للسعودية"), a share, an average, a median or a sum so
  far, whether it holds one number against another, whether it wants one number or one for each, the oldest or the newest one, money, and the business year ("今期", "वित्त वर्ष"). `in-every-language.test.ts` holds the same questions in
  eleven languages against each of them, and words that only look like one: "翌日配送" is a way to send something and no day, "タイヤ" is a tyre and not Thailand, and "결제 수단" is a means of payment and not Sudan. A word that is missing there
  brings no wrong number by itself. It means that nobody is told when the model forgets what the word says.
- Working days are known by their words in these languages and in some more ("営業日", "jours ouvrés", "أيام العمل"). A question for them that was counted with every day goes back to the model once, with the
  [function that leaves weekends and holidays out](../agents/questions.md#how-many-working-days) and the word of the map that says which days those are. For "how many per working day" the model hears of
  [`working_days()`](../agents/questions.md#how-much-there-is-per-working-day), and how many of these days the time has (`ask/working-days.ts`): a program counts them, by the word of the map, or from Monday to Friday where no word
  says it. When it stays with every day, the number says so beside it.
- Whether a number for each of something is missing ("je Verkäufer") can only be told by the word itself where the question and the map are in one language. In another one the model is asked about it only where a single number came.
- A number in the question may stand in what the model writes, however the person wrote it: "15,000", "15.000", "15 000", "15k", "15 Tsd.", "1万5千", "١٥٠٠٠", "5 लाख", "half a million", "un million et demi". Any other one is refused, and no digit of any alphabet stands in the words beside a number when nobody gave it.

**What a database takes without a word.** A real model writes questions that run and count something else (`packages/agent-spec/src/asked/slips.ts`). Each of these gave a wrong number that looked right:

#### The time

| What the model writes | What happens |
| --- | --- |
| A time only inside of `EXISTS`: the customers of 2026, and what they bought in all years | The model is told once. Who stays with it gets the number with a sentence beside it: "Counted over all days" |
| A time only behind a number in `ORDER BY` or `HAVING`: the largest customers of 2025, each beside what they bought in all years | The model is told once. Who stays with it gets the number with a sentence beside it, and no time of its own |
| A time only behind the number that is shown: the turnover of December, for the regions above a million in all years | The model is told once. Who stays with it gets the numbers with a sentence beside them. Where the number is called behind `AS` as it is called in the map, `HAVING` goes by the one that is shown |
| One time of two: "the turnover of the fourth quarter with customers who sent a claim in 2026", with the claims of all years | The model is told once. It is not told when one time is named, or when each of them stands somewhere |
| A number that goes by another day than the question: "How many jobs were finished in December?", with a number that counts the jobs planned for December | The model is told once which day of the same rows the question names, such as "Finished at", and chooses the time by it: `during(finished_at, '2026-12')`. Nothing is said when the question has no word for a day, when its word stands in the name of the day by which the number goes, or when the number itself is called so ("Finished jobs") |
| A time by one day and a line for each month of another one: `date_trunc('month', ordered_on) … WHERE during('2026')`, with a number that goes by the day on which the orders left (`twoDaysIn` in `packages/agent-spec/src/asked/other-days.ts`) | The model is told once that these are two days of the same rows, and that `date_trunc('month')` without a column goes by the day of the number. Nothing is said where both days are written out, because then somebody means both |
| Days that begin with something else: "how many days from the order to the arrival?" with the number of days from the sending on | The model is told once what the sentence of the number says, and to take the day of the order |
| A single day, for a number whose sentence says "in the 90 days that end with the day" | The model is told once to ask for the 90 days |
| 0 for a time before the first row of its source, whether the question says `during('2022')`, `year(ordered_on) = 2022` or the two days, and also when it is counted with a statement of one source | There is no number, and the person reads of which day the first row is. The same holds for a sum or an average of such a time, for which a source has no value at all. A page does not keep such a 0 either |
| 0 for days that have not come yet: "the margin of the first quarter of 2027", asked in December 2026 | The model is told once that nothing of it has happened yet, and that it can say so |
| A number that says how things are today, for a question about a year that is over | The model is told once that nobody kept it, and that it can say so. Who stays with it gets the number with a sentence beside it: it is not of that time |
| A number that leaves out who has gone, for a time that is over: "How many customers ordered in 2025?" with a number that counts only customers who have not left | The model is told once how to count everybody of that time. Who stays with it gets the number with a sentence beside it: rows in which "Left on" has been filled in since are missing |
| 0 in a time, with a number that says how things are today, such as the contracts that run | The model is told once to leave the time out |
| How something stood on a day that is over: "How many open claims did we have at the end of June?" A table says how things stand now, and with the end of June beside "Open claims" only what was written on that day and is open today was left: 0, where 52 were open | The map tells the model of each such number how it reads for another day, when the sources have both days: what had begun by then and had not ended. Who puts the time beside the number all the same, leaves it out, or says that nobody knows it, hears this once. [Which numbers are meant, and what the card says](#how-something-stood-on-a-day-that-is-over) |
| The day of today in the question: "How much is overdue on 31 December 2026?", asked on that day | A number that says how things are today is the answer, and nothing is said about a missing time. When the model puts the day beside it, it is told once to leave it out |
| 0, because each row would have to lie in two times at once: "who ordered in 2025 and in 2026?" asked as one order of both years | The model is told once to look for a row in each of these times |

#### Which rows count

| What the model writes | What happens |
| --- | --- |
| Something that a person names and the model never looks at: new customers "who sent a claim", without the claims | The model is told once. A table that each row leads to is not missing, such as the customer of a claim |
| Customers whom a number of the company names, such as "our active customers", where the model counts for everybody | The model is told once which condition takes only them: the one by which the number knows them |
| "How many customers do we have?" in another language than the map's, counted as all rows of a table, where the company has a number "Customers" | The model is told once which number that is, and who is one by it. When it stays with its own count, the card names that number. Nothing is said when the number counts just these rows |
| The number of customers for "how many active contracts do we have?" (`countsOtherThan` in `ask/named-in-map.ts`) | What stands behind "how many" is counted, so the model is told once which table that is. Who stays with it gets the number with the sentence "This is how many customers there are. The question asks for contracts." |
| The number of claims, where the model itself says that customers are counted | The model is told once that a customer can have several. The unit on the card is that of what was counted |
| Customers counted by a number that one of them can have twice: the customer number of the orders, where the map says that an old number names the new one (`moved_to`, `first_by`) | The model is told once how each counts once. Who stays with it gets the number with a sentence beside it |
| Jobs or contracts are counted, and most numbers of the company about them leave out those of test customers, which only the table of the customers says | The model is told once, with the condition as the company writes it. Who stays with it gets the number with the sentence below it. What a number only needs to work is no such condition: "Contracts ending" takes the contracts with an end because it goes by that day, and a question for the active contracts has to count those without one |
| Rows that are only looked for, such as "customers with an order", with the cancelled ones among them, which most numbers of the company leave out | The model is told once. Who stays with it gets the number with the sentence below it |
| `state <> 'done'`, where most numbers of the company leave out the cancelled ones | It leaves something out, and not the same, so the model is told once |
| A sum of its own, where the number of the company leaves rows out that are in it | The model is told once which rows these are. When it puts one of these conditions right and forgets the other, it hears of that one again. Nothing is said where both count the same |
| A number with conditions of its own that decides which lines there are: `HAVING overdue > max(credit_limit)`, for "Who owes us more than their limit?" | The model is told once which rows the number counts, when the question calls it by none of its names. When the number says something about today, such as "the due day is over", it also gets the same question without this condition, written out. Who stays with it gets the answer with a sentence below it: "What counts here is decided by the company's number Overdue" |
| A number that people have approved is taken with a condition more, which the question does not say: "How many customers do we have?" as `customers` without those with a revoked contract (`packages/agent-spec/src/asked/words-chosen.ts`) | The model is told once which word it takes or leaves out, and that the number says itself which rows count. Whoever stays with it has "What has “revoked” as “Contract state” of “Contract” does not count here, and the question does not say so." below the number. What a question says in any form, or what the map has a word for, is no such condition, and neither is one that belongs to a column with a name of its own (`FILTER`). In a question that is not in English only what is left out counts, because “Umsatz im Norden” says `North` in its own words |
| The model takes only the rows with yes at a column which the question does not name | The model is told once. When it stays with it, the card names the column, beside what it says of rows that are left out. Nothing is said of a column that tells which rows count at all, such as "active" |
| Customers who have left, taken out though nobody asked for it | The card says below the number which rows are not counted here. So two answers that differ say why |
| "How many machines do we have?", counted with those that were sold long ago, though the map says what "Disposal date" is | The model is told once that this day says which ones are gone or over. Who counts them all the same gets the number with that sentence beside it. Nothing is said when the question names a time: of the machines bought in 2025 some are gone by now, and they count |
| Two things that only belong to the same customer, such as "orders that came out of a call" in a map where no link leads from one to the other | The model is told once that the map does not say which of them belong together, and that it can say so. Where both lead to one order, such as a parcel and a claim, it is told to hold them together by that order |
| Two ways of counting that differ, and one of them counts the test accounts, which most numbers of the company leave out | There is no number yet, and the model reads which conditions these numbers have |

#### Only a part of the rows

| What the model writes | What happens |
| --- | --- |
| A code, a long number, a share or a span of time that a person names and the model never uses: the whole stock for "L-20: pieces in stock?", every month for "less than 78 percent", all claims for "within 14 days", "14日以内" or "14 दिन के भीतर". A number in percent that is held against 0.78 is one of them | The model is told once. When it stays with it, or has no round left, the card says beside the number that what was counted does not name it, also when the same is asked again and on a page that is kept. Nothing is said where it has worked out the days, or where the company's number has them |
| The share of those on time for "how many of a hundred left too late?" (`restAsked` in `ask/not-written.ts`) | The model is told once that the number is the other part of the whole, and how the rest is written. When it stays with it, the card says that what was counted does not name "too late" |
| The whole turnover for "turnover by month, forklifts only" (`ask/only-some.ts`): the question says "only" or "for" in one of nine languages, or it speaks of customers who did something ("turnover with customers who rented a crane"), and every row counts all the same | The model is told once to look for the column that says it. When it stays with it, the card says that what was counted does not name "forklifts only". Of "for" in another language than English only the model hears, unless a source says that it is one of its values: for "Umsatz mit Mobilkranen" up to six columns for a kind are read in tables that were not looked at, and where one of them has "Mobilkran", the model hears where, and the card says it too (`kindsElsewhere` in `asked/kinds.ts`) |
| Every invoice of each customer who has a contract for a lift, for "turnover by region, only with lifts" (`packages/agent-spec/src/asked/all-of-theirs.ts`), although a line of the invoice leads to its own contract, or by way of that contract to its own lift (three links at most) | The model is told once which line leads there and by way of what, with the condition written out for it to copy, and what to begin with when it asked the customers for a number of the company. It looks from there. The same where the invoices of a customer are looked through for one with a lift, and not the invoice itself. When it stays as it is, the card says that invoices count that have nothing to do with such a contract. A question that speaks of the customers ("turnover of customers with a lift") asks for just that, and nothing is said |
| "Only gas", with gas looked for in `EXISTS`, and a number that adds up every line of the bills (`packages/agent-spec/src/asked/every-line.ts`) | That is all that stands on a bill with gas on it, the power on the same bill too. The model is told once to put the condition into `WHERE`. Who means it so, such as "the turnover of orders with a lamp in them", gets the number with a sentence beside it |
| A word of the question that stands in a column at which nobody looked: "How many repairs?", counted over all jobs, where "Kind" says which job is a repair | The source itself is asked what stands in such a column (`ask/what-stands-there.ts`), with the rights of whoever asks, for three columns at most, and once for an answer. The model is told once which value it is. When it counts all rows all the same, the answer says that "Kind" can be "repair" and that all the others count here too. What the map says of the values itself is not asked for. A name that says more than the question does not count as an answer to it: where a job is called "Repair job", "repairs" can still mean those of the kind "repair", and "repair jobs" means all of them. German writes words together, so "Mieterlöse" names the article "MIETE" on the lines of an invoice. What somebody did has the name of it as well: "customers who complained" are those with a call of the topic "complaint", and "machines that were inspected" those with an "Inspection". When no value is a word of the question, as with "Reparatur", the model is told the values once, and the answer says nothing. A word by which the question to the source chooses somewhere else counts too: "kWh of gas", chosen by the customers who have a contract for gas, would add up their electricity as well, while each line of a bill says itself whether it is gas |
| A word of the question that only a code can mean: "Turnover with companies", where the kind of a customer is "B" or "P", and nobody has written down what the two stand for. A description such as "Which kind of customer this is" explains none of them | The model is told once which codes there are, also when they stand at the customer and the question counts bills, and that it asks the person which one is meant. It does so only when the word stands nowhere in the map. An answer that chooses by such a code all the same says it: only the rows count in which "Customer kind" is "P", and nobody has explained what that means. Nothing is said when the question names the code itself. Describe the column, or write words for its values, and the question is answered at once (`asked/codes-chosen.ts`) |
| A country or a month that the question names and the model leaves out: "turnover in Poland" over all countries | The model is told once, with the country as the map writes it (`country = 'PL'`). When it asks back what "Poland" is, it hears in which column the countries stand |
| A country that nobody named | The model is told once that neither this question nor one before it names it |
| "Turnover of 2026 with customers who rented a crane", looked for among the contracts that run today (`looksToday` in `packages/agent-spec/src/asked/on-another-day.ts`): whoever has brought the crane back since is missing. The map has such conditions in its numbers of today, and its line "What counts here" says now that they belong only to a question about now | The model is told once to leave out what is held against today. When it stays with it, the card says that the contract goes by its last day as it is today, and the time of the answer by the day of the invoice. A question without a time of its own is about now, and nothing is said |
| "Turnover by quarter with customers who rented a crane", where the model brings the cranes along with JOIN (`ofThemAll` in `ask/only-some.ts`): such a turnover cannot be chosen by its cranes, and the refusal writes it by the lines of the invoices, which hold only what the cranes brought | For such a question the refusal says instead that everything of these customers counts, and how they are looked for without JOIN. The card needs no sentence |
| A main group such as "Garden" that is asked by its name, and what hangs at the groups below it is missing from the number | Where the map says that [groups lie in groups](../agents/questions.md#groups-that-lie-in-groups), the model is told to take Garden with everything below it. When it asks for Garden alone, the answer says how many groups lie below it and that they do not count |

#### Codes, marks, empty values and words that nobody explained

| What the model writes | What happens |
| --- | --- |
| A count or a sum over a table with a code that nobody explained: a status `AK`, a mark for rows that are gone, a customer group `X`, the day on which a machine left | The model is told once which columns these are, looks at their values, and leaves out what certainly does not belong to the question. Otherwise the number stands there with a sentence beside it: nobody has explained them, and every row counts. It is also said of rows that only choose others, such as the jobs of "customers with an open job". It is silent about a column that the question or its number looks at, that has a description, or whose values speak for themselves ("open", "cancelled"). Explain it under **Map**, in the description of the column, and every answer knows it |
| The same after somebody explained the code: "void: entered by mistake, it does not count". The question, or a number of the company that was approved before, counts every row all the same | The model is told once what the map says, and how many of these rows have each value, and counts again without those that do not count. An answer that stays with all of them says it beside the number: "done" 4,866 and "void" 177. The source is asked for these counts beside the question, with the rights of the person, and where none of the counted rows has such a value nothing is said. It is silent about an explanation that takes nothing away ("10: web, 20: shop"), and about a number whose own description says what it does with this column. A number of the company is left as it is when the map only says that some of these rows are credit notes: they are in it with their minus. The sentence stands on the card all the same. What a line of an invoice leads to, such as the contract that says which crane it was for, is not looked at: that this contract is over says nothing about the invoice |
| The same when the question looks at the code, but only at one of its values: "contracts that began in the 4th quarter" leaves out the offers (`AN`) and keeps the cancelled ones (`ST`). Or a sum leaves out the credit notes, of which the map says "its amount is taken off", and takes nothing off | The model is told once what the map says of exactly that value, and how many such rows there are. An answer that stays with its number says it beside it: such rows count here too, "ST" 40, or such rows are left out here, and nothing is taken off for them. It is silent when the question names the value itself, has a line for each value, or asks for the share of these rows |
| The same number, and nobody has explained a code of its table | The model is not told to look which rows do not belong to it: people approved it as it is. That nobody has explained the code stands on the card |
| Rows that a column with yes or no marks as gone, as a test or as a draft (`deleted`, `is_test`, `storniert`), at which the question to the sources does not look (`packages/agent-spec/src/asked/marked.ts`) | The source is asked how many of the rows that count are marked. With none, nothing is said. Otherwise the model is told once and leaves them out, and the card says what does not count. Who counts them all the same, and a number of the company, get a sentence beside it: "Rows that count here too, although “Test” of “Invoice” is yes: 100". Where the rows of two sources count together, it is how many there are in all |
| The same of a column that says what is over, such as `active` with no, or `archived` with yes | No model is told to leave them out, because a customer who is not active any more can be meant. The card says how many of them count here too. Where only the active ones were counted, it says "Only the rows with yes at “Active” (Customer) are counted here, and your question does not name that" |
| A value that only fills an empty field counts for what it looks like (`packages/agent-spec/src/asked/nothings.ts`): `n/a` and `-` for "How many customers have a phone number?", 9999-12-31 for "without an end" in `left_on IS NULL` or in how long a contract runs, 1900-01-01 among the customers born before 1960 and in their average age, 0 stars of whoever gave none | The source is asked for these values alone, beside the question and by whatever door it came, and only among the rows that it counts. Where there are some, the model is told once which these are and how many rows have them, and leaves them out or counts them as empty. An answer that stays with them says it beside the number. A number is taken for none only when it stands apart from all the others: below 0 where nothing else is, 0 where a scale begins with 1, or 99999 beside prices up to 400. The same holds for a number that the company has approved, such as "Average stars", until its text names the value. Where another system says which rows count, such as the region of a customer, the source is asked for all rows of its table, and the sentence says that some of them may count. Nothing is said of a value that the map explains ("0: not rated" explains none), of a plain sum, or when the source does not answer within five seconds |
| One value that is written in several ways (`packages/agent-spec/src/asked/written-ways.ts`): `town = 'Stuttgart'`, where the source has "STUTTGART" and "stuttgart " too, and a list by town with a line for each of them, so that the largest town is not the first | **In a list** all ways of one town become one line: the source counts once more with them together, which is right for an average as well, and the sentence below the list says so. **Beside a condition** the source is asked for the other ways of the same text, and for nothing else. The model is told once which ones stand there, and how many rows have them, and names them in the condition too. An answer that stays without them says so beside the number. **Of different values** (`count(DISTINCT town)`) the model is told once to count the lines of such a list, in which each town is one, and an answer that keeps its number says how many there are when they are written alike. Capitals, blanks, umlauts ("Köln", "KOELN"), accents, and a hyphen or a point between two words do not count. "M" and "m", "L-20" and "L20" stay two, and so do two ways that differ by a typing mistake, and two keys in which capitals count (`0015g00000ABCde` and `0015g00000ABCDe` are two customers of a CRM). A list stays as it is, with a sentence, when the column has more than 300 different values. Nothing is done with a column whose values the map lists (`enum`), that is personal, or that is a key: of its table, or one by which a link of the map goes |
| A word by which somebody judges, such as "best", "large" or "important", in the languages of the product, Hindi and Arabic: "Combien de gros clients ?" counted as the key accounts, the best customers as those with the most turnover | The model is told once that nobody has written down what it means, and then says so or asks back. When it stays with its number, the card says that nothing that was counted says what the word means. Nothing is said when the question says by what ("best by turnover"), or when a table, a number or a word of the company has it |
| Something else for a word of several words that the company has written down, such as "quiet customer" | The model is told once what the word means. It is not told when its question says the word, or uses a number whose sentence has it |

#### Tables that hold the same thing several times

| What the model writes | What happens |
| --- | --- |
| `sum(pieces)` over a table with the stock of each day: each pallet counts once for every day on which it stood there, and `count(*)` over a copy of all orders for each day, in which each order stands again and again (`packages/agent-spec/src/asked/standings.ts`) | The [last day](../agents/questions.md#the-stock-of-each-day-and-the-versions-of-a-customer) of the time that is asked for counts, and the card says which one it was |
| A table with a row for each time that a customer moved, and no version chosen (`histories.ts` beside it) | The model is told how the version of today is chosen. Who stays with all of them gets the number with a sentence beside it |
| A list that keeps a row for each time, such as an address from January 1 until June 30 and the next one from July 1, and nothing in the question to the source says which time is meant. Contracts by town would stand in each town where their customer has ever lived | The model is told once how a row of today is chosen. Who stays with it gets the number, and the answer says that all of these rows count |
| The same list on one side of a question over two sources: jobs of the field service by the town of their customer, where the billing keeps the addresses | One row of each customer counts, and it is the one of today: first a row whose time has begun and is not over, then the one that began last. The answer says so below the number. A question that chooses a fixed day ("on 2026-03-31") gets the row of that day. Where the day stands in the other source ("at the time of each job"), it is refused with the reason, because one row of each customer cannot be right for all of them |
| A table with a line for a total among the lines that it adds up, as in a list out of a spreadsheet: North 100, South 200 and "Total" 300 in one column (`packages/agent-spec/src/asked/total-lines.ts`). Its sum is 600, and the region with the largest turnover is called "Total" | The source is asked whether such a word stands in a text of the table: "Total", "Gesamt", "All regions" and the like in nine languages. Where there are some, the model is told once which ones and how many, and leaves them out. An answer that stays with them says beside the number that something is counted twice. "Total" that has less than a third of the sum is taken for a customer of that name, and "All" only for a total when the sums say so: a price for all customers is a price. Only tables that belong to no other table, or that are told apart by several columns such as region and month, are asked, and those that say what these columns mean. One without such a line is asked once an hour for each person. Nothing is said of a word with more around it, such as "Total North", nor of a total whose column is empty |
| The same business that stands in one table several times, added up as one amount: what came beside the budget and the forecast (`scenario`, `plan_ist`, `is_budget`, or a table of its own for the scenarios), version 1, 2 and "final" of one budget, an offer beside its order, its delivery and its invoice (`doc_type`), or the books of two standards (SAP's `RLDNR`, "Depreciation area") | The source is asked which values the rows have that count here. Nothing is said when there is one alone, when the others add up to nothing, when the question looks at that column, and when the years are all that differ ("Budget 2025" and "Budget 2026"). A version is only looked at in a table of plans or of offers, and where it is a part of the key: then the source is asked whether anything stands there in two versions, because a column "Version" elsewhere often only counts changes. Otherwise the model is told once, and takes what came or the invoices, gives each a number of its own, or a row for each version. When it does not, the number stands there with a sentence, and with how many rows are of which kind |

#### Amounts, units and currencies

| What the model writes | What happens |
| --- | --- |
| `turnover_of_products AS margin`: a number below the name of another one (`packages/agent-spec/src/asked/misread.ts`) | It is refused, and the sentence names both |
| The number of pieces for "what did we sell, in euros?" | The model is told once that its number is no money. Nothing is said for "how many invoices in euros?", or where the unit is a currency or a word for an amount |
| "Workshop costs by branch", answered with a list of jobs of which only the number of rows was to be taken, as an amount in EUR | 2,021 jobs are no 2,021 euros. The model is told so, and adds the amounts up. A count of rows never stands beside a currency |
| "How much is still not paid?", "Wie hoch sind unsere offenen Posten?", and the answer is the number of what is overdue (`packages/agent-spec/src/asked/open-or-late.ts`) | The model is told once that what is not due yet is not paid either. Whoever stays with the number has "“Amount overdue” counts only what is late already. The question asks for all that is not paid." below it |
| `sum(net_amount) … WHERE currency = 'EUR'`, for amounts of which each row names its currency, also when the map does not know that and only a column beside them says so | The model is told once which number of the company has all of them, changed into one currency. Who stays with it gets the number with a sentence beside it: what is in another currency is left out |
| Amounts of several currencies that are added up as they stand, because the map has no currency for them: whole cents, and the lines of an invoice | The source is asked which currencies there are, by whatever door the question came: Ask, Cowork, the API or MCP. With one, nothing is said. With several, the model is told once which these are, and that it can change each amount with its rate. Otherwise the number stands there with a sentence beside it |
| An amount that is taken with the exchange rate of its row the wrong way round, which looks as right as the other one | Where the map says [which way round the rate is](../agents/questions.md#the-rate-of-each-row), the wrong formula is refused before anything is asked, and the model is told the right one. The answer has its currency from the map. Invoices in another currency without a rate are left out, and the answer says how many there are |
| A sum of amounts that the source keeps in cents ("Net in cents", `NETTO_CT`), which reads a hundred times too large | Where the map says [how the source keeps it](../agents/questions.md#cents-and-thousands), every amount comes out in full and nothing of this is needed. Otherwise the model is told once that this is in cents, and divides by 100. An answer that stays with the sum says "cents" beside its number, whatever unit the model gave it or a number of the company names. On the page of such a number stands what is wrong with its unit. A limit of the question ("more than 10,000 euros") that is held against such an amount as it is counts from 100 euros on: the model is told once, and an answer that stays with it says so |
| Kilograms, pieces and litres that are added up as one quantity (`qty` with its `uom`, `menge` with `meins`), also where the unit stands with the article and not with its lines, in a map that does not say [in what a quantity is counted](../agents/questions.md#several-units). Where the map says it, such a sum is refused | The source is asked in which units the rows are that count here, by the same doors. With one, nothing is said, and neither where each line of the answer has one alone. With several, the model is told once which these are, and gives one unit or a line for each. Otherwise the number stands there with a sentence and the units beside it. An article of another system is only looked at when the question reads it |
| A price for a hundred that is taken times each piece (`menge * netpr` without `peinh`, `qty * price` without `price_unit`) | The source is asked for how many pieces the prices are that count here. When each is for one, nothing is said. Otherwise the model is told once and divides. When it does not, the number stands there with a sentence, and with how many rows have a price for how many pieces |
| Credit notes, refunds, both sides of an account, or what went in and out of a warehouse, added up as one amount: `sum(amount)` while `kind` says "credit_note" for some rows, `SHKZG` says "S" and "H", or `direction` says "in" and "out". The same for the lines of an invoice, where the invoice says what it is | The source is asked which values the rows have that count here, and what each adds up to. When credit notes have a minus of their own, nothing is said. Otherwise the model is told once and takes them off. When it does not, the number stands there with a sentence, and with how many rows are of which kind |
| The other way round: credit notes or costs are taken off, and they have their minus already, so they are added | The source is asked what is taken off in all. When that is below zero, the model is told once, and otherwise a sentence below the number says it |

#### Shares, averages and changes

| What the model writes | What happens |
| --- | --- |
| `100 * turnover FILTER (WHERE channel = '10') / turnover … GROUP BY channel`: 100 % in one line and nothing in the others, and `FILTER (WHERE TRUE)`, which is 100 % in every line | It is refused, and the sentence says how each one out of the whole is written |
| `100 * orders_on_time / orders`, `1 - orders_on_time` and `orders * orders_on_time`: the number is in percent already, 80 for 80 %, and is taken for a part of one (`packages/agent-spec/src/asked/of-hundred.ts`) | It is refused, and the sentence says what to write: the number as it stands, `100 - orders_on_time`, or `orders * orders_on_time / 100`. So it is over several sources and in what is worked out of the lines. How much one share is more than another stays |
| By how many percent something has changed, as in `100 * (now - before) / before` or `now / before - 1`, when it was 0 or a loss before: from -100 to 50 the formula gives -150, as if it had fallen (`packages/agent-spec/src/asked/change.ts`) | There is no number in this line, in every kind of source and over several of them, no order and no condition takes it for one, and the sentence beside it says why |
| The average of shares or of averages: "What was our average on-time rate in 2026?" as the average of twelve months, in which a month with 10 orders counts as much as one with 10,000 | The model is told once, and how the number of everything together is asked. For "in an average month" it counts again as it was. The answer says that each line counts the same |
| How many customers there are, for "how much is that per customer on average?" | There is no number, and the model is told how an average is worked out of these rows |
| A part of a hundred for "how many of them came over the web?" | The model is told once to count them |

#### Lists, groups and first places

| What the model writes | What happens |
| --- | --- |
| "Which customer has the most claims?" where three of them have four: one of the three stood there as if it were the only one (`packages/agent-spec/src/asked/shared-place.ts`) | The model is told once how to ask for all of them. An answer that stops between two lines with the same number says that others have it too, over several sources as well |
| "How many customers ordered fewer than three times?" and "who has the fewest claims?": who has none at all has no row among the orders or the claims, so they were missing and nobody saw it (`packages/agent-spec/src/asked/fewest.ts`) | The model is told once how those with none are counted as well. An answer without them says so |
| The same question as customers that have an order, with `count(*) < 3` beside them: it counts the one row of each customer and not the orders, so everybody with an order had fewer than three | It is refused, and the sentence says how the orders are counted |
| Two customers with one name: "our ten largest customers" grouped by the name has one line with the sum of both, and `count(DISTINCT name)` counts them once (`packages/agent-spec/src/asked/namesakes.ts`) | The source is asked beside the question how many different ones have each name of the answer. Where some have, the model is told once, and groups by their number or their town as well. An answer that stays with the names says which ones stand for several. Nothing is said of a town, a region or a kind, which many have alike |
| `SELECT branch, stars … GROUP BY branch`, where "stars" is a column of the claims and a number of the company too | The place says which one is meant: beside `GROUP BY` the number, because a column that stands in no group has another value in each row of it, and inside of `avg(stars)` or in the group itself the column. In a question without groups it stays a question back: `stars()` is the number, and `claim.stars` the column |
| `SELECT turnover FROM customer HAVING …`, without groups, for "the customers with …". It is the turnover of everybody, or nothing | It is refused, and the sentence says how rows and groups are chosen |
| "For which regions is the turnover above a million?", and for none of them: no line comes back | The model is told that none is an answer, and how to count the lines. The card says "0 regions". Before, it left the condition out and showed all of them, or said that it is no question about the sources |
| A name beside the number, or a number for each region, though one number was asked for: `SELECT region, turnover …` | The model is told once that there is a row for each name and no total. A list stays where the question asks for one: "by", "each", "which" |
| "In each city", "per region", "in jeder Filiale", and the answer is one number of everything | The card says that the question asks for more than this one number, and the program lets the model count once more, as for "and for every customer" |
| "Which technician finished the most jobs?", "Wer hat am wenigsten gekauft?", and the answer is only the number | The model is told once to name who it is, or to give their number where the name may not be shown. Whoever stays with the number alone has "The question asks for more than this one number, and the rest is not here." below it |
| "Which technician finished the most jobs?", answered with a team, because the names of the technicians are closed for every question. "In which city were the most jobs?", answered with the kind of the customers, because nobody may see where they live | The model is told once that the names are closed and that several technicians have a team in common, and it says that the answer is hidden. When it stays with its list, the answer says below it what nobody may see and by what it is grouped instead. Nothing is said when the question asks for the team itself, or when some name may be shown |
| A number for each sales office, though the question wants one by the person in charge | The model is told once that nothing in its question to the sources is called so, and that it can say that nobody has decided it |

#### More than one number, and another one than the question names

| What the model writes | What happens |
| --- | --- |
| "How many credit notes did we write in December, and over what amount?", where one number was counted (`second-asked.ts` in `packages/shared/src/databases`) | The model is told once. Both then stand on one card, each with its name and its unit: "credit notes" and "total (EUR)". An answer that stays with one of them says that the question asks for more. A list, and a number with a name beside it, have said both already |
| "How many credit notes, and over what amount?", with a number of all invoices beside the amount of the credit notes | The model is told once that the two are not of the same rows. Who stays with it gets both, with a sentence beside them: the one also counts rows that the other leaves out |
| One of two numbers for "is that more than the target?", or "web" alone where web, shop and phone were counted in a column each | The model is told once that the card would leave the others out |
| Another number than the one that the question calls by its name: the turnover by product group for "the margin, by product group" | The model is told once which number it is, and that it can say that nobody can count it so |

#### Several systems

| What the model writes | What happens |
| --- | --- |
| `EXISTS` for the one customer of an order, where most of the customers that fit are not known to the source of the orders | There is no number, and the model is told once that `JOIN` counts the same: then only orders without their customer are missing. When these are too many as well, the person reads why there is no number |
| A column of one system, such as the country that the support desk has typed in, where the company has decided that the one of another system counts | The model is told once where the right one stands. When it stays with the other one, the card says from which table it is taken, and from which one the company takes it. Nothing is said as long as nobody has decided it |
| A list by a name of one system ("Nord", "Süd"), where a link of the map leads to it from a column of another system that has names of its own for the same ones ("North", "South") | The model is told once which column has the other names, and takes the ones of the question. Who stays with the first ones gets the list with a sentence beside it: whose names these are, and where the others are. Only when the map lists the values of that column (`enum`), and never about a system that is not for the person |
| "How many partners are in the billing?", counted over the customers, of whom the CRM says which ones there are | The number leaves out the partners whom the CRM does not know, and says so beside it: 25 of 1,225 rows of "Partner" in "Billing" have no "Customer" in "CRM", so they are not in this answer. Who wants all of them asks for the partners of the billing, or makes them a number of their own |
| A statement of one source, past the map that has this source | The model is told once, before anything is counted: what people approved does not hold there, and a table that the map does not name can be an old copy. When the map has nothing for it, it counts all the same, and the card says that it is not out of the map |

#### A question that goes on, and a model that gives up early

| What the model writes | What happens |
| --- | --- |
| Another time than the one before, for "and what were those worth?" after a question about December 2026 | The model is told once which time the last answer was about. It is not told when the question has any word for a time, such as "before" or "by month" |
| "The same for November" on 31 December 2026, counted as November 2025 (`yearOfNobody` in `ask/time-before.ts`) | The model is told once that a month without a year is the last one that there was. Nothing is said where the last answer was about the year that was counted, and where the question has a word such as "last" or "before" |
| "Only repairs" after a number, and the model asks back what it should count | The model is told once that this is the same number, at the same time, of these rows alone. It may still ask what "repairs" are when nobody has explained it |
| "How many customers is that?" after what is overdue, counted by hand without what the number before it leaves out, such as the cancelled bills | The model is told once which number the last answer was, with its conditions |
| A question back about which value of a code is meant ("Only kind P or only kind B?"), where no word of the question can mean one of them | The model is told once that all of them count, and that the answer says by itself that nobody has explained the code |
| "There is no number for this", before it tried to count | The model is told once that a column or a condition is often enough. Not when it says that a meaning is missing, or asks back |

**A question that goes on** ("and the year before?", "only Germany", "by region") gets what the last answer was counted with, and the days beside its time from the program (`ask/time-before.ts`): which month is the one
before, and that "a year earlier" is the same month of the other year, and not the whole year. When the model chooses days and does not say which, the program writes them on the card, in the language of the question.

Two numbers in one row, such as the turnover of this year and of the year before, stand below each other on the card. The same number at two times does so too when the model names only one of them.

**How many there are.** The number can be how many rows come back: one for each customer whose invoices are more than the limit. They are counted here, up to 10,000, also when a source gives fewer at
once, and nobody gets to see them. `SELECT count(*) FROM (…)` means the same.

**What stands beside a name.** "Which ten customers bring the most, and in which city are they?" has one row for each customer. The city stands behind the name, as in "North Bakery · Berlin", and is no
colour of the chart, because each row has it once. Of two different numbers a card shows the one that was named first, and says which one it left out.

A count of 0 is looked at once more. When a condition has a word that nobody saw in the source ("USA", where it writes "US"), the model is told to look at the different values of that
column first. With the map the source itself is asked whether any row has the word (`ask/never-there.ts`), for three words at most. When none has it, such as "L-20" where the name is "Lamp L-20", the
model hears it, and who stays with 0 gets the reason beside it. After that 0 is an answer like any other.

A database can keep rows from the connection by [a rule of its own](data-rows.md#what-the-database-itself-hides-from-the-connection), and then the card says it beside the number, because others can be there that nobody counted.

A 0 for today can also mean that last night nobody filled the table. Then the card says beside it [up to when the table goes](questions-over-several-sources.md#what-stands-with-each-answer). Without a
map this is asked of the source only after a 0, and only when the statement is one SELECT that names its days, such as `sold_on >= '2027-01-02'`.

When five customers are listed and four lines come, because the fifth has sent no claim, the card says for whom nothing was found. It says so where a column shows others of the same list and no line was
cut off.

What can be wrong with one question is said to the model all at once, so that its nine questions are left for the answer.

### How something stood on a day that is over

Most tables keep one row for each thing and change it: a claim gets the day on which it was closed, an opportunity gets another stage. So "Open claims" and "Overdue" say how things are today, and the same number with a day
of June beside it is not how things were in June. `packages/agent-spec/src/asked/on-another-day.ts` knows which numbers these are. It reads no name and no language: a number has no day of its own, and one of its conditions is
about today.

| Condition of the number | How it was on another day |
| --- | --- |
| No last day yet: `is_missing(closed_at)` | The last day is missing, or it lies behind that day. The first day, by which the other numbers of the table count, lies before it ends |
| `today()`: `begins_on <= today() and (is_missing(ends_on) or ends_on >= today())` | The same with that day in the place of today |
| A state or a mark: `stage != "Won" and stage != "Lost"`, `key_account` | Nobody knows it: no day says since when. The model is told to say so |

What the numbers of each month leave out too, such as orders that were cancelled, says nothing about today. Neither does one kind of rows that a number leaves out.

**Month by month** ("how have the open claims developed since January?") is one such day for the end of each month, with a column of its own: `count(*) FILTER (WHERE written_at < '2026-02-01' AND (closed_at IS NULL OR
closed_at >= '2026-02-01')) AS january`. A split by the month in which a claim was written is another question: what of each month is still open today. The model hears this once, and the card says it. "Open claims" itself with
these conditions beside it stays what is open today, so the model is told to count the rows in its place.

**What a small model writes in place of it**, and what happens then:

| What it writes | What came | Now |
| --- | --- | --- |
| `paid_on IS NULL OR paid_on >= '2026-12-02' AND due_on < '2026-12-01'`, without brackets. AND binds before OR, so each invoice without a payment counts, due or not | 3.5 million EUR overdue in place of 1.4 | Refused, here and in every other question: a column that stands on both sides of OR needs brackets when something else is joined with AND (`packages/agent-spec/src/asked/brackets.ts`). Nobody guesses which of the two readings is meant |
| Only what came on that one day: `during(written_at, '2026-11-30') AND (closed_at IS NULL OR …)` | 4 open claims in place of 70 | The model hears once that what was there before is missing. The card says it when the model stays with it |
| One `CASE` with a `WHEN` for the end of each month. A row counts in the first one that fits, and a claim that was open through three months belongs to all of them | 47, 45, 41 in place of 47, 50, 46 | Refused, with the columns that count it |
| The same with "now" and "three months ago" as the two groups of one list: what was open then and still is stands under "now" alone | 82 and 38 in place of 82 and 47 | Refused in the same way. Which of those that were open then still are is another question, and right |
| One number for "more than three months ago?" | 47 | The model hears once that this day is held against now, and gives both |
| Both numbers, and "now" without a condition: every claim that there ever was | 1,884 beside 47 | The model hears once that "now" is only what has not ended |
| Each month with the claims that were written in it and closed in a later one, or the claims of that one day for "open on 1 October" | 80 in place of 47 | The question calls a number of today for another time, and no day on which something ended is looked at. The model hears once how it is counted |
| The last day of a month in both conditions: `written_at < '2026-01-31' AND (closed_at IS NULL OR closed_at >= '2026-01-31')` | 46, the evening before | The model hears once that the first day of the next month belongs in both |
| Two days beside each other: `created_on < '2026-01-01' AND (… OR last_day_of_sale >= '2025-12-31')` | 9,236 in place of 9,234 | The model hears once that this is what was there at any time of that day, and not when it was over |
| One column as the first day and as the last one: `closes_on < '2026-10-02' AND (closes_on IS NULL OR closes_on >= '2026-10-02')` | 0 | Refused: no row can be both |
| "It exists only for today. What shall I compare instead?" | No number | The model hears once that both days stand in the map |
| A state with everything after that day: `closes_on > '2026-09-30'` for "at the end of September" | What is open today | Nobody knows it, as with any state. For "that close after September" it is right, and nothing is said |

"How much is overdue for more than 30 days?" moves the first of the two days, and is about today all the same. Nothing is said about it, because the question names no time.

The card says what in a number is as of today, when somebody wants it with a time that is over:

- "“Open claims” goes by what “Closed at” says today. Only the time in this question goes by “Written at”, so what has changed since then is missing." For "How many claims of November are still open?" this is the right number.
- "“Key account” is taken as it is today", beside both days of something: how many of the customers of a year ago are key accounts today.
- "“Claim” goes by what “Closed at” said on January 1, 2026, in every line", when the lines are months and one day stands for all of them.
- "Only what has a “Written at” in this time counts here: Nov 30, 2026. What was there before and had not ended by then is left out." For "How many claims of November were still open at its end?" this is the right number.
- "The question names “a year ago”, and this number is not of that time. It counts what is there now", also for "last month" and for a month by its name.

## How right it is

With a map, over several sources, 120 questions of a made-up company are asked with every change: [all runs, and what is left](../agents/company-map-measured.md). Without one:

`apps/platform-api/test/company-map-ask-deepseek.integration.ts` asks the 40 questions of the made-up company that the mode Data is [measured with](data-questions.md#how-right-it-is), with a real model
and a key from the environment (`DEEPSEEK_API_KEY`; it is skipped without one). Two of the 40 have no answer in the data. It also asks three of them ten times each, other languages, questions that go on from an
answer, what is no question for a source, and rows that give orders.

| Day | Model | Right | Invented numbers | 19 of 20 answers within | Cost of all 40 |
| --- | --- | --- | --- | --- | --- |
| 1 January 2027 | `deepseek-flash` | 40 of 40 in three runs, and 39 of 40 in a fourth one | none | 5.5 to 7.5 seconds | US$0.07 |

Ten times the same question, each time as if it were new, gave ten times the same number. A number that two ways agree on can still be wrong, when both of them read a word in the wrong
way: the one that was not right took "the week of 2 December" from that day on. That is why the statement and the notes stand on the card, and why **This is wrong** is beside them.

"This year" and "this month" are the ones of today, also on their first day, when the number is 0 or there is none yet. The test asks for them as if it were 1 January.

An organisation measures its own questions on the page [Quality](company-map-quality.md). Whoever sees that an answer is not right says [This is wrong](company-map-wrong-answers.md), and
the agent looks why.

## Twice, and when something goes away

Whoever asks makes the id of the question. The same request sent twice, also to two copies of the service, is answered once: the second one waits and then counts with the
statements of the first. When a copy is stopped in the middle, the page asks the next one with the same id. After 20 seconds without a sign of life that one takes over, and goes on
with the statements if they were there already. Nothing stands in the list twice. When the database of the platform is away for up to a minute, the answer waits for it and goes on.

Another part of the app, and back: the answer came meanwhile. When the tab is closed, the answer stops. The question stays in the list and is answered when it is opened again.

**When something fails** the question stays on the page with what happened and **Try again**. A line that breaks is tried again by itself for half a minute, with the same id. When the sign-in
ends, what was typed and what was on its way is there again after signing in.

## What is kept

`company_map_asked` holds the words of a question, which question it went on from, how it ended, and how it was counted (two statements, and which column says what; with the map, the
question with its names in place of a source). It holds no
number, no row and nothing that the model said about them: an answer that is opened again is counted again, with the rights of that moment. Rows go after 90 days
(`data.due`), with the person, with the source, and when the person wants it. A person's own export has them in `map-questions.json`. The organisation's export says who asked when
and how it ended, without the words.

## For a program of the platform

`askTheMap(deps, env, asking)` is the whole service: it takes a person, a question and an id, and gives the same lines as the route. The bot of a [chat program](chat-programs.md#ask-for-a-number) uses it in the name of the person
who wrote. `readers` are all the people who will read the answer, such as those in a channel: a source, a note, an entry and a row count only when each of them may see it. The routes are in `packages/platform-client/src/schemas/company-map-ask.ts`:

| | |
| --- | --- |
| `GET /api/v1/orgs/:orgId/company-map/ask` | whether this person can ask here, why not, their sources and examples that fit them |
| `POST /api/v1/orgs/:orgId/company-map/ask` | asks. The answer comes as lines of JSON: steps, then one `answer` or one `error` |
| `GET …/ask/questions` | their own questions, the newest first, with a search |
| `DELETE …/ask/questions`, `DELETE …/ask/questions/:questionId` | deletes what the person asked: all of it, or one |
| `GET /api/v1/company-map/places` | in which organisations a program can ask for whoever it works for, and where not, why |

They take a browser session. Two take a program too ([the terminal](../terminal/data.md); USE-2): `POST …/company-map/ask` and the list of places, with the sign-in of a computer or a personal token that has `data:read`. A token
is refused while **Other AI tools may use the company map** is off (403, `closed`), and the token of a service always (403, `no_person`), because nobody's sources would be open for it.

## When something is wrong

| What people see | What it is |
| --- | --- |
| "Two ways of counting did not agree" again and again for one question | Write a note at the table that says how it is counted ([notes](data-questions.md#notes-on-tables-and-words)), or keep the right answer as a page under these words: then it is counted that way. |
| A wrong number | **This is wrong** on the card. The agent [looks why](company-map-wrong-answers.md), and when the map is the reason it proposes a better one, which a person approves. What the database means by a word can be written down from the same window, as a note. |
| "There is no source to ask yet" | No database is open for this person, or none is connected. Owners and Admins get a link to Settings, Databases; the others read who can do it. |
| "No source can be asked now" | It is paused, it could not be reached, or nobody has chosen which tables may be seen. Its page under Settings, Databases says which. |
| "No AI model answers here yet" | The quick chat of Cowork needs the same: a connection for all workspaces with a model that is allowed ([Home](home.md#cowork-begins-with-a-chat)). |
| No answer, with the words of a limit | The day or the size of that database is used up: Settings, Databases. |
| The budget is used up | Settings, Usage and plan. |
| `company_map.ask_failed` in the log | `code` says what: `credentials`, `limited`, `provider`, `timeout` are the model; `failed` comes with the error. |
