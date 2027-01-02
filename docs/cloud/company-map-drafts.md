# Let the agent draft the company map

Nobody has to begin with an empty [company map](company-map.md). The agent reads the tables of the sources that you choose, finds what belongs together, tries each link against the data, and writes drafts. It can read your [handbooks and glossaries](#documents) too, or only them. What it cannot find out it asks you, or lists. A draft counts for nothing until a person [approves it](company-map.md#the-life-of-an-entry).

It belongs to the company map and is there when its switch, `cloud.company_map`, is on ([the switches](company-map-run.md#the-switches)). The words of this page are those of [the word list](company-map-words.md).

![What the agent drafted, in groups, with its steps and its questions](assets/company-map-drafted.webp)

## For who looks after the map

**What you need.** The right to write in the map (`company_map.write`) and the right to ask databases, with at least one [source](company-map-sources.md) that you may ask. For documents alone no source is needed, but a model is. Without documents a model is not needed: without one the programs alone make a smaller draft. What the model adds is words for tables and columns that nobody described, links that no name suggests, and the decision what belongs in the map at all.

**How to start.** Open **Map**, **Drafts**, and press **Let the agent draft**. You choose the sources, the areas that you care about (or none, for everything), the model, and the most that it may cost. You also say who is responsible for what it finds and from which day on that holds, because no program can know it, and nobody can approve an entry without. Leave it, and it is you, from today on. It works on the platform and not in your browser: close the page, and it goes on. It also goes on after a restart of the platform, where it stopped, without doing something twice. One draft at a time works with a source.

**In whose name it asks.** In yours, and the page says so. It sees the tables and the columns that you may see, and each of its questions stands in the record of the [database](data-connections.md) with your name. When somebody takes a right of yours away in the middle, it stops before the next step, and what it wrote until then stays.

**Where each person sees [only their own rows](data-rows.md),** it has yours. What it tries then holds for these rows, and the page says for how many tables that is so. Nobody else reads a number of them: an entry says "98 of 100 values have a partner", and never how many there are. So let somebody start it who may see much. A link that the rows of one region cannot show is not proposed.

**What it does, in this order:**

1. It reads what the catalogue of each source says: tables, columns, types, comments and keys.
   Where a column can hold only a few fixed words, such as the states of an order, the draft names them all. An amount in a type that your company made itself is an amount.
   Older systems keep a day as `20261104`, and no catalogue says so. So the source counts for whole numbers and short texts how many of their values are days, and gives back only the counts. Such a column becomes [a day](../agents/questions.md#days-that-are-kept-as-digits), and a note in the entry names it. This is not done for documents of MongoDB: there, say it in the form of the field.
   An amount that is not there in full says [in what it is kept](../agents/questions.md#cents-and-thousands): in cents (`net_ct`, "in whole cents"), in the smallest coin of its currency when the column beside it has the currency of each row, in thousands or millions (`PLAN_TEUR`, "in Tsd. EUR", 「百万円」), lakhs, crores and micros. The draft asks with an example: "Does 4,711 in net_ct mean 47.11?" What your own reports and questions work out from such a column is taken over without their division by 100. A table that is in the map already keeps what it says, so none of your numbers changes by itself.
   The exchange rate that stands in the row of each invoice says [which way round it is](../agents/questions.md#the-rate-of-each-row). No name says that, so the draft looks in the rows: whether the amount times the rate is the other amount of the row, or the amount divided by it, and what a dollar or a yen is worth by it. Only counts and averages of each currency leave the database for that. The draft asks with an example: "Are 1,000 USD with the rate 0.855 in KURSF worth 855 EUR?" What your own reports work out with such a rate becomes a number in that currency. Where the rows do not say it, you are asked which way round the rate is.
   An amount gets [the tax that is in it, or not](../agents/questions.md#with-the-tax-or-without-it), when the comment or the name of its column says it: "including VAT", `montant_ht`, `税抜金額`. A net amount with the tax in a column beside it is only a guess, so the draft asks about it. The same is done for the things of an API description and of a paper.
   A quantity gets [its unit](../agents/questions.md#several-units): the column beside it that names the one of each row (`uom`, `MEINS`), or the one that its comment or its name says ("weight in kg", `weight_kg`). When all rows have the same one, it is only a guess that this stays so, and the draft asks. A column that the map has already and that may be added up keeps what people have said of it, or have not: your numbers can be made of it.
2. It leaves out what is no business of the map: copies, logs, tables of rights. You see each one with the reason, and can bring it in.
   Some names belong to people and to programs, such as `jobs`, `sessions`, `parameters` and `audits`. Such a table stays out only when its columns are those of a program (`payload`, `attempts`, `user_agent`), when it is a list of names with a value each, or when it has fewer than 10 rows. A table without a row stays, unless the model sees nothing in it that the company could mean.
3. It tries links against the data: how many of the different values have a partner in the other table. The less a name says, the more of them have to. A table without a row cannot show it, so there only a clear name counts. The source compares the values itself and gives back two numbers. A table that holds the names of product groups in several languages gets its link too, and the link says that one language has to be chosen. A table often has a key that nobody writes down, and beside it the number that everybody knows: `customer_id` and `customer_no`. Where another table holds the second one, the source counts whether it is different in each row, because the list of tables does not say so. The columns of a link that it writes may be used to bring the tables together (`agents_may: [show, join]`). Where somebody approved such a table before, this waits beside it as a change, and a column that somebody closed stays closed.
4. It compares the sources with each other, and proposes [what several of them know as one thing](company-map-same-things.md), with what speaks for it and against it. Two systems can count different things with the same numbers, such as a parcel that came back and the money that was paid back for it. When names and comments say so, the agent keeps them apart, and you read its reason. A source that is busy can give no answer in time about a table. Then the draft goes on, and this step says about how many tables that was: what the sources have in common there can be missing, and a later draft looks again.
5. Where a model is connected, the agent goes through what was found, gives it words, looks for what is missing, and tries each link that it finds the same way. What it did not get to is written in the words of the programs. It writes in the language in which you use Nexgile, and when its sentences come in another one, they are not written and it is told so once. The comment of a table stays its sentence, unless it is a word or two, such as "Kundenstamm", or in another language. The comment of a column in another language, such as "A offen, X storniert" in a map in English, gives way to the words of the agent when these still have each of its codes, numbers and units. Otherwise it stays as it is. When it is a list of codes, the map also gets [a word for each code](../agents/questions.md#draft-from-the-database), as the agent says it in the language of the map, or as the comment does. So an answer says "cancelled" and not "X".
6. It looks for [the numbers that the company counts today](#numbers), and proposes them with the place where it found them.
7. It lists what it could not find out.

**What agents may do with a column** stands in each draft, and you decide it with the entry. A column that looks personal is closed. An amount may be added up. A text that may be shown may also be counted by, so that "our five largest customers" and "turnover by branch" have an answer: whoever may see each value sees nothing more in a line for each of them. A text in which people may write anything stays open until you say what may be done with it.

**What it asks you.** A question has two to four answers to press, and "I do not know". The most common one: a source has two tables of the same things, such as `KNA1` and `CUST_ALL`. Which one counts? It goes on with everything that does not hang on your answer, and with the rest when you have answered: the table that counts gets its words then, like every other one. Nobody has to hurry: after 14 days without an answer it is "I do not know", and the table that looks better is taken.

**When you come back** you see what it did, step by step in numbers, what it cost, and what it wrote, in groups that belong together: a thing with its objects and links, then each area, then the rest of each source. **Decide on 5 entries** opens the entries of one group, one after the other, in the order in which none has to wait for a later one. The line above that list leads back to the draft. Below the groups stand what it could not find out, and each table that it left out, with the reason.

**Once more, later.** A second draft over the same sources brings only what is new. What somebody wrote or approved stays as it is, and what was rejected or taken out does not come back.

## Numbers

How turnover is counted is nearly always written down already: in a view behind a report, in an answer that somebody kept, in a question that people ask each week. The agent reads these places, writes each number as the map says it (`sum(net)`, where the order is not cancelled, by the day of the order), and proposes it. It reads the text of a view and never changes one.

**Where it looks.** In the views of the sources that you chose, in the [kept answers](data-questions.md#kept-pages) that you may open, and in what people asked in chats at least three times. Somebody who does not look after the databases gets only their own questions. The draft says how often something was asked, and never by whom.

**Procedures** of PostgreSQL and SQL Server are read too, as far as your account of the database may read their text. They are only read and never run, because nobody can know what a procedure changes. This is one question in your name, which stands in the record of questions without a word of their text. It looks at no more than 500 of them, in the order of their names. So the page says of such a number that it was tried alone, and not held against its place. A procedure that counts in a way that the map cannot say, such as row by row in a loop, gives nothing. In the other databases, and where the text is kept secret, the agent does not see them: say in a document what they count.

**A number over several tables needs a thing.** The turnover of a view that joins invoices to their customers goes over the invoice. When the map does not have the invoice as a thing yet, the agent proposes it together with the number, with the one table in which it stands. Its card asks whether each row of this table is one of them, and names the numbers that need it. It stands above them: approve the thing first, and then the number. Where the amounts stand in the lines of an invoice, the number goes over the invoice all the same, also when a year and a number together tell its rows apart. What you took out does not come back, and no thing comes for a number that you took out.

**What it is called.** A view often has short names, or names in another language: `BELEGE`, `SUM_NET`. With a model the number gets the word that your people use, such as "Invoices", and the name of the view stays beside it, so a question with either of them finds it. When a document counts the same thing in another way, both have this name, and you are asked which way counts. The question shows what each of them gives.

**Each number was tried.** It is worked out for a closed month and held against its place, and the page shows both: "683,736.19, as the view". Where that was not possible, the page says why, such as "that place only says it for each of several groups".

A view that rounds the turnover of each month and branch to cents is a few cents off when you add its lines up. The page calls this the same number and says both values: "499,824.52, and there 499,824.51, because it is rounded". It allows no more than the rounding of so many lines can do. What is counted in whole numbers has to be the same to the last one.

**Views over a system that keeps days as digits** are read as they are meant. `REDAT / 100`, `left(BUDAT, 6)` and `REDAT % 10000 / 100` are the month of a day such as `20261104`, `REDAT >= 20260101` is "since January 1, 2026", and `ABGDAT = 0` says that there is no day yet. Which columns hold such days is found when the draft begins, or said by you in the map.

**When two places do not agree,** both stand there with the difference, and the agent asks you which one counts. It does not choose. You can also say that each of them counts, because they are different numbers. Until you answer, neither is in the map, and the next draft does not ask again.

**What nobody counts today.** With a model, the agent reads the documents that you chose and the tables too, and writes down the numbers that stand there and in no view: how many parcels are lost, how long a customer takes to pay, how many claims come for 1,000 orders. Such a number names the document that says it, or its table. A program decides what of it is taken: each name has to be in the map, and a limit such as "more than 30 days" or a state such as `X` has to stand in a sentence or in the words of a column. A model that finds nothing to count is asked once more, because it says that by mistake now and then. The model reads each of its numbers a second time by what the formula does, and what does not fit its title is left out. So have a look at its numbers with more care than at those of a view: nobody has counted them yet, so there is nothing to compare them with. A second draft over the same sources asks the model for numbers again only when it met a new table there, when it reads documents, or when you choose another model.

**A state is written as the source writes it.** "Turnover is the sum of all orders without the cancelled ones" stands in your handbook, and the table has "canceled", "storniert" or "취소". A condition with another word leaves nothing out, and the answer looks right all the same. So for each state in a condition the agent looks at the different values of that column, when there are no more than 60, and takes the one of which your sentence speaks, in every way in which it stands there, such as "cancelled" and "Cancelled". The model is told none of these values, and only the one that is taken is kept, in the number. A handbook in German may go with a program in English. Then the agent asks the model which words programs write for "storniert", and takes the one that stands in the column, when it is exactly one. The model does not learn which. When no row has the state today, the number stays as the handbook says it and its card says so: "No row has "cancelled" as "Status" today, so this number leaves nothing out for it." Columns that are closed to agents are not looked at, and neither are tables of which you see only your own rows.

**"On time" goes by the day on which it happened.** A share of what was on time or late compares two days, such as the day of sending and the promised day. The agent counts it by the day of sending, also where the model took the day on which the order came: by that one everything that still lies with you would be late, or missing. When a sentence of your documents says by which day this number goes, that day stands.

**What is still open is overdue only after its days.** "A bill is overdue when it is not paid 14 days after it was due." A bill that was due yesterday is not paid either, and it is not overdue. So the agent counts what is still open once these days have passed until today, also where the model forgot it. A number that is called "Overdue bills" counts what is overdue now, also when it goes by the day on which a bill was due: "overdue in December" is what was due in December and is not paid yet. Only a share, such as "Share of overdue bills", counts for each month everything that came late, also what was paid in the end.

**Customers are those who did something.** When your handbook says that only who has bought something is a customer, the agent counts the customers over their orders, each of them once. Where the model wrote nothing about the order itself, the number says "with an order number", so nobody counts who never ordered anything.

**"In the last 90 days" goes with the day that you ask for.** A handbook says that a customer is active with an order in the last 90 days. The agent writes such a number with the 90 days as a field of its own ([looks back](../agents/questions.md)), so "active customers at the end of last year" counts the 90 days up to that December 31, and not those up to today. When the handbook adds that the day on which you count is the first of these days, it is one of the 90, also where the model wrote "at most 90 days ago". This needs a thing to which the rows lead, such as the customer of an order, and where the map has none, the agent proposes one with the number. Where it cannot, the number counts from today only, and so does one with a second condition that depends on today, such as what is overdue.

**What nobody has written down, you are asked.** "A customer is lost after a long time without an order": after 30, 60 or 90 days? "Turnover leaves out cancelled orders. Do they count in the number of orders?" One answer holds for all numbers over the same table, and the next draft knows it. A mark such as "test account" is asked about once for each system: the lead of the warehouse may count the parcels of a test account, and the lead of finance not its invoices. So you are asked also when a document says "test accounts count nowhere", unless a sentence names the mark together with these rows, as in "without the orders of our test accounts". A number that waits for you says "not clear: 30, 60, or 90?" and is not in the map until then. With "I do not know" a limit stays open and its number is left out. A number of which only some rows are open is proposed, and the question stays with it for whoever approves it. So does one that a view of yours counts in another way than your document says: the view adds up the bills of test customers, and "How we count" says that a test customer counts nowhere. The number stays as the view has it, because that is what people read today, and the question beside it is which of the two is right. An answer can make two numbers one. Then the draft that was written before your answer goes out of the map by itself, unless somebody has changed it or decided on it, or another entry uses it.

**Several rows that are one thing.** A claim can have three letters, and a customer an old and a new number. When a document or the words of a column say so, the agent writes it at the [thing](company-map-same-things.md): its first letter counts, and the old number is the same customer. Then each number counts it once. Look at it first, because every number of that thing rests on it.

**When a day begins.** You choose the clock when you start the draft, and it is the one of your computer until you change it. An order of 23:30 in Berlin belongs to the next day in Mumbai, so the numbers of two clocks are not the same.

**By which clock a source writes** is another question, and only somebody who knows the source can answer it. When a database writes times without a time zone, and nobody has said whose clock it is, **What it could not find out** begins with it, once for the whole source. [Say it at the database](data-connections.md#times-without-a-zone) before you decide about numbers by month: until then such times count as UTC.

**A database that shows only a part.** Some databases keep rows or values from the account of a connection, by a rule of their own, and say nothing of it. What the draft finds there is about the rows that it got. So **What it could not find out** names these tables and columns. [Whoever looks after the database](data-rows.md#what-the-database-itself-hides-from-the-connection) can let the account see all of them. Then draft again.

**Amounts in several currencies, and credit notes.** Many systems keep whole cents, with the currency and its rate in two columns beside them, and a credit note as an invoice with another code. A view of your company says how both are meant: it takes each amount times its rate, and credit notes with a minus. The agent reads that there, and holds every number over the same amounts against it, also those over the lines of an invoice. One that adds up francs and euros as they stand, or credit notes as if they were invoices, is not proposed. Where no view says how whole cents of several currencies become one, a number over all of them is not proposed either. Nobody can see in the table alone that a code means a credit note: where no view says so, look at the value that is shown beside the number before you approve it. An answer with such a number asks the source whether credit notes have a minus, and says it when they were added up ([company-map-ask.md](company-map-ask.md)).

**The stock of each day, and customers with several versions.** A table with a row for each product on each day is not added up over the days: [the last day counts](../agents/questions.md#the-stock-of-each-day-and-the-versions-of-a-customer), and the answer says which one it was. A data warehouse has a new row each time that a customer moves, with a key that only this table uses. The agent links bills to such a table over the number of the customer, and not over that key, although both can be whole numbers from 1 on. The link says that there are several versions.

**A length without an end.** Many systems write 31 December 9999 for "no end yet", and an average with three such contracts in a hundred is two hundred years. The agent asks the source how long the longest one is. When it is more than a hundred years, the rows that have no end are left out of the number, and its condition says so: `ends_on < 9999-12-31`. So the length of a contract is that of contracts that have an end.

**A price for a hundred pieces.** Where a column beside a price says for how many pieces it is (`PEINH`, `price_unit`), the agent divides by that column.

**What it does not propose** is folded below, each with its reason: amounts in several currencies in one sum, a percentage or a ratio of each row added up, one that counts nothing at all, one whose limit nobody knows, a number whose last line is more than a year old, one that the map has already, one that you took out, and what cannot be said in the map, such as a place in a ranking. Two views that count the same in two ways of writing are one number with two places.

**Who sees the values.** The entry in the map has none. They stand on the page of the draft alone, for people who may see every row of its tables, and go with the draft after 90 days. Where you see [only your own rows](data-rows.md), no value is shown or kept, also not for you.

## Documents

A database says what is in a column. Why an order is on time, or since when a customer is active, stands in a handbook. Under **Documents that it reads too** you choose files, folders and connected sources of [Knowledge](../specs/knowledge.md), 50 at most. A folder counts as one, and a draft reads up to 200 documents.

**What it takes out of them** is sentences: each one that says what a word, a number or a table means. A sentence goes to the entry that it is about, or becomes a word of its own in the map. The entry names the document, the sentence and the page, and a press on the page opens the document there.

**What stands there word by word, and nothing else.** A model reads and proposes. A program looks up each sentence in the document, in one paragraph or in one cell of a table. What does not stand there is thrown away, and the page says how many that were. So it is with names: one that is not made of words of the document does not come into the map.

**In the language of the company.** The documents may be in any language. A word of the map is found in its plural (also "العملاء" for "عميل"), behind a small word that is written onto it ("매출은", "المبيعات") and in a text without spaces ("休眠顧客とは"), and a sentence becomes a meaning in Chinese, English, French, German, Italian, Japanese, Korean, Portuguese and Spanish: with its days ("2026年4月1日"), its times ("depuis 90 jours") and its currency. In another language the sentence is found and shown, and you say what it means. An ending that changes the word itself, as in Turkish, Finnish or Russian, is not known: write such a form under the other words of the entry. What is counted is called there as your company calls it ("客户" and not "customers"), and an amount whose currency nobody says gets no unit.

**Which system is right.** "For the country, the ERP is right" says more than what a word means. When a thing stands in several systems, such as the customer, and a sentence names one of them and a field that several have, the thing takes this field from there: a customer whose card in the CRM has no country counts under the one of the ERP. The thing has an open point that says which system counts for which field, with the sentence beside it, and you look at it before you approve. What you have decided stays, and what you turned down does not come back.

**When documents do not agree,** the newer one comes first, by the day from which it holds or on which it was changed. The entry has an open point that names both, and you look at it before you approve. The description of an entry is the sentence that says what it is, out of the newest document that has one: "What a customer bought before still counts in the turnover" is beside it, and not in its place. The same document in three copies is read once. A document of which [Knowledge](../specs/knowledge.md#draft-valid-or-replaced) says that it does not hold any more is not read.

**Who sees it.** The agent reads as you, and only what you may open. Whoever may not open a document sees that an entry is "from a document that you may not open": no name, no sentence, no page, and no description that is a sentence of it. This is asked anew at each look, so a document that is closed today is closed in the map today.

**What is not read.** A scan without text, until Knowledge has read its pages. A document whose [label](../specs/confidentiality-labels.md) keeps it from this model. And what is left when the money is spent: with databases in the same draft, documents get at most half of it. Each document on the page of the draft says what became of it.

[How much of it the agent finds](../agents/company-map-measured.md#papers-of-the-company) is measured with a handbook and a glossary of a made-up company: each run with the cheapest model found at least 24 of the 30 meanings that stand there, for about one US cent.

## When a document changes

An approved entry rests on a sentence, and the sentence can change. Once a minute the platform looks whether a document on which the map rests has a new version, and looks up each sentence in it.

| What happened in the document | What the map does |
| --- | --- |
| The sentence stands there, on another page or in another chapter. The document was moved or got another name | nothing |
| The sentence says something else, such as 12 months and not 24 | somebody is asked. The entry stays in use for 7 days, and then it is outdated |
| The sentence is the same and the paragraph around it is not: "except in France" | the same |
| The sentence is gone | the same |
| The document is not in Knowledge any more, does not count any more, or another one counts instead of it | the same, for each entry that rests on it |
| The change was taken back | the question is gone. What was outdated in between counts again with one press |

**Where you see it.** On **Map**, **Sources**, below the sources: the document, the sentence before and now, and the entries that rest on it. **It is right as it is** says that the entry holds all the same. It stays said until the sentence changes once more. When the entry has to say something else, open it and change it: a new text that somebody approves is an answer too. Both need the right to approve, and the document has to be one that you may open. The others see that there is a question, and not what the document says.

**Who hears of it** is the same as when [a source changes](company-map-changes.md#what-happens-by-itself): whoever is responsible, once. The message names the document only to somebody who may open it.

**When a file has to go for legal reasons** ([what goes with it](../specs/removed-files.md)), its sentences and its name go out of the map, out of its history and out of the drafts in the same step. The entry stays, and says that its document is gone.

## When it stops

| It says | What it means, and what you can do |
| --- | --- |
| The next question to the model could have cost more than its limit leaves | The agent ended before it, and programs wrote the rest. The page says **ended early**, and not that it is finished. Start again with more, and it goes on with what is left |
| A budget for AI is used up | The organisation or you have no money left for AI. An Admin changes that under **Settings**, **AI**, **Budgets** |
| The agent asked the model as often as it may | Programs wrote the rest. Start again, and it goes on with what is left |
| The model gave no answer that could be read | It was away, or said nothing that could be read, several times in a row. Programs wrote the rest |
| A rule for messages kept something from the model | A [rule](message-rules.md) does not let a text of the map go to a model. Programs wrote the rest |
| The model is not connected any more | It was taken away after the start. Programs wrote the rest, and documents stay unread |
| Somebody may not do this any more, so it ended | A right or a source was taken away from the person in whose name it worked |
| A source gives no answer. The agent tries again by itself | The source is away, or lets nobody in. It tries again after a minute, then less often, for about eight hours. After that it ends and says so: look at the source, and start again |
| A source has answered as much as it may in one day | It goes on when the next day begins, at midnight UTC, or within an hour after somebody has raised the limit under **Settings**, **Databases**. It ends after 30 tries without room |
| The map has no room for more entries | The limit of entries is reached. Take out what nobody needs, and start again |
| The map or the databases were switched off | It ended with the switch. What it wrote stays |
| It ended again and again in the middle, or something went wrong here | This is a mistake of ours. What was written stays. Start again, and tell us |

Everybody who may write in the map and ask all of its sources can stop a draft. It stops within a few seconds, and what was written stays.

## What it can never do

- **Approve.** It has no tool for it, and the way to approve needs a person who is signed in.
- **Change something in a source.** Every question goes the one way of all questions: an account that only reads, and a check of each statement.
- **See a row.** What goes to the model are names, types, comments and counts, and the text of the documents that you chose. No value of a row is in a prompt, in the map, in a log or in what the page shows. A [number that was tried](#numbers) shows one total for a whole month, to people who see every row in it. A rule for messages works here as in a chat.
- **Follow an order in a text.** A comment that tells the agent what to do is not given to it, as far as it is recognised. And where it is not, the agent still has the same ten tools, the sources that you chose and the money that you gave it. What it can ruin is a draft, which you read before it counts. The model that reads a document has no tool at all. A sentence that speaks to a program is left out, and text that nobody sees, such as white letters or a comment, counts like any other text: it has to be a sentence of the document, and a person reads it before it counts.

Whoever may not ask one of its sources does not see the draft at all, because its texts name tables of each source.

## For who builds on it

| What | Where |
| --- | --- |
| The programs: one source (`lookInside`), two tables of the same things, what stays out | `packages/agent-ontology/src/drafting/` |
| What was found, what is decided and what is still free, in one place (`Pool`) | `pool.ts` there |
| The tools of the agent and what each of them checks (`Desk`) | `desk.ts` there |
| The work, step by step, with what is kept after each | `apps/platform-api/src/company-map/drafting/run.ts`, the agent in `agent.ts` |
| Who works on it, and what happens when something fails | `work.ts` there, with the jobs `company_map.draft` and `company_map.draft_due` |
| The routes | `companyMap.draftRuns.*` in `packages/platform-client/src/schemas/company-map-draft-runs.ts`, under `/api/v1/orgs/:orgId/company-map/draft-runs`, for a person who is signed in and for no token |
| What is kept | `company_draft_*` ([database](database.md)), for 90 days after the end. What only the work needs goes when a draft ends |
| The page | `apps/web/src/company-map/drafts/agent/`: the form, one draft, and its words in `run-words.ts` |
| The questions and reasons that a program writes beside a draft, in the language of the app | They are kept in English. `SAYS` in `packages/shared/src/databases/point-words.ts` knows each sentence, and its texts are `studio.map.says.*`. What a person, a document or a model wrote stays as it is. `scripts/__tests__/map-point-words.test.ts` fails when a program writes a sentence that is not in the list |
| What a model is asked about numbers, and what is taken of it | `question.ts` (the question), `said.ts` (what holds), `check.ts` (its second look), `rows.ts` (several rows that are one thing) and `doubts.ts` (what a person is asked) in `packages/agent-ontology/src/drafting/numbers/`. `SaidNumbers` in `numbers/said.ts` of the platform asks, and keeps each answer until the run ends |
| How a number is read out of a statement, and where two are the same | `packages/agent-ontology/src/from-queries/` and `src/drafting/numbers/` there |
| Where numbers are looked for, and how each is tried | `apps/platform-api/src/company-map/drafting/numbers/`, with `DraftNumbers` in `numbers.ts`. What was found stands in `company_draft_runs.numbers`, and who reads a value is decided in `view.ts` at each look |
| What a model is asked about a document, and how each answer is looked up | `packages/agent-ontology/src/papers/`, and the work in `apps/platform-api/src/company-map/drafting/papers.ts` |
| Who may open which document of an entry, and what the others see | `apps/platform-api/src/company-map/papers/` (`hide.ts`). `company_map_papers` has the files on which the map rests |
| When a document changes | `changes/` there, a part of the job `company_map.watch_due`, with what the last look found in `company_map_watched`. The routes are `companyMap.paperChanges` and `companyMap.answerPaperChanges` |
| The list of the entries, only those of one draft or one of its groups | `GET /company-map?draft={id}&group={id of the group}`. For somebody who may not see the draft the list is empty |

**A further tool for the agent** is a `DraftTool` of `@nexgile/agent-ontology/drafting`: a name, a description, its parameters, and `run(desk, args)`, which gives back a `Deed`. It is put into `tools` of `draftEnv` (`env.ts`). What a tool may do is in its type: say something to the agent (`tell`), change a decision that is kept (`decide`), write drafts (`write`), ask the person (`ask`). It writes nothing by itself, and all that it changes is kept together with the answer that the agent gets, so nothing happens twice after a restart. A text of the model goes through `desk.sentence` before it may stand anywhere: it throws away what names a table or a number that is not there.

**How it goes on after a stop.** A worker says every ten seconds that it is there. When it was silent for a minute, another one takes the draft. Everything that was found or said is kept step by step, and each answer of a model before anything of it is done. So at most the one question that was on its way is asked again. The test kills the real program in the middle of 30 drafts, and the map is the same each time.

**Limits.** Eight sources, ten areas, 50 choices of documents and 200 documents for a draft, 80 questions to the model, 50 questions to a person, 100 US dollars, and one draft at a time for each source. Ten starts a minute for a person.
