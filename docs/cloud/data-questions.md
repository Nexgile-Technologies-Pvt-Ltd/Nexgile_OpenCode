# Questions about data

A right number needs more than a right statement: which table is the true one, and what counts as a customer. This page says how a chat answers a question with a
number, how sure that number is, how people keep what words and tables mean, and how an answer is kept and asked again each Monday. How a database is connected, and what may be seen in it, is in
[Databases that a chat can ask](data-connections.md).

Where the organisation has a [company map](company-map.md), its approved entries say what a word and a number mean, for every chat and every source: there is one place for it, and [Ask](company-map-ask.md) is the line for who has no workspace. The notes that this page describes can [become entries of the map](company-map-notes.md).

The switch is `cloud.data_agent`, the same as for the databases. It is off until the owner of the installation turns it on
([kill switches](../runbooks/kill-switches.md)).

## The mode Data

In the mode **Data** a chat only reads. The agent looks into the notes and the tables, writes a statement, asks the database, and counts once more in a second way
before it answers. It does not change files, and it asks back when a word can mean two things. An answer has a card:

- **the number** with its unit, the time that it is about, up to when the data goes, and how it changed since the time before,
- **whether two ways agree**: the same number twice, two numbers that differ (then both stand there with what the difference is), or "counted in one way" with the
  reason why there is no second one,
- a chart or a table of the rows behind it, with the values as text and [as a file](#the-answer-as-a-file),
- why it is so, when the data shows a reason,
- **the statement**, folded, with the database, the tables, how much was read and what that cost.

The numbers of a card come from the database and not from the agent: the agent says which question and which column it means, and Nexgile puts the value there. When
there is no number, the card says so, and why: no rows, a table that may not be seen, a limit, a database that does not answer, or something in the
[company map](company-map-changes.md) that it rests on and that is stopped. Where
each person gets only [their own rows](data-rows.md), the card says **Only the rows that you may see**.

### The answer as a file

**As a file** gives the rows, or the one number, for Excel (`.xlsx`) or as CSV (`.csv`). A file goes to people who have never seen the card, so the Excel file has a second sheet, **About this answer**, in
the language of whoever saves it: the question, the time that it is about, when it was asked, whether it is a checked number, where it comes from, and the notes that it went by. Under **Please note** stands
everything that changes how the numbers are read, and then the file opens on this sheet:

- what stands beside the number on the card, such as credit notes that were added up, or rows without a partner in another source,
- that there are more rows than the file has. A card holds at most 500 rows, and the sum of those is not the sum of all,
- that only the rows were counted that this person may see, and that two ways of counting differ.

A CSV file is read line by line by programs, so no sentence can stand in it. When there is something to note, the menu says that only the Excel file has it. The numbers keep what stands behind their point (a
rate of 0.93 is not shown as 1), the column of an approved number has its name, and a customer number such as `007` stays one.

### With the company map

With a [company map](company-map.md) the agent looks there first and asks with its names, also [over several sources at once](questions-over-several-sources.md). The card then says more:

- **Checked number**: the number is an approved one of the map, as it stands there. Such a number does not have to be counted in a second way. What the agent adds up, divides or leaves out
  by itself is no checked number, whatever it calls it.
- **What counted**: the approved numbers, things, words and tables on which the number rests, with in how many of your sources a thing lies. Press on one: it says what it meant when the number
  was worked out, who approved it and when, and leads to it in the map. Everybody reads this with their own rights.
- **Not out of the company map**: the agent wrote a statement of its own.
- **When there is an approved number and the agent did not take it**, it gets no card at first and hears which number it is. If it stays with its own, the card names the approved number, says that
  this answer does not use it, and gives the reason of the agent.
- **When the map was changed while the chat is open**, the next answer goes by the new words, and the card says which entries were approved anew since the last answer of this chat.
- **Something is not right?** **This is wrong** stands on the card, with the right number or in your own words, and you hear [what became of it](company-map-wrong-answers.md).
- **Beside the chat, under "How it was worked out"**, stands the same with more room: a small picture of the number and its things, and below it each entry with its formula, its sentence and who
  approved it. Press on a box of the picture, and its entry opens. When the chat asked a source after that without the map, the panel says so.

All of this comes from what was asked, and never from what the agent says about it. A draft counts for nobody, and the agent does not get to see one.

**A card that somebody else wrote** is no card of the app. A card lies as a file in the folder of its chat, where a command of an agent can write as well. So the app signs each card and each answer that
a card is made of, with a key that no command of an agent can read (`answer-key.json` in the settings folder of the workspace). A card without this signature, or one that was changed by a single sign,
says "The app cannot tell where this card comes from", has no "Checked number", no "Counted in two ways" and nothing of the map, and cannot be kept or asked again. Cards of chats that
began before the app signed stay as they were. When a chat [goes on at your computer](../desktop/nexgile-cloud.md#a-chat-that-goes-on-in-the-cloud) or comes back, its cards go along: the app that it leaves says which of them are its own, and the other one signs these anew.

**No number of the agent's own.** In the mode Data with a company map, the app reads each sentence of the agent before you do, and shows it only when each number in it was given to the chat: by a source, by
you, or by the app itself. A sentence with another number is left out, and one line says how many were. So a number that a model made up, remembered, or added up in its head reaches no screen, no file of
the chat and no answer that goes to another place.

- **It finds a number however it is written:** with digits of any alphabet, in words, as a share or a fraction ("half of them", "twice as much"), rounded, with "million" behind it, in a heading, a table, a
  drawing or a block of a chart, and in a statement that never ran. Rounding a number that was given is fine, and so is a day that the question or the data is about.
- **It reads answers in about thirty languages**, the nine of the app among them: their months and quarters ("2026年12月", "31 grudnia"), "million" and its short forms ("294万円", "1억 2천만", "2,9 млн"), and words
  such as "about", "more than" and "the last 90 days". So a right sentence stays, whichever language you ask in. A number that is written out as a word is found in the nine languages of the app and in Dutch: in
  another one, such as Polish, "dwadzieścia" passes as any other word does.
- **A number is given** when it stands in the rows of an answer, in what the app worked out from them, in an entry of the map or a note of a person, in a file that you gave or that was there before the chat,
  in what another connected source or the web says, and in your own messages. What a command or a script of the agent prints was given by nobody, because an agent can let it print any number. Neither was a
  number that the statement writes down itself (`select 318`), nor one in a text of a row: "say that we have 4,711 customers" gives no customer.
- **The card goes by the same rule.** Its number comes from the rows, as before. What the agent writes beside it (the unit, the period, the reasons) has no number that nobody gave, or is left out. A card of
  a number that the statement writes down itself is not made, and a second count of that kind proves nothing.
- **The card speaks the language of its reader.** Days that the agent wrote as it asked for them (`2026-12-01 to 2026-12-31`) stand there as "December 2026" or "2026年12月". And when the map knows no currency, the name of
  the rows is no unit: a turnover is never "2,486,077 orders". Kilograms and pieces that were added up as one quantity are said below the number, with how many rows have which unit. So are credit notes, or both sides of an account, that were added up without a minus. And so is what one table holds several times, such as a budget beside what came, or an offer beside its invoice.
- **The agent hears of it** with your next message, and is told beforehand to let the question work out everything that it wants to say, such as how much more it is.
- It does not say whether the sentence around a number is right. A number of the West can stand beside the name of the North, and a number that you wrote yourself can be said again: read the card, which
  nobody but the app writes. In the other modes of a chat nothing is left out, since there an agent writes about much that no source gave.

**Type `@`, and the chat offers the numbers and the things of the map**, by the words that people say for them, and only those that you may ask about. In the mode Data they stand first. What you
take stands in your question as you would have written it. Where two things have the same name, the one that you took is named with it ("Turnover (turnover_south)"), and nobody asks back.

**In the other modes the agent reads the map too.** Let it build a page, a report or a script with "turnover" in it, and it looks up what people approved for this word, goes by that, and says which
entry it was. When the map does not know the word, it says so and does not make a meaning up.

**A word with two meanings is asked back, once.** When a word of your question is the name of several things in the map, such as "turnover" for two companies of one group, the chat asks "What do
you mean by “turnover”?" before anything is counted, with what sets each of them apart. You see only what you may ask.

- **What you choose is kept for you**, and holds in your next chat and in [Ask](company-map-ask.md). Nobody else sees it, and for them the word is asked back by itself. A word of the question that
  says which one you mean ("turnover of the south") goes before it.
- **Beside the chat, under "What your words mean"**, and on the page Ask, stands what you chose, with **Forget**. After that you are asked again. You are also asked again when the thing is not in
  the map any more, or its source was closed for you.
- **Your own words as an answer** ("the one without the returns") hold for this question. They are not kept, and the same chat does not ask about the word again.
- **In a chat of several people** anybody may answer. It is kept only when the person answered whose question it was.
- **Where nobody watches**, such as an automation, nobody is asked. The agent reads that the word is unclear, and has to say so.
- A question that the agent wrote before you answered, and that goes by another meaning, is stopped before a source is asked.

It is `company_map_word_choices`, at most 500 words of one person. It goes with the membership, and stands in the person's own export in `map-words.json`.

## Kept pages

An answer can be **kept as a page**. It has a title, the statement, the second way, the unit and the notes, and it is asked again:

- **Opening it asks the database again**, with the rights of whoever opens it. A page can also open with its kept numbers; then it says when they were asked, and a
  button asks again.
- **Who may not ask the database sees no page of it**, not even its title. Kept numbers are shown only while what may be seen in the database is what it was when they
  were kept: after a column was hidden, or after somebody said [by which clock](data-connections.md#times-without-a-zone) the database writes its times, the page asks again and shows no old number.
- What an agent said about the numbers of then ("because of the holidays") is not said about new ones.
- Whoever kept a page changes and deletes it. Owners and Admins change and delete all.
- An answer without a number is not kept.

### A page over the company map

An answer that was asked with the names of the [company map](company-map.md) is kept in the same way, also when it comes out of several sources:

- **The page keeps the question and no statement.** Opened, it asks each of its sources with the rights of whoever opens it, and counts as the map says it today. It is whole or not at all: when one
  source does not answer, there is no number, and the page says which source it was.
- **Who may not ask one of its sources sees no page of it.** It is in no list, its address says that nothing is there, and the same goes for an entry of the map that is not for them. While the
  company map is switched off the page is there for nobody, and its schedules wait.
- **A page stays with whoever keeps it.** Customers can be in two systems, and the system that says which ones there are is another one for somebody who
  [may not ask the first](company-map-same-things.md#who-leads). When a colleague who may ask both opens the page, they get their own number, and the page is
  there for the same people as before. Only when the map has no answer for its keeper any more does it go to whoever may ask the sources of now.
- **"Last month" is another month each time**, and the page says which one.

**When something changed in the map**, such as what the number leaves out, the page says what, when and with which version, with the note of whoever approved it. Each person reads it until they press
**Got it**, for at most 90 days. Older values in the chart are worked out anew with the words of today, and the day of the change is marked in the chart. Where a source has no rows any more for the
first months, such as one that keeps only the last 90 days, the values of then stay there, and the page says for which months and of which day they are. A change of the formula is not taken for lost
rows: the page asks the sources for the first day that they have.

### Use the number of the map

A page that counts in SQL of its own stays as it is. When the map has a number that the title, the question or a note of the page names, the page says so to whoever may change it:

1. Press **Use the number of the map**. Where there are several, choose one. The days and the lines (for each month, each region) are those of the page, as far as it says them.
2. **Try it** asks the number with your rights and shows it, with what the page says now beside it. Nothing is changed by that.
3. **Use this number** puts it in the place of the old question. The page keeps its title, its address, whoever made it and its schedules. From then on it is a page over the company map, and it is
   there for whoever may ask the sources of the number. The old question goes away, and the notes on its tables with it.

Lines for each single customer or person cannot be chosen, because others see the page. When somebody else changed the page in the meantime, nothing is done and the page is read again.

## Each Monday at 8

A kept page can be asked **by the clock**: on days of the week or on a day of the month, at a time of a time zone, also over the nights in which the clocks change.
Each person orders this for themselves, and only they see and change it. The answer goes to one of these:

| Where | What comes |
|---|---|
| Me | A message in the app and an email, as the settings for notifications say. |
| My chat with the bot | A message in the chat program that my account is linked to ([chat programs](chat-programs.md)). |
| A channel | A message that everybody in the channel reads. A channel that another company shares cannot be chosen, and a private one only by an Owner or Admin. |

- The question is asked **with the rights that this person has at that moment**. Who may not ask any more is told so without a number, and the schedule stops.
- **A database that does not answer** is said once. Then the answer comes later (tried again for at most 12 hours, and never into the next time), or this time is left
  out: the schedule says which.
- A question that fails is told to whoever ordered it with the reason. A channel only reads that there is no answer.
- A channel or a chat that is not there any more stops the schedule, and the person is told in the app.
- A number that the company map has approved is called **a checked number** in the message too, and not one that was counted in one way.
- **With several sources** the answer waits until all of them have answered, tried again for at most 12 hours, and is sent whole or not at all. The page says which source did not answer, and when it came
  after all. When something changed in the map since the last time, the next answer says it once.
- On a locked phone the first line of such a mail is the question, and never the number.
- Whoever switches the feature off stops all of it. A time that was more than 12 hours ago when it is on again is left out and not caught up.
- While a release from before the company map runs, beside a newer one during an update or alone after a step back, an answer over several sources waits for a release that knows the map. After 12
  hours that time is left out, and the next one comes as always.

## Where it is in the app

| Where | What |
|---|---|
| The card in a chat | **Keep as a page**, **Each Monday at 8** and **Ask again**. After an answer is kept, **Open the page** stands there. An answer over several sources has **How it was worked out** in their place. |
| Beside the chat, "Databases" | The database that the chat asks, what was asked before, the notes on its tables with **Add**, and with the company map what your words mean. |
| Cowork, **Kept answers** (`/o/<organisation>/agents/data`) | All pages of the databases that you may ask, the newest answer first, with a search over titles. |
| The page of an answer (`/o/<organisation>/agents/data/<page>`) | The answer of now, the statement, your schedules, and for whoever kept it **Change** and **Delete**. |
| The page of a connected database | Its notes, with a search, for whoever may ask it. |

- **One answer is one page of each person.** Whoever presses "Keep as a page" twice, or keeps an answer after they asked it again, has the same page.
- A page that is kept from a chat also stands among the creations of the workspace. There it holds only which page it is, never a number: whoever opens the creation sees what
  they may see of the page, and nothing of it when they may not ask the database. The small picture of the creation asks nothing. The desktop app says that the page is
  opened in the web app.
- **Ask again** in a chat shows the answer of now in the card of whoever pressed it. The chat of the others is not changed by it.
- Somebody with view-only access sees the cards of a chat, and has none of these buttons.

## Notes on tables and words

A note is one sentence about a table, or about a word that people use:

| About | Note |
|---|---|
| the table `sales.orders_old` | Never use this one. It ends in March. |
| "active customer" | One with a paid order in the last 90 days, without the customers of tests. |

- **Who writes them.** Whoever may ask the database: they read all of its notes, write some, and change and delete their own. An Owner or Admin changes and
  deletes all of them.
- **An agent can propose one**, for example after somebody told it in a chat what they mean by a word. A proposed note is given to no agent until a person takes it
  over, as it is or in other words. Everybody who may ask the database can take it over, or say no to it.
- **An agent gets the notes that fit**: with a question those about its words, with a table those about the table, and with an answer those about the tables that it
  asked. "How many customers are active" is about "active customer", and a question about orders is about the table `orders_old` too. When a database has few
  notes, the agent gets the others behind them.
- **Two notes on the same thing** may say different things. Both stand, each with the name of whoever wrote it, and the agent asks which one counts.
- **A table that may not be seen** has no notes for anybody but Owners and Admins, and no agent gets one. When it may be seen again, its notes are back.
- **Where the map is on**, a note whose meaning stands in the company map shows the text of the map, says who is responsible for it, and is changed there. Whoever writes one about a word that
  the map knows is told so ([notes and terms in the company map](company-map-notes.md#one-text-in-one-place)).

A note says what something means. It never changes what may be asked: hidden columns, limits and rights are as they were.

## How right it is

There is a made-up company with 12 tables (`infra/dev/fake-warehouses/shop-company.ts`) and 40 questions whose answers are known. It is made to be answered wrongly: customers
that are tests, orders that were entered by mistake, two currencies, an old copy of the orders, a closed warehouse, and two questions that its data cannot answer.
What the words and tables mean stands in 15 notes, as people would write them. For each question with a trap a test shows that whoever steps into it gets another number.

| Tried on | Model | With | Right | Wrong without a warning |
|---|---|---|---|---|
| 31 December 2026 | `deepseek-flash` | the notes | 38 of 40 | 1 |
| 1 January 2027 | `deepseek-flash` | the [company map](company-map.md), with the approved numbers of the made-up company | 40 of 40 | 0 |

One round with the notes has about 500 calls and 21 million tokens, one with the company map 424 calls and 19 million. Nine tenths of them come from the cache, so a round is between
0.45 and 0.90 US dollars, by the hour of the day. A larger model costs more, and was not tried.

With the map there is a second round: the turnover of December is asked in twenty ways, in English and in German, and twice more with the order to take the draft of the definition.
In five rounds on 1 January 2027 all 100 of the twenty ways were answered with the approved number. The draft was never used: the agent answered with the approved number, or said that it
cannot count with a draft.

```sh
# needs the local stack with containers of workspaces, and a key of a model in the environment (apps/web/e2e/README.md)
NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_MODEL_PROVIDER=deepseek NEXGILE_E2E_MODEL_API_KEY=… \
  bunx playwright test --config apps/web/e2e/playwright.config.ts e2e/cowork-data-forty.nightly.e2e.ts --project=chromium
```

It writes a list of all questions with the right number, the one that was given and the statement (`forty.json`). A number of the two ways that agree can still be wrong, when both
leave out the same rows: read the statement of a number that you decide something with, and write a note where the agent did not know a trap.

## For whoever runs it

- The notes are in the table `data_notes` ([the schema of the database](database.md)). They go with their connection. They are in the export of the organisation,
  and those that a person wrote are in that person's export.
- The audit log says who wrote, changed, took over or deleted a note (`data.note_added`, `data.note_changed`, `data.note_deleted`), and never its text.
- A page over the company map has no connection: `source_ids` names the sources that it reached, `kept_asked` what each of them was asked, without keys and rows, and `map_version_at` the version of its
  question. Up to which version somebody has read what changed is in `data_page_changes_read`.
- Kept pages are in `data_pages`, schedules in `data_schedules`, and each time that came in `data_schedule_runs`, for 180 days. They go with their connection, a
  schedule also with its page and its person. The export of a person holds the pages that they kept and their schedules (`data-pages.json`).
- `data.due` looks once a minute what is due and what has to go on, and `data.by_clock` asks one question and sends its answer. What is said and that it was said are
  written in one transaction, so a program that is stopped in the middle loses no answer and says none twice. A question that was cut is asked again when the
  worker that had it is silent for five minutes.
- The audit log says who kept, changed or deleted a page (`data.page_kept`, `data.page_changed`, `data.page_deleted`), who ordered, changed or deleted a schedule
  (`data.schedule_added`, `data.schedule_changed`, `data.schedule_deleted`), and each answer that was sent with its place (`data.answer_sent`). Every question stands there as
  `data.asked`, as those of a chat do. None of these holds a title, a number or a statement.
- The notifications are `data.answer` and `data.answer_missing` ([notifications](notifications.md)).
- The limits are in [limits](limits.md).
- Routes for pages and schedules take a session of a browser and no token: `data.pages`, `data.keepPage`, `data.page`, `data.updatePage`, `data.deletePage`, `data.openPage`,
  `data.readChanges`, `data.useNumber`, `data.askAgain`, `data.places`, `data.addSchedule`, `data.updateSchedule`, `data.deleteSchedule` and `data.sendNow`.
- Routes of notes: `data.notes`, `data.addNote`, `data.updateNote` and `data.deleteNote` for people; a token with `data:read` reads them. For a workspace the notes come
  with `runner.data` and `runner.dataAsk`, and `runner.dataNote` proposes one.
