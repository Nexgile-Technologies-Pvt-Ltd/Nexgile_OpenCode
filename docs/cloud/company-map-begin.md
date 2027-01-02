# From nothing to the first answer with the company map

For who begins. At the end of this page two systems of your company are connected, one area of your [company map](company-map.md) is approved, and somebody got an answer out of both systems with one question. That takes about half an hour, when the accounts of the first step are there.

## Before you begin

| You need | Who has it |
| --- | --- |
| The role **Owner** or **Admin** | An Owner gives it under **Settings**, **Members** |
| **Map** in the top row | It is not there? Whoever runs the installation [turns it on](company-map-run.md#the-switches) |
| For each of two systems an account that can only read, and its address | Whoever looks after the database. Ask for an account that was made for this alone, and for [the rights that help](data-connections.md#rights-that-help) |
| A model under **Settings**, **AI** | An Owner or an Admin connects it with **Add connection**. Without one the agent drafts too, and then the words are yours to write |
| A second person who may approve | Nobody approves what they wrote themselves. What the agent wrote you can approve alone |

Take two systems that know the same things, such as your CRM and your ERP. Begin with one area, such as Sales, and not with everything.

## 1. Look at a finished one (5 minutes)

Open **Map**. An empty map shows four steps, and below them a made-up company, Lumina Lamps.

![The first page of an empty map: four steps with their buttons, and below them the made-up company](assets/company-map-first.webp)

1. Press **Open the made-up company**.
2. Press the number of those that wait, beside the name of the map. Read the first one: what it means, how it is counted, what it rests on. Press **Approve**.
3. Open **Ask** and choose a question. Below the answer stands which entries it rests on.
4. Go to one of these entries and press **Not right any more**, with any reason. Ask the same question again: now there is no answer, and the reason is said. That is the whole idea. What nobody approved gives no number.
5. Press **Back to your map**. Nothing of this was kept.

## 2. Connect two sources (10 minutes)

1. Press **Connect a source**. On the page **Sources** press it once more, and choose **Connect a database** under **In Cowork**. You are now under **Settings**, **Databases**, and the form is open.
2. Choose the kind of system. Enter a name as people call it in a chat, such as `crm`, and one line that says what is in it. Then the address and the account. A database without encryption says so under **More settings**.
3. Press **Connect**. The platform looks whether the account can only read, and says **Only reading, proven**. One that can change something is refused, and the message names the table.
4. Under **What may be seen** tick the schemas and tables that may be asked, and press **Save**. Until then nobody can ask anything. What you leave out is there for nobody. Is there a column that is nobody's business, such as a bank account? Press **Columns** beside its table, and choose **Nothing** for it. There is none? Then go on.
5. Still on this page, under **Who can ask**: everybody may ask who may ask databases in a chat. Press **Change** to begin with yourself and the people of the area.
6. Press **Connect a database** and do the same for the second system.

Each kind of system, a database inside your own network, and what each message means: [databases](data-connections.md).

Open **Map**, **Sources**. Both stand there, each with **Ready**. If one of them does not, its page says why, and what to do.

![Two sources, both ready, with the number of their tables](assets/company-map-two-sources.webp)

## 3. Let the agent draft (5 minutes)

1. Open **Map** and press **Begin the draft**.
2. Both sources are ticked. An area is a name that you give to a part of your company. Under **Only for these areas** write the one that you begin with into **Another area**, such as `Sales`, and press **Add**. Leave it empty, and the agent drafts all of both sources.
3. Leave the model, and say how much it may cost **at most**. It never costs more than that. Two systems with 23 tables took a minute, and cost less than 2 cents with a small model.
4. You are responsible for what it finds, from today on. **Somebody else, or another day** changes that, for example to a role such as `sales-head`.
5. Press **Let the agent draft**. You can close the page. It goes on, and tells you when it is ready or when it has a question.
6. It asks when it finds two tables of the same thing, such as the customers and an old copy of them. It says which one looks better, and why. Press the right one, or **I do not know**.

![What the agent drafted, in groups, with its steps and its questions](assets/company-map-drafted.webp)

There is no model, or you want to write the first ones yourself? Press **New entry** instead: an object for each of the two tables, a link, and one number ([how each of them is written](company-map-entries.md#write-an-entry)). Do you have a model in dbt, Power BI, Snowflake or Databricks already? [Bring it in](company-map-models.md).

## 4. Decide (10 minutes)

1. The draft is still open? Then go on there. Did you leave it, open **Map**, **Drafts**, and press it under **Drafts of the agent**. What it found stands under **What it drafted**, in groups. Begin with the one on top. It has one thing, such as the customer, and where it stands in each system. Press **Decide on …**. The first entry is open, and after each decision the next one opens.
2. Read the sentence and not the formula. Is it what your company means? Then press **Approve**. Is it nearly right? Press **Change**, and let somebody else approve your change. Is it wrong? Press **Reject**, and say why.
3. Does it ask something, such as by which clock a day begins? The question stands below what the entry says, in a box of its own. **Answer it** opens the form at that place. What you do not answer is said as it is: without a clock, a day begins by UTC. Does it say that nobody has said by which clock the source writes its times? Whoever looks after the databases [says it once](data-connections.md#times-without-a-zone), and it is right for all of its tables.
4. Look longest at numbers, and at tables that are a copy or an export of another one. Two questions find most mistakes: which ones do not count (cancelled ones, those of tests), and which day counts (the day of the order, or of the invoice).
5. The sure ones of the rest can be approved together: tick them in the list, or press **Choose … that can be approved together** below it. Entries without a box are read one by one. You see each one once more, and press one button. In the tab **Graph** the same list stands beside the picture, and a press on a proposal shows what it rests on: how many keys agree, and what speaks against it.
6. Leave what you do not know. It waits, and harms nobody.

How everything on this page works: [find, read, decide and write](company-map-entries.md).

## 5. Ask

Open **Ask**, type a question, and press Enter. Begin with one whose answer you know.

Three things can happen, and each of them is fine:

- **An answer.** Below it stands from which sources it is, when they were asked, and on which entries it rests. Hold it against a number that you know. If it is another one, open the entries one by one: one of them says something that is not so.
- **A question back.** Your words can mean two things. Choose one. To have it never asked again, write a word for it into the map.
- **No answer, with the reason.** An entry is missing or nobody has approved it. The link leads there.

More about it: [ask](company-map-ask.md).

## And then

1. Write down ten questions whose answers you know for sure, under **Quality**. From then on a change that makes one of them wrong does not count until somebody looked at it ([quality](company-map-quality.md)).
2. Say for each area who looks after it. They get a message when a source changes and an entry of theirs stops ([when a source changes](company-map-changes.md)).
3. Open the sources for the people of the area, and tell them one thing: type your question into **Ask**, and press **This is wrong** under an answer that is not right.
4. Then take the next area.

The words on this page are those of [the word list](company-map-words.md).
