# Databases that a chat can ask

An organisation connects a data warehouse or a database, and says what may be seen in it. After that a chat can ask it: "Which ten customers
bought most in November?" The agent looks up the tables, writes the statement, and works with the rows. What it asks only reads, and there is a limit
to what a question may cost.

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

The platform asks the database, from its own servers. A workspace never gets the password or the key, and it needs no network access to the
database: it gets rows only.

## Connect one

1. Make an account in the database for this purpose alone, with the right to read the tables that chats may ask, and no other right.
2. Open **Settings**, **Databases**, and choose **Connect a database**. This needs the right **Connect databases for chats**, which Owners and Admins have.
3. Choose the kind, and enter where it is and how the account signs in. The connection is encrypted, and the certificate of the server is checked. A
   server with a certificate of your own needs the certificate of its authority in **Certificate authority**.
4. The connection is checked. It ends with **Only reading, proven**, or with the step that did not work.
5. Say what may be seen, and which columns are hidden. Until then nobody can ask it.

The check goes the whole way: is the server there, is its certificate right, does it take the account, what can the account read, and can it change
something? For the last one the platform looks at the rights of the account, and tries to make a table. Only a refusal is a proof. An account that can
change one table is refused, and the check says which table it is. The check is done again every day, and before the first question on each new connection to
the database the rights are looked at again.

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

Two things need a look of yours, and are closed until then. They are listed under **To look at**:

- **A view that is made of a table with a hidden column.** It can show the column under another name. Look at how it is made, and allow it or not. When
  somebody changes the view later, it is closed again.
- **A table whose hidden column is gone.** It can have another name now. Say which column it is.

Snowflake and Databricks do not say of what a computed column is made, and Databricks shows the definition of a view to its owner only. There, a view stays
closed until you allow it, and a column that is computed from a hidden one has to be hidden by its own name.

## The limits of a question

| Limit | At first | You can set |
|---|---|---|
| What one question may read | 10 GB | 1 MB to 100 TB |
| What one person may read in a day | 20 GB | 1 MB to 100 TB |
| How long the database works on one question | 60 seconds | 5 to 60 seconds |
| Rows of an answer | 1,000 | 1 to 10,000 |

Before a question is asked, the database says how much it would read, and nothing is read for that. A question that would read more than the limit is not
asked, and the chat says how much it would have been. BigQuery and Snowflake hold the limit themselves too. PostgreSQL, Redshift and SQL Server say it by the size of the
tables that the plan reads, so an index can make the true number smaller. A question whose size the database does not say is not asked, unless you allow it for the
connection.

The day begins at midnight UTC. Nobody has more than three questions to one connection at the same time.

Enter what your warehouse costs, for a terabyte or for an hour, and the record shows what each question cost.

## Who can ask

At first every Owner, Admin and Editor. A connection can be for some people only: for everybody else it is not there. An organisation with
[roles of its own](roles.md) gives the right **Ask databases in a chat** to whom it likes.

Personal and service tokens with the scope `data:read` read the connections and the names in them ([API tokens](api-tokens.md)). No token asks a database.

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
record is kept for 180 days. In the [audit log](audit-log.md) stand the connections, their changes, and each question without its statement.

## When something does not work

| What it says | What to do |
|---|---|
| The account can change something | Take the right away that the check names, then **Check now**. |
| The certificate is not trusted | Enter the certificate of the authority that signed it. |
| The database cannot be reached | It has to be open for the addresses of the platform. A database inside your network that is open to nobody cannot be asked yet. |
| The question would read more than the limit | Ask for fewer days or fewer columns, or raise the limit of the connection. |
| Nobody has shown yet that the account can only read | The last check failed. Open the connection to see its step. |

A warehouse that sleeps is waited for: up to a minute on top of the time of the question.
