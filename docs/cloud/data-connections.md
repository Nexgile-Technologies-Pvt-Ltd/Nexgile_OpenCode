# Databases that a chat can ask

An organisation connects a data warehouse or a database, and says what may be seen in it. After that a chat can ask it: "Which ten customers
bought most in November?" The agent looks up the tables, writes the statement, and works with the rows. What it asks only reads, and there is a limit
to what a question may cost.

What people know about it, for example what counts as an active customer, they keep beside it as [notes](data-questions.md).

The switch is `cloud.data_agent`. It is off until the owner of the installation turns it on ([kill switches](../runbooks/kill-switches.md)).

## What can be connected

| Kind | How the account signs in |
|---|---|
| Snowflake | a key pair, or OAuth with a client secret |
| BigQuery | the key file of a service account |
| Databricks | OAuth, as a service principal |
| Amazon Redshift | a password, or an access key of AWS |
| PostgreSQL | a password, or a certificate |
| SQL Server and Azure SQL | a password, or an application in Entra ID with a client secret or a certificate |

Salesforce, SAP, ServiceNow and Microsoft Dynamics can be asked too: [systems that are no database](data-apps.md).

PostgreSQL and SQL Server were tried with real servers. Snowflake, BigQuery, Databricks and Redshift were tried with made-up services so far, which answer and
refuse as the documents of each vendor say, not yet with a real account (#2294).

The platform asks the database, from its own servers. A workspace never gets the password or the key, and it needs no network access to the
database: it gets rows only.

## Connect one

1. Make an account in the database for this purpose alone, with the right to read the tables that chats may ask, and no other right.
   With SQL Server [two rights more](#rights-that-help) let it say how a view counts and how much it reads.
2. Open **Settings**, **Databases**, and choose **Connect a database**. This needs the right **Connect databases**, which Owners and Admins have.
3. Choose the kind, and enter where it is and how the account signs in. The connection is encrypted, and the certificate of the server is checked. A
   server with a certificate of your own needs the certificate of its authority in **Certificate authority**. When the database keeps
   times without their zone, say under **More settings** [which one is meant](#times-without-a-zone).
4. The connection is checked. It ends with **Only reading, proven**, or with the step that did not work.
5. Say what may be seen, and which columns are hidden. Until then nobody can ask it.

The check goes the whole way: is the server there, is its certificate right, does it take the account, what can the account read, and can it change
something? For the last one the platform looks at the rights of the account, and tries to make a table. Only a refusal is a proof. An account that can
change one table is refused, and the check says which table it is. The check is done again every day, and before the first question on each new connection to
the database the rights are looked at again.

The check also says [what the database itself hides from the account](data-rows.md#what-the-database-itself-hides-from-the-connection): tables of which it gets only some rows, and columns with a mask.

After a check that was not right it is done again by itself, after 1, 4 and 16 minutes and then every hour. A database that did not answer is asked again
[within half a minute](#the-budget-of-a-source) after it is back, without a check. An account that the database refuses is asked by nobody until a check got through: each attempt with a wrong password
counts there, and the pauses are so long that the account is not locked by the platform. **Check now** does it at once.

The same pauses hold when a table is not there any more that people could ask: a right that somebody gives back, or a load of the night that makes a table
anew, is noticed by itself, and what was chosen for the table counts again.

### Rights that help

The right to read is enough for questions over tables. Over a **view** SQL Server and Azure SQL say more to an account that has these rights too. None of them can change anything, and the check still ends with **Only reading, proven**.

| What whoever looks after the database runs | What it is for |
|---|---|
| `grant select, view definition on schema::dbo to reader;` | The text of each view can be read, so the platform knows which tables stand behind it, and how large they are. Without it nobody knows how much a question over a view would read, and it is [not asked](#the-limits-of-a-question) |
| `grant showplan to reader;`, when you may | The database says for each question what its plan reads. Without it the whole of each table counts |

`reader` and `dbo` stand for your own names. The draft of the [company map](company-map-drafts.md) lives from the first one: it learns from the views how your company counts today, and compares its own numbers with them.

### A database inside your network

A database that only your own network reaches is called by your relay, a small program there that only calls out. The guide
[Let workspaces use systems in your own network](inner-systems.md) says how to run one and how to name a system in its file. Then choose under
**How Nexgile reaches it** the way **Through a relay in your network**, and the database. The choice is there while systems in the network
(`cloud.private_network`) are turned on, for whoever may change the network access as well.

| In the relay's file | What it is | Who signs in |
|---|---|---|
| `postgres://` | a PostgreSQL | The relay, with the account in its file. The platform never gets the password. The account has to be one that can only read: that is checked as everywhere. |
| `tcp://` | any of the kinds above | The platform, with the account that you enter. The connection is encrypted from the platform to the database, and the relay sees no word of it. |
| `https://` | Snowflake, BigQuery or Databricks behind a web address of your own | The platform, with the account that you enter. The relay opens the requests, looks at the paths that its file lets through, and sends them on. |

- Choosing a system here opens it for this one database. No workspace gets to it by that, and whom it is open for under **Network access** stays as it was.
- When a system has several names in the relay's file, choose the one that the certificate of the server has.
- When the address, the name or the port changes in the relay's file, the database is closed until somebody looks at it and saves the connection again. When the
  file does not name it any more, nobody can ask it until it is back.
- The page **Network access** says which databases go through which system, and its record has how often and how much, hour by hour. Who asked what stands in the
  record of the connection.
- An account that signs in at another address, such as an OAuth server, is called by the platform itself. That address has to be open for the platform.

### A copy of the database

Many administrators give a program that only reads the address of a copy, so that it takes nothing from the main server: a standby of PostgreSQL, or a read-only
copy of MySQL or SQL Server. Enter its address as you would enter the one of the main server. Nothing else has to be set.

- Make the account on the main server. The copy gets it from there, as it gets the tables. An account that could change something on the main server is refused here too, although nobody can
  write on the copy: the rights count.
- An answer says when the copy is behind, and how far: "up to 3 minutes". PostgreSQL says this itself. Other databases do not say it to an account that can only read, and then the answer says that the
  copy can be a little behind. It stands on the card, in the line below an answer of [`nexgile data`](../terminal/data.md), and in the text that goes along into Cowork. After the copy lost
  its main server it goes on with what it has, and the time grows until somebody repairs it.
- A copy has to write what changed on the main server, and ends a question that is in the way: when a table gets another column at this moment, or old versions of its rows are cleared
  away. The question is then asked again by itself, up to three times within the [time of one question](#the-limits-of-a-question). Who asked sees only that it took longer.
- When that happens often, let questions finish first. In PostgreSQL set `max_standby_streaming_delay` on the copy above the time of your longest question, such as `60s`, or
  `hot_standby_feedback = on`. The first one lets the copy fall behind by that much while a question runs, and the second one keeps old rows longer on the main server.

This was tried with a main server of PostgreSQL 16 and its standby: questions, questions over two databases, drafts of the company map and the counts of each night, also with the copy
standing still, cut off from its main server, and started again in the middle of a question.

## What may be seen

Choose whole schemas or single tables. A schema shows its tables of tomorrow too. A table that is not chosen is not there for a chat: its name is not
in a list, and a question about it is refused.

A column can be hidden, in one table or in every table that has a column with this name. A chat then gets one of these:

| Choice | A chat gets |
|---|---|
| Nothing | the column is not there |
| Whether there is a value | yes or no |
| The last four letters | `…4711` |
| What stands behind the @ | `acme.example` |

A hidden column is hidden everywhere in a statement: a question cannot sort, compare, group or join by it either, because that would tell what is in it.
Of a column that is shown in part, a statement has that part and nothing else: what it compares or counts are the last four letters. The answer says which columns these are. A question to the
[company map](questions-over-several-sources.md) goes further: it shows the part of a text in a list, and where it would need the whole value, to compare, group, sort, count or bring rows
together, or for a number or a day, it gives no answer and says which column it is. Two customers with the same four letters at the end would be one otherwise.

Two things need a look of yours, and are closed until then. They are listed under **To look at**:

- **A view that is made of a table with a hidden column.** It can show the column under another name. Look at how it is made, and allow it or not. When
  somebody changes the view later, it is closed again.
- **A table whose hidden column is gone.** It can have another name now. Say which column it is.

Snowflake and Databricks do not say of what a computed column is made, and Databricks shows the definition of a view to its owner only. There, a view stays
closed until you allow it, and a column that is computed from a hidden one has to be hidden by its own name.

Everybody gets the same rows at first. [Who sees which rows](data-rows.md) says how each person gets only theirs.

## The limits of a question

| Limit | At first | You can set |
|---|---|---|
| What one question may read | 10 GB | 1 MB to 100 TB |
| What one person may read in a day | 20 GB | 1 MB to 100 TB |
| How long the database works on one question | 60 seconds | 5 to 60 seconds |
| Rows of an answer | 1,000 | 1 to 10,000 |

Of [a question over several sources](questions-over-several-sources.md#limits) nobody sees what each source gave, so more lines than that may come at once for it. All of them together are still limited by this number.

Before a question is asked, the database says how much it would read, and nothing is read for that. A question that would read more than the limit is not
asked, and the chat says how much it would have been. BigQuery and Snowflake hold the limit themselves too. PostgreSQL, Redshift and SQL Server say it by the size of the
tables that the plan reads, so an index can make the true number smaller. A question whose size the database does not say is not asked, unless you allow it for the
connection.

The day begins at midnight UTC. Nobody has more than three questions to one connection at the same time, and [everybody together](#the-budget-of-a-source) has a limit too.

Enter what your warehouse costs, for a terabyte or for an hour, and the record shows what each question cost.

### The budget of a source

This part is behind the switch **Company map** (`cloud.company_map`). Without it only the limits above hold, and each copy of the platform lets six questions at a time through to a database.

Some people work with the same database that the chats ask. So a source has a budget that everybody shares: all people, all chats, orders by the clock, the nightly look at the keys, the company map
and other programs, and every copy of the platform. It stands under **Settings, Databases**, in **Limits for everybody together**.

| Limit | At first | You can set |
|---|---|---|
| Questions at once | 6 | 1 to 50 |
| Work in an hour | no limit | 1 to 3,000 minutes. Two questions of a minute at the same time are two minutes |
| Hours for people only | none | the days, the times and the zone, for example while the books are closed |

**Who is next.** A question that finds no free place waits for its turn. People come before programs: an order by the clock, a nightly look and a number that another program fetches are programs,
because nobody sits there and waits. Whoever has the fewest questions there is the next one, and then whoever asked first. One person has three places at most, and nobody has all. When one of them ends, the next question of this person begins at once. Programs always leave
one for people. So that reports are made on a busy day too, a program that has waited for ten seconds goes before people, one at a time. Where a source has one place alone, programs wait until
nobody else does. While a question waits, its card says "waits for its turn, 3 before you". It says how many, and never who.

**What has ended.** A question waits 45 seconds for its turn at most, and a part of a question over several sources two minutes. After that it is not asked and says so. Does the right to ask end while somebody waits, or does somebody hide a
table, the question is looked at once more when its turn comes, and is not asked. Programs that were not asked because of the hour, the work of the hour or a turn that did not come are tried again later by themselves.

**When somebody stops a question,** it is stopped in the database too. Its place is free when the database says that it has ended. A database that cannot be stopped goes on until its limit of time, and
the place stays taken for so long.

**When a source gives no answer,** one question tries it every half a minute. Whoever asks in that moment waits up to 5 seconds for what comes of it. Everybody else hears at once that it is away and since when.

**When a source is slower than usual,** it gets half of the questions at once, and one of a program. Slower means: three times as long as questions to the same tables took in the two weeks before, and
at least two seconds. The page of the database and the page [Sources](company-map-sources.md) say it. When it is as fast as before, it gets all of them again.

**Nothing is shared.** When two people with the same rights ask the same in the same second, the source is asked twice. An answer that was made for one person is never given to another one, because the
rights of two people can differ in a way that we do not see, such as by the rules of the database itself. That costs the source one question more each time, and those two count as two in the budget.

**A Runtime counts for itself.** A [Runtime in your house](../agents/databases.md) that asks the same database has its own `at_once`. The two do not know of each other, so the database can get both numbers
at the same time. The page Sources shows both, so that you can lower one.

What the budget is made of is not in the [settings API](settings-api.md), as the other limits of calls and rows are not.

### What the questions cost a source

**What our questions cost it**, on the page of a database, shows for 7, 30 or 90 days: how long it worked for us on each day, how many questions it got, how much it read and what that cost, and who asked
the most. Programs are one line. Whoever looks after the connections sees everybody, and everybody else sees themselves. It is made of the [record](#the-record), so both always say the same.

An answer shows under **The plan** what it cost each of its sources: how long it worked, the share of your day that it took, and how many places it had.
[`GET /data-connections/<id>/costs`](rest-api.md) gives the same numbers to a program.

## Who can ask

At first every Owner, Admin and Editor. A connection can be for some people only: for everybody else it is not there. An organisation with
[roles of its own](roles.md) gives the right **Ask databases** to whom it likes.

Personal and service tokens with the scope `data:read` read the connections and the names in them ([API tokens](api-tokens.md)). A token asks a database
only through the [company map](company-map-ask.md#for-a-program-of-the-platform).

## In a chat

Ask in your own words. The agent has four tools for it: which databases there are, what is in a table, how much a question would read, and the question itself.
It hears why a question was refused, and can ask in another way. A long answer comes as a file, and the agent sees the first rows of it. The file lies in the
workspace of the chat and goes with it.

With the first question the panel **Data** opens beside the chat: which database it is, what may be seen, what is hidden, what one person may take, and every
question of this chat with what became of it. Open a question to read its statement. Whoever closes the panel is left alone, and finds it again behind the
button with the globe above the chat, beside the browser.

## The record

Every question stands in the record of its connection, also one that was refused: who asked, in which chat, the statement, the tables, how many rows it gave,
how much it read, and what it cost. The rows themselves are never kept. Whoever looks after the connections sees all questions, everybody else their own. The
record is kept for 180 days. In the [audit log](audit-log.md) stand the connections, their changes, and each question without its statement. So does a
question that was lost because the platform was started anew while it ran: it ends as `stopped` after about a minute and a half, and it keeps nobody from
asking the next one after 30 seconds.

### Times without a zone

Many databases keep a time as a clock on the wall showed it: `2026-04-01 00:30`, and no word about the zone. A question for the orders of March has to know it, because at this moment it is still
March in UTC. **Time zone** under **More settings** of the connection says it once for all such columns (`timestamp` in PostgreSQL and Redshift, `datetime` and `datetime2` in SQL Server,
`TIMESTAMP_NTZ` in Snowflake and Databricks, `DATETIME` in BigQuery). Columns that have a zone of their own are never changed by it.

- **As long as nobody has said it, UTC is taken**, and each answer of the [company map](company-map-ask.md) that makes days, months or minutes of such a column says so below the number. When UTC is
  right, enter `UTC`: then nothing is said any more.
- It holds for what the company map asks. A statement that a chat writes by itself gets such a time as it stands in the database.
- To change it is no other place for the connection: nobody enters a password again, and the list of tables stays. But it changes what the numbers mean, as another formula would:
  - a [watched number](company-map-watched-numbers.md) that is counted by such a time stops, and whoever watches it is asked whether the limit still holds. Otherwise they would hear of a fall that never was.
  - the kept numbers of a [kept answer](data-questions.md) are shown to nobody any more, and it is asked again.
  - a goal says beside its last value that the number means something else now.
  - where the map [counts in how many records two systems differ](../agents/who-counts.md), nothing is said until it has counted again, in the next night or when somebody asks for it.
  - An answer in a chat, in Ask or in a message that was sent keeps its number, with the time when it was counted.
- **Whoever needs to know it is told where they are**: in the form of a table that somebody takes into the map, beside its entry, and first of all in what the [drafting agent](company-map-drafts.md)
  could not find out, once for the whole source.
- **How to find out:** look for an order whose time somebody remembers, or ask whoever looks after the system. Orders that seem to come in the middle of the night are a sign that the clock is another one.
- **The nights in which the clocks change are right too.** One hour is there twice in autumn. A time without a zone does not say which of the two it was, and both belong to the same day.
- **By which clock a day of your company begins** is another question. Each object of the map [says it](../agents/questions.md), and sources that are counted together by month have to say the same.
- Two clocks in one database, such as one for each country? Then say the one of most tables, and give the map a view for the others, in which the times have their time zone.

## When something does not work

| What it says | What to do |
|---|---|
| The account can change something | Take the right away that the check names, then **Check now**. |
| The certificate is not trusted | Enter the certificate of the authority that signed it. |
| The database cannot be reached | It has to be open for the addresses of the platform, or [a relay in your network](#a-database-inside-your-network) calls it. |
| The relay does not name it any more, or has another address for it | Look at the relay's file with whoever looks after it. Then open **Change**, choose the database again and save. |
| The relay may not call it | Its address is missing under `"hosts"` in the relay's file. |
| Many are asking this source at the moment | The turn of the question did not come in time. Ask once more in a few minutes, or give the source [more places](#the-budget-of-a-source). |
| All questions together have used up what it may work in an hour | Wait until the time that it says, or raise the limit. |
| At this hour only people may ask this source | It was the question of a program. It can ask from the time that it says. |
| This source has given no answer since a time | One question tries it every half a minute. Ask once more in a minute. |
| The question would read more than the limit | Ask for fewer days or fewer columns, or raise the limit of the connection. |
| Something else needed the same table, so the database ended the question | It was asked again already. Ask once more in a moment. When it happens often with [a copy of a database](#a-copy-of-the-database), let questions finish there first. |
| A table or a column is gone | The database was read again at once, and the question says what the name probably is now. Did the account lose a right, give it back. What the [company map](company-map-changes.md) says with the old name gives no answer until somebody puts it right there. |
| The account of this connection is refused there | Its password has changed, it has run out, or somebody has locked it. Enter the new password under **Change**. Was it put right in the database, press **Check now** or wait for the next check. |
| Nobody has shown yet that the account can only read | The last check failed. Open the connection to see its step. |

A warehouse that sleeps is waited for: up to a minute on top of the time of the question.
