# Who sees which rows of a database

[A database that a chat can ask](data-connections.md) has one account, so at first a question gives everybody the same rows. An organisation can bind the rows
to the person who asks: a salesperson of the region North gets the orders of North, in a chat, on a page and in an automation, and never a row of another region.

The choice stands in **Settings**, **Databases**, on each database, and in the [company map](company-map-sources.md) under **Map**, **Sources**, on each source, for
whoever has the right **Connect databases**. Both are the same: what is saved at one place holds at the other. It is offered while the company map
(`cloud.company_map`) is turned on. A choice that was made **stays in force when the switch is turned off**, and it can still be changed then: no switch opens rows.

## The four choices

| Choice | Whose rows a question gets | Where it can be chosen |
|---|---|---|
| **Everybody sees the same rows** | all rows of the tables that may be seen | everywhere. It is so at first. |
| **The database decides** | The database has rules of its own, and hears with each question who asks. | PostgreSQL, SQL Server and Azure SQL |
| **By a column** | A column of each table says whose a row is, such as the region. Our program adds the condition. | everywhere |
| **With the person's own account** | Each person enters an account of their own, and the database gives what this account may see. | where a person can sign in with a user and a password, a key or a certificate, or on a page of Salesforce, ServiceNow or Microsoft Dynamics. Not for BigQuery, Databricks, an access key of AWS or an application of Entra ID, because these are accounts of a program, and not where a relay signs in by itself. |

## It closes first

With each choice but the first one, a table is **closed for everybody until somebody has said who sees which of its rows**. Only whoever looks after the
databases still gets it, to be able to look. So turning it on for a database that is used opens nothing by mistake: it closes the database, and you open it table by
table.

For each table there are two answers:

- **Everybody sees all rows**, for example of a list of countries.
- **Each person sees only their own rows.** With a column you say which one, and what stands in it.

This holds for a table that comes later too, and for a view. A view is a table of its own: it needs an answer of its own, and its rows are bound by its own
columns. What is made of a closed table is not closed by that, so look at a view before you open it.

When the column is gone or has another name, the table is closed for everybody until somebody chooses again.

A table with an answer binds everybody, also Owners and Admins. Nobody has all rows because of their role.

## By a column

What stands in the column is compared with one of these:

| What | What it is |
|---|---|
| The address | The email address of the person, when they have confirmed it. Capitals do not matter. |
| The groups | The names of their groups in the organisation (**Settings**, **Groups**), and the names and IDs of the groups that your [directory](directory.md) sends. |
| A field | What an administrator keeps for this person under **What is known of people**, such as the region. A field can have several values. |

Groups and fields are compared exactly: `North` is not `north`, and not `Region North`. **Try it as somebody** shows when nothing fits.

The condition is written by our program into each statement, in the place of the table, below everything that the agent wrote. So it does not matter what the
statement does with the table: gives it another name, joins it, puts it under `union`, sorts or counts it. The agent does not see the condition and cannot change it. The
values go along as texts, never as a part of the statement. A row whose column is empty belongs to nobody.

The rows of others are taken away before the database works on anything that the agent wrote, or are empty already, so an error such as "divided by zero" says nothing
about them either.

## The database decides

Write the rules there, for the account of the connection, as the guide of your system describes. With each question the database hears the confirmed address of whoever
asks, before the statement:

- PostgreSQL: `current_setting('nexgile.person', true)`, in a policy of [row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html).
- SQL Server: `SESSION_CONTEXT(N'nexgile.person')`, in a [security policy](https://learn.microsoft.com/en-us/sql/relational-databases/security/row-level-security).

With **Change**, **More settings**, **Setting for the person** it can have another name. A statement of the agent that sets it is refused.

Before each question our program looks whether the table has a rule in the database that binds the account of the connection. A table without one is not asked, and
neither is one that the account owns or may read past its rules. A view is asked only when it reads with the rights of whoever asks.

## With the person's own account

Everybody enters their account under **Settings**, **Databases**, **Your own account**. It has to be one that can only read, as the one of the connection. It is
tried before it is kept, encrypted with the key of the organisation, and never shown again. It is deleted when the person leaves the organisation, when the
connection goes to another server, and when another choice is made. Until somebody has entered one, their questions are refused with that reason.

At Salesforce, ServiceNow and Microsoft Dynamics nobody enters an account: each person [signs in on a page of the system](data-apps.md#each-person-with-their-own-sign-in).

Which tables and columns may be seen stays what the connection says. An account that can see more gets no more.

On Snowflake the person signs in with their user and with the **role of the connection**, so that nobody asks with a role that can change something. Somebody who looks
after Snowflake gives this role to each of them (`grant role … to user …`), and the rules for the rows look at `current_user()`.

## What a person hears

- An answer about such a table says **Only the rows that you may see**: on its card, in an email, and in what the agent hears.
- When nothing is known of the person, such as no region, the question is **refused with the reason**. It is never answered with 0, because that would look like an
  answer.
- How much a question reads, and how many rows a table has, are numbers about the rows of others too. For a question about such a table they are given in steps (1,
  2, 5, 10 and so on), the part of the day that is used in hundredths, and the number of rows of the table not at all. Whoever looks after the databases sees them
  exactly.

## What the database itself hides from the connection

A database can hide something from the account of the connection by a rule of its own, and its answer does not say so. Supabase and others do it for every table from the start. Of 40 deals the account may
then see 10, and a hidden amount can be a plain 0. So each answer says it:

- **Only some rows are shown:** the number is given, and beside it stands "The database shows this connection only some of the rows of crm.deals, by a rule of its own."
- **A value is hidden (a mask):** nothing is made of it, and the question is refused with the name of the column. A hidden text such as `j***@acme.test` may be shown, and the answer says that it is hidden.
- **Some warehouses do not say whether they hid the value.** Then the number is given with a word about it.

The page of the connection names the tables and columns after each check, and a [draft of the company map](company-map-drafts.md#numbers) names them under **What it could not find out**.
Whoever looks after the database can let the account see everything, such as with `BYPASSRLS` or a policy for it in PostgreSQL, and with `UNMASK` in SQL Server. Nothing is said about a table where
**The database decides** gives each person their own rows: there it is what you chose.

PostgreSQL and SQL Server are asked for it before the question, and the answer holds for ten minutes. Only the catalogue is read, and no view is run for it. So when a view of SQL Server works something
out of a hidden value, the answer says that it can be hidden. Snowflake, Databricks and Redshift are asked with the check, once a day, and BigQuery says it with each answer. What each system tells, and
what it does not tell, stands in [the guide for the Runtime](../agents/databases.md#what-the-database-hides-from-the-login).

## Nothing goes from one person to another

| Where | What holds |
|---|---|
| A chat or a workspace that others read | The question is refused when somebody who reads it may see fewer rows. Everybody who may see at least as much is no reason. |
| A chat or a workspace that is opened later | It is not shared with anybody else once it has such an answer. Make a new one. |
| A page | It asks for whoever opens it. What is kept for a person, an answer, a count, a time and a reason, is not given to another one. |
| An automation | It asks for the person who made it. One that writes into a channel gets no row that depends on a person. |
| A question to the bot in a channel of Slack or Teams | Everybody there reads it, so only the rows that [each of them may see](chat-programs.md#ask-for-a-number) are counted, and it says which. Nothing is shown when they have none in common. A chat with the bot alone counts as the person. |
| A thread of an agent in such a channel, a comment, a ticket | Nobody in particular asks, and everybody there reads. So no row that depends on a person. |
| A service account | It is nobody, so the same holds. |
| Ask, without a workspace | It asks for the person, and keeps its answers for that person. |

A database of the [company map](company-map-ask.md) is asked with the same rule: of several sources each one is asked in the name of the same person, and when one of
them refuses, there is no sum that leaves it out without saying so.

## Try it as somebody

Choose a person under **Try it as somebody**. For each database you see how many rows of each table this person would get, and what the rows have to have: "402 of
3,391, only region North". A database that gives everybody the same rows says "all", and one that could not be counted "not counted". The rows themselves are never shown. It is a question like every other one: it counts for your own day, it stands in the record of the
connection, and who looked at whom stands in the [audit log](audit-log.md). It counts up to 20 tables of a database.

Where each person has an account of their own, nobody can try it for somebody else.

## What to know before

- **Ownership of a workspace** can be given to another person, and its chats go along. Look at what is in them before.
- **Answers that were given stay where they are.** When somebody loses a region, what they read before stays in their chats. Their next question gets nothing of it.
- The record of a connection is kept for 180 days. After that it is not known any more that a chat has an answer that only one person may see, so such a chat can be
  shared again by the person whose chat it is.
- **A number can tell something.** Whoever may ask for the sum of all regions through a view that you opened for everybody can work out the rest. A view for everybody
  should have only what everybody may know.
- A question waits for the database up to a few milliseconds longer. With **The database decides** it is one more look at its rules.

## For programs

| Route | What it does | Right |
|---|---|---|
| `PATCH /api/v1/orgs/{orgId}/data-connections/{connectionId}` with `rows` | The choice, and the answer for each table | `data.manage` |
| `GET /api/v1/orgs/{orgId}/data-people` | What is known of people | `data.manage` |
| `PUT /api/v1/orgs/{orgId}/data-people/{userId}` | The fields of a person | `data.manage` |
| `POST /api/v1/orgs/{orgId}/data-connections/{connectionId}/row-tries` | Try it as somebody | `data.manage` |
| `PUT` and `DELETE /api/v1/orgs/{orgId}/data-connections/{connectionId}/my-account` | The own account | `data.ask` |
| `POST /api/v1/orgs/{orgId}/data-connections/{connectionId}/my-account/sign-in` | The address where the person signs in on a page of the system | `data.ask` |

All of them need a signed-in person. A token reads the connections, and with the right **Connect databases** the choice too; it changes nothing here.

The code: `apps/platform-api/src/data-connections/rows-of-person.ts` (what somebody sees), `statement/rows.ts` (the condition), `sessions.ts` (who asks, and the rules of the database)
and `own-accounts.ts`. Why it is safe: [threat model of the company map](../security/company-map.md).
