# Databases of a company

An agent reads the databases of a company where they are, live, and changes nothing in them: PostgreSQL, SQL Server, Oracle, MySQL and MariaDB, the warehouses Snowflake, Databricks, BigQuery and Redshift, and MongoDB and DynamoDB, which keep documents. Salesforce, SAP, ServiceNow and Dynamics 365 are asked in the same way, and have [a page of their own](app-sources.md). This page says how an administrator prepares a database, what a package writes for a read, and what an agent gets. The code is in `packages/agent-runtime/src/connectors/sql`.

The rules that make this safe do not depend on a model:

- A read stands in the package: a table with its columns and conditions, or a query that a person wrote. A model chooses only values, and each value goes to the database beside the text of the query, never in it.
- Each read is a transaction that is taken back at its end. On PostgreSQL it is read-only, so the database itself refuses to write. SQL Server, MongoDB, DynamoDB and most warehouses have no such transaction, and on Oracle, MySQL, MariaDB and Redshift a statement such as `create table` or `truncate` ends it. There an account that can change anything is refused too, and so is a query with a word such as `delete` or `call`.
- The database ends a read after 5 seconds, a warehouse after the time that [its connection says](#warehouses). A read of an agent gives at most as many rows as the package says, and at most 4 MB. With the first row that is too much it ends, so a table with whole files in it does not fill the memory of the Runtime: read its other columns. A server that is no database and sends without an end is left at once, and the test of the connection says so.
- An account for which no rule of the database holds, such as a superuser, is refused.

| Database | Versions | How the account signs in | Rules about rows for a person |
| --- | --- | --- | --- |
| PostgreSQL | One that its makers still support | Password, or a certificate of its own | Yes |
| [SQL Server, Azure SQL](#prepare-a-sql-server-database) | 2016 or later | Password, or [without one](#sql-server-without-a-password): an identity of Microsoft Entra, or a Windows account with Kerberos | Yes |
| [Oracle](#prepare-an-oracle-database) | 19c or later | Password, with a wallet where the server asks for one | Yes |
| [MySQL, MariaDB](#prepare-a-mysql-or-mariadb-database) | MySQL 8.0 or later, MariaDB 10.6 or later | Password, or a certificate of its own | No |
| [Snowflake](#prepare-snowflake) | Snowflake keeps one version for all | A pair of keys, or OAuth | No |
| [Databricks](#prepare-databricks) | Databricks keeps one version for all | A service principal, with OAuth | No |
| [BigQuery](#prepare-bigquery) | Google keeps one version for all | The service account of the machine, without a key, or the key file of one | No |
| [Redshift](#prepare-redshift) | Amazon keeps the version, for a cluster and for Redshift Serverless | Password, or a role or an access key of AWS | No |
| [MongoDB](#prepare-mongodb), also Atlas | 4.4 or later | Password, or a certificate of its own | No |
| [DynamoDB](#prepare-dynamodb) | Amazon keeps one version for all | A role of AWS, without a key, or an access key | No |
| [Salesforce, SAP, ServiceNow, Dynamics 365](app-sources.md), with the part `app_sources` | Their makers keep one for all. SAP: OData 2 and 4 | An app with OAuth, a password (SAP, ServiceNow), or a certificate (Dynamics 365) | No |

The Runtime speaks to each of them by itself: no program of the maker is installed beside it. All but PostgreSQL and SQL Server are new, and so are the ways into SQL Server without a password. An area has them with the part `connections`, from the page [**New parts**](new-parts.md#turn-a-part-on-and-off) or with [`features: [connections]`](runtime.md#new-parts-of-an-area) in its settings. They were tried with servers in containers, the oldest of these versions and the newest one of December 2026: SQL Server 2017, 2019, 2022 and 2025 (there is no image of 2016), MySQL 8.0 and 9.7, MariaDB 10.6 and 12.3, MongoDB 4.4 and 8.3, and not in Atlas. Oracle was tried only with 23ai, because there is no free image of 19c. **Snowflake, Databricks, BigQuery and Redshift were tried with made-up services** that follow their documents and refuse what these say is refused, and not yet with an account there. **DynamoDB** was tried with the program that AWS gives to developers (3.3), behind a made-up service that checks the signatures and the rights as AWS describes them, and not yet with an account. The identities of **Microsoft Entra** come from a made-up service too, and a door before a real SQL Server looks at their tokens. The tickets of **Kerberos** come from a real one, that of MIT, and not from a Windows domain.

## Connect a database on a page

With `features: [connections, settings]` in the area, administrators connect a database themselves, without a change of the settings file and without a restart: **Connections**, **Add a connection**, then **Database** (`areas/<area>/connections/new-database`).

1. Make the account first. Each database has its part below, with the statements for an administrator of that database.
2. Choose the database. Each card says how an account can sign in there. The form asks for what is needed, and **More** has the rest, such as a port or the certificate of your own authority.
3. For a warehouse, look at **Limits of one question**: the seconds, the megabytes and the rows. The grey numbers hold when you write none ([Warehouses](#warehouses)).
4. Press **Test now**. The Runtime signs in, counts the tables that the account can read, and tries to make a table with a name of its own. The database has to refuse that. The page shows the answer to each of the five questions ([The test](connections.md#the-test)), so you know where to look when one is wrong. A warehouse that sleeps wakes up first, which takes up to a minute.
5. Press **Keep it** and write a reason. The button is there only after a test of exactly what stands in the form went well, and the Runtime holds to the same rule for every other program ([connections.md](connections.md#a-database-is-tested-before-it-is-kept)). Then agents can read there within five seconds.

**Check everything** on its page then asks the database step by step: its version, what the login may do, and, in a schema that you make with a script of the page, each type, 100,000 rows and the rows of one person ([Check everything](check-a-connection.md#from-the-page-of-a-database-an-index-a-model-or-a-check-of-texts)).

The [page of the connection](connections.md#the-page) (`…/connections/all/<name>`) shows the same fields. Another limit holds at once. Another machine, database or account, and another way to sign in, wait for a second administrator, and then somebody gives the secret of the new account.

- An address inside of your network is refused until whoever runs the Runtime names its host in `connectionHosts` of the area. The same holds for what the machine itself is: its service account (BigQuery), its role (Redshift, DynamoDB), its identity in Azure and its ticket of a Windows account (SQL Server). A page may use them only for a host that is named there, for BigQuery usually `bigquery.googleapis.com`.
- The key of a service account of Google is a whole file. Its address for tokens has to be one of Google, else the file is refused.
- Operators and auditors see where a connection leads and how it signs in, and never a secret. Builders see which there are.

## Prepare a PostgreSQL database

Make an account that can only read, and only what agents may see. A column that agents must not see is not granted:

```sql
create role agent_reader login password '…';
grant usage on schema sales to agent_reader;
grant select (order_no, buyer, amount, status) on sales.orders to agent_reader;
```

The connection is encrypted, and the certificate of the database is checked. A certificate of the company's own authority stands in the settings. The connection has the kind `sql` in the settings of an area ([runtime.md](runtime.md#settings)), with these `settings`:

```yaml
system: postgresql
host: db.internal.example.com
port: 5432                     # without it, 5432
database: sales
user: agent_reader
ca: |                          # only for a company's own certificate authority
  -----BEGIN CERTIFICATE-----
person_setting: app.person     # without it, nexgile.person
time_zone: Europe/Berlin       # the zone of times that are kept without one
at_once: 5                     # reads at the same time; the others wait
```

- The password is no part of the settings. It is read again for each read, so a changed one works at once.
- A read above `at_once` waits in line, for at most 15 seconds. After that it does not reach the database, and the message says `was not asked: 5 reads were open`.
- The next one in the line is a read of the run with the fewest open reads, and then whoever asked first. So a run that asks ten things at once keeps nobody waiting.
- Each copy of the Runtime has its own `at_once`. Does [Cowork](../cloud/data-connections.md#the-budget-of-a-source) ask the same database, that one counts for itself. The page **Sources** of the
  company map shows both numbers.
- `tls: off` is for a database on the same machine. Then nothing is encrypted, also not the password.
- The check of a connection tells an administrator when the account can change data, or when rules about rows do not hold for it.
- A database that is not kept in UTF-8, as older ones are (`LATIN1`, `WIN1252` and 25 others with one byte for each sign), is read as any other. Where a query asks whether something is equal to a text, is like it or has it in it, a letter that the database does
  not have is in none of its rows: `name = 'Łódź'` finds nothing in `LATIN1`, and `name <> 'Łódź'` all. Anywhere else, such as in `name < 'Łódź'` or in the name of a column of the answer, the database refuses it, and the message says so. The same holds for the keys and the
  questions of the [company map](questions-across.md). `SQL_ASCII` says nothing about the letters in it, and the check of the connection says what that means.

## Prepare a SQL Server database

SQL Server 2016 or later, or Azure SQL. This account signs in with a name and a password. The next part shows how to do [without one](#sql-server-without-a-password).

```sql
create login agent_reader with password = '…';
create user agent_reader for login agent_reader;
grant select on sales.orders (order_no, buyer, amount, status) to agent_reader;
```

The settings are the same, with `system: sqlserver`. Without `port` it is 1433.

- An account with `INSERT`, `UPDATE`, `DELETE`, `ALTER` or `CONTROL` on anything, one in `db_owner` or `db_datawriter`, and an administrator are refused with the right that is too much.
- A value for a table with columns finds only what is written with the same signs. With its usual settings SQL Server also takes "Ａ" (a wide letter) for "A". Whether capital letters matter is left to the database.
- With its usual settings SQL Server takes "Open", "open" and "open " for one value, so a check for `status in ('open', 'paid')` lets all three in. When a field of the output has choices, such a value is given as the choice writes it, and the answer says in how many rows. A rule for `open` holds for all of them then. The collation of the column decides: with `CS` or `BIN` in its name capital letters count, and "Open" is another value, so the read is refused. With `AI`, "fermé" is "ferme" too. A letter of another width is never taken for the plain one here.
- A column of a type that the company made itself (`create type dbo.Name from nvarchar(50)`) is a column of the type behind it. The account needs no right on the type.
- An account sees the checks of a table only with `grant view definition on object::sales.orders to agent_reader`. Without it a draft of the business map has no choices for its columns. It gives no right to change anything.
- In a query that a person wrote, the comparison is the server's own. For a `varchar` column write `where code = cast(:code as varchar(20))`, or its index is not used.
- A list is JSON in a query: `where order_no in (select value from openjson(:orderNos))`. On PostgreSQL it is `where order_no = any(:orderNos)`.

## SQL Server without a password

An identity of Microsoft Entra, or a Windows account, signs in to SQL Server and Azure SQL. No password of the database exists then: none stands in the settings, in the store of secrets or in the log. The area needs `features: [connections]`.

| `sign_in` | Who signs in | Fields beside `host` and `database` | The secret of the connection |
| --- | --- | --- | --- |
| `machine` | The managed identity of the machine in Azure on which the Runtime runs | `client_id`, only when the machine has several identities | None |
| `oauth` | A service principal with a client secret | `tenant` and `client_id` | The client secret. It goes to Microsoft Entra, never to the database |
| `certificate` | A service principal with a certificate | `tenant` and `client_id` | JSON: `{"certificate": "…", "certificate_password": "…"}`, with the certificate and its key as PEM, one below the other |
| `kerberos` | A Windows account, by a ticket that the machine of the Runtime has | `service_name`, only when the domain knows the database by another name | None |

```yaml
system: sqlserver
host: acme.database.windows.net
database: sales
sign_in: machine
```

**With Microsoft Entra**, an administrator of the database who signed in with Entra makes the user, by the name of the identity or of the application:

```sql
create user [nexgile-agents] from external provider;
grant select on sales.orders (order_no, buyer, amount, status) to [nexgile-agents];
```

- Microsoft Entra gives a token for about an hour. The Runtime keeps it in its memory only and asks for the next one before it ends, so no read waits for it. A connection that was opened with it is not used for a new read after its end.
- When the service that gives the tokens is away, reads go on with the token that is there. A read that needs a new one asks again until its own time is over, and then it says that nobody could sign in and that the database was not asked.
- A token opens the database for whoever has it, so it never travels on a connection that is not encrypted: `tls: off` is refused with these three ways.
- The databases of the clouds of Azure for the government of the USA (`….database.usgovcloudapi.net`) and in China (`….database.chinacloudapi.cn`) are known by their address. When such a database has an address of your own network, name the sign-in of its cloud, as in `sign_in_url: https://login.microsoftonline.us`.
- On your own servers, SQL Server 2022 or later knows Microsoft Entra. Its administrator [sets it up](https://learn.microsoft.com/sql/relational-databases/security/authentication-access/azure-ad-authentication-sql-server-setup-tutorial) first.

**With Kerberos**, an administrator of the domain makes an account for the agents, and one of the database lets it in:

```sql
create login [ACME\nexgile-agents] from windows;
create user [ACME\nexgile-agents] for login [ACME\nexgile-agents];
grant select on sales.orders (order_no, buyer, amount, status) to [ACME\nexgile-agents];
```

Whoever runs the Runtime gives the machine three things. The container image has the library of MIT Kerberos already (`libgssapi-krb5-2`).

1. The settings of the domain in `/etc/krb5.conf`, or in a file that `KRB5_CONFIG` names.
2. A file with the keys of the account (a keytab), which `KRB5_CLIENT_KTNAME` names in the environment of the Runtime. The library gets a ticket with it and renews it by itself. Only the account of the Runtime may read this file. Without one, a ticket from `kinit` works until it ends, and `KRB5CCNAME` says where it is.
3. A clock that is at most five minutes away from the one of the domain.

- The domain has to know the database as `MSSQLSvc/<host>:<port>`, with the `host` of the settings. An administrator of the domain writes this name with `setspn`. If it is another one, write that into `service_name`.
- A SQL Server whose "Extended Protection" is set to *Required* refuses this sign-in: the Runtime does not send what it asks for. *Off* and *Allowed* work.
- The older way of Windows accounts (NTLM) cannot be used: it needs the password of the account, and Microsoft [prefers Kerberos](https://learn.microsoft.com/windows-server/security/kerberos/ntlm-overview) too.

**The rows of one person** work in the same way with every one of these: the account of the connection asks, and the database gets the person of the run beside it ([Reads in the name of a person](#reads-in-the-name-of-a-person)). The account is one for all people, so a person needs no user of their own in the database.

When a sign-in fails, [the test](connections.md#the-test) names who said no. If Microsoft Entra or Kerberos gave nothing, the line about the certificate stays open, because the database was not asked.

## Prepare an Oracle database

```sql
create user agent_reader identified by "…";
grant create session to agent_reader;
grant select on SHOP.ORDERS to agent_reader;
```

```yaml
system: oracle
host: db.internal.example.com
port: 2484                     # without it, 2484, or 1521 with "tls: off"
database: ORDERS               # the name of the service, not the SID
user: agent_reader
ca: |                          # only for a company's own certificate authority
  -----BEGIN CERTIFICATE-----
```

- Without `tls: off` the connection is encrypted (TCPS), and the certificate has to be right and to name the host. The own encryption of Oracle on port 1521 ("native network encryption") cannot be used.
- An account with a right such as `INSERT` on one table or one of its columns, with a right for the whole database such as `CREATE TABLE`, one that owns a table, and an administrator are refused with the right that is too much. That also holds for what a role, or `PUBLIC`, may do. A right to run a procedure (`EXECUTE`) is a warning.
- **Names are in capitals.** Oracle keeps a name in capitals when nobody wrote it in quotes, so a read says `table: SHOP.ORDERS` and `columns: { orderNo: ORDER_NO }`. When only the capitals are wrong, the message says so. A query that a person wrote follows the rules of Oracle: `select order_no as "orderNo"`.
- A server that wants to see a certificate of each program (mutual TLS, as Oracle's own cloud does) needs `sign_in: wallet`. Then the secret of the connection is JSON: `{"wallet": "…", "wallet_password": "…", "password": "…"}`, and `wallet` is the text of the file `ewallet.pem`.
- For Oracle a text without a letter is no value at all. So the answer has `null` there, and `is: empty` finds both.
- A column of the type `DATE` has a time too. As a day (`format: date`) it is read when every row has midnight; otherwise write `trunc(PLACED_AT)` in a query.
- A list is JSON in a query: `where ORDER_NO in (select no from json_table(:orderNos, '$[*]' columns (no varchar2(100) path '$')))`.
- An older Oracle that is not kept in Unicode (`WE8MSWIN1252`, `WE8ISO8859P1`, …) is read as any other. It has every letter only in an `NVARCHAR2`, `NCHAR` or `NCLOB`: there a name such as `王伟` is found. In a `VARCHAR2` the database keeps "¿" for a letter that it
  does not have, and no question finds that row by the letter that was lost. A text in quotes in the query itself is read in the alphabet of the database, so give such a name as a value (`= :name`). The same holds for the keys and the questions of the [company map](questions-across.md).
- For a second after a table was made, or emptied, Oracle gives none of its rows to a transaction that only reads. The Runtime tries again for two and a half seconds.
- A rule about rows is a policy (`DBMS_RLS`). It asks for the person with `sys_context('USERENV', 'CLIENT_IDENTIFIER')`. An address of more than 64 bytes does not fit there, and such a read is refused. The account must not have the right `EXEMPT ACCESS POLICY`.

## Prepare a MySQL or MariaDB database

```sql
create user 'agent_reader'@'%' identified by '…' require ssl;
grant select on sales.orders to 'agent_reader'@'%';
```

The settings are those of PostgreSQL with `system: mysql` or `system: mariadb`, without `person_setting`. Without `port` it is 3306.

- An account that may do more than read is refused with the right that is too much, also when the right comes from a role. `FILE` is such a right, because it writes files of the server. `CREATE TEMPORARY TABLES` is none: nobody else sees them, and no query with `create` is run.
- With `sign_in: certificate` the account shows a certificate (`require x509` or `require subject '…'`). Then the secret of the connection is JSON: `{"certificate": "…", "certificate_password": "…", "password": "…"}`, and `certificate` holds the certificate and its key as PEM, one below the other. The two parts with a password are left out when there is none.
- A value for a table with columns finds only what is written with the same signs, as far as the collation of the column tells them apart. With a collation such as `utf8mb4_0900_ai_ci` "Open" and "open" are one value, as [on SQL Server](#prepare-a-sql-server-database), and "fermé" is "ferme" too. Tables in an older set of letters (`latin1`, `utf8mb3`) are asked in their own letters and their own order of them, so their index is used; a letter that such a table cannot hold is in none of its rows.
- MySQL and MariaDB have no rules about rows, so `person: row_rules` is refused. Name the column with the person, or write `:for_person` into the query.
- `tinyint(1)` and `bit(1)` can be yes and no, because `boolean` becomes the first one there.
- A `timestamp` is a moment and is given in UTC; a `datetime` has no zone and gets the one of the connection. The day `0000-00-00` is left out with a note, and to a [question](questions.md) it is an empty column.
- A list is JSON in a query: `where order_no in (select no from json_table(:orderNos, '$[*]' columns (no varchar(100) path '$')) as l)`.
- In a query `"…"` is a text, and a name with special signs stands in backticks.

## Warehouses

In a warehouse each question costs money. So a connection to one has limits that a package cannot lift, and that hold for each question of an agent, a check of the map and a draft:

```yaml
most_seconds: 20               # the warehouse ends a question after this time; at most 60
most_megabytes: 500            # what a question may read; for a warehouse that says it before
most_rows: 1000                # what a read may ask for; this one is there for every database
```

- **A question that would read more is not run.** The warehouse says how much it would read before it runs it, and the read is refused with `too_expensive` and both numbers: "Snowflake says that this question would read 5,000 MB, and the connection allows 500 MB for one question. It was not asked. Ask for fewer days or fewer columns, …" For a question of which the warehouse cannot say it, the time is the limit. Databricks and Redshift never say it, so a connection to them has no `most_megabytes`: there the size of the warehouse and the seconds are what a question can cost at the most.
- A question that nobody waits for any more, because a run was stopped, the time was over, or enough rows had come, is ended over there, and not only here.
- **A warehouse that sleeps wakes up first**, for at most a minute. This time does not count as the time of the question. When it needs longer, the call says so and is tried again, as after "too many calls".
- When the service is busy (429, 503), the Runtime waits as long as it is told to, or a little longer each time. When an answer is lost on the way, it looks for the question that it sent, and does not send a second one. Only Redshift gives an answer once.
- **Each question carries where it comes from**: the area, the agent and the number of the run, and no person and nothing of the case. So a bill, or a list of what was asked, can be taken apart by agent.
- The record of a run holds for each read what the warehouse said before, what was read, and the time. The Console shows it at the step: "Said before 1.3 MB · Read 900 B · Time 1.4 s".
- There are no rules about rows for a person that a connection could use, so `person: row_rules` is refused. Name the column with the person, or write `:for_person` into the query.
- An account that may change anything is refused with the right that is too much. The look at its rights is kept for 10 minutes, and the columns of a table for 5 minutes.
- Columns with groups and lists (such as `VARIANT`, `STRUCT`, `ARRAY` and `SUPER`) come as JSON.

## Prepare Snowflake

Give the agents a role, an account and a small warehouse of their own. Only then their questions wait for nobody, and what they cost stands alone on the bill:

```sql
create role NEXGILE_READER;
create warehouse NEXGILE_AGENTS warehouse_size = xsmall auto_suspend = 60 initially_suspended = true statement_timeout_in_seconds = 60;
grant usage on warehouse NEXGILE_AGENTS to role NEXGILE_READER;
grant usage on database SHOP to role NEXGILE_READER;
grant usage on schema SHOP.SALES to role NEXGILE_READER;
grant select on SHOP.SALES.ORDERS to role NEXGILE_READER;
create user NEXGILE_READER type = service default_role = NEXGILE_READER default_secondary_roles = () rsa_public_key = '…';
grant role NEXGILE_READER to user NEXGILE_READER;
```

```yaml
system: snowflake
host: acme-eu1.snowflakecomputing.com
warehouse: NEXGILE_AGENTS
database: SHOP
schema: SALES                  # without it, a table is looked for in PUBLIC
role: NEXGILE_READER           # without it, the usual role of the account
user: NEXGILE_READER
```

- The secret is the private key, as PEM: `openssl genrsa 2048 | openssl pkcs8 -topk8 -out key.p8` makes one that is locked with a password, and `openssl rsa -in key.p8 -pubout` gives the public one for the account. With a password the secret of the connection is JSON: `{"private_key": "…", "private_key_password": "…"}`. A password alone is not taken, because Snowflake takes none from a program any more.
- With `sign_in: oauth` the Runtime gets a token from the sign-in service of the company, with `token_url`, `client_id` and, if it needs one, `scope`, in place of `user`. The secret is the one of this program. Snowflake has to know the service (`create security integration … type = external_oauth`).
- When the address does not begin with the name of the account, as with a private line, write it as `account: ACME-EU1`.
- **Names are in capitals.** Snowflake keeps a name in capitals when nobody wrote it in quotes, so a read says `columns: { orderNo: ORDER_NO }`. A table is also found when the read writes it in small letters. A table in another database has three parts: `table: CRM.PUBLIC.CONTACTS`.
- With `default_secondary_roles = ('ALL')`, which is the usual setting of a new account, the rights of all its roles hold. Then all of them are looked at.
- A list is JSON in a query: `where ORDER_NO in (select value::varchar from table(flatten(parse_json(:orderNos))))`.
- What a question did read comes from the list of its questions, which can be some seconds late; then the record says "unknown".
- A query with a function that begins with `system$`, or with `->>`, is refused, because the first can change something and the second runs a second statement.

## Prepare Databricks

Make a service principal for the agents, with an OAuth secret, and a small SQL warehouse for them alone, for which it has the permission "Can use". Then let it read what it needs in the catalog, with its application ID as its name:

```sql
grant use catalog on catalog shop to `7f1c0f5e-…`;
grant use schema on schema shop.sales to `7f1c0f5e-…`;
grant select on table shop.sales.orders to `7f1c0f5e-…`;
```

```yaml
system: databricks
host: acme-eu1.cloud.databricks.com
warehouse_id: 4b9b953939869799   # as the page of the warehouse shows it
catalog: shop
schema: sales                    # without it, a table is looked for in "default"
client_id: 7f1c0f5e-…            # the application ID of the service principal
```

- The secret of the connection is the OAuth secret of the service principal. It ends on the day that Databricks says when somebody makes it, so put the new one into the connection before.
- `most_seconds` is between 5 and 50, because the call that sends a question waits for its answer, and Databricks lets no call wait for a shorter or a longer time. When it is over, Databricks ends the question itself, also when the Runtime is gone.
- Names have no capitals there. One with a space or a sign stands in backticks in a query, and a quote in a text has a backslash before it: `where owner = 'O\'Brien'`. A text that begins with `r'` and has a backslash before a quote is refused.
- A table in another catalog has three parts: `table: crm.public.contacts`.
- A list is JSON in a query: `where order_no in (select explode(from_json(:orderNos, 'array<string>')))`.
- Groups count: a right that a group of the service principal has is one of its own, and a right for a catalog or a schema holds for the tables in it.
- A query that calls another system (`http_request`, `remote_query`, `ai_query`) is refused, and so is one with `|>`.
- What a question did read comes from the list of its questions, where Databricks also shows the area, the agent and the run as tags.

## Prepare BigQuery

Make a service account for the agents that may ask questions in one project and read one data set. In the shell of the cloud, and then in BigQuery:

```sh
gcloud iam service-accounts create nexgile-reader --project acme-sales
gcloud projects add-iam-policy-binding acme-sales --member "serviceAccount:nexgile-reader@acme-sales.iam.gserviceaccount.com" --role roles/bigquery.jobUser
```

```sql
grant `roles/bigquery.dataViewer` on schema sales to "serviceAccount:nexgile-reader@acme-sales.iam.gserviceaccount.com";
```

```yaml
system: bigquery
project: acme-sales              # pays for the questions
dataset: sales                   # without it, each table is written with its data set
location: EU                     # where the data sets are; one connection asks in one place
```

- **Where the Runtime runs inside of Google's cloud, nothing is stored.** The machine, or the service account of Kubernetes, signs in with its own account, and the connection has no secret. Give the role to this account then.
- Elsewhere write `sign_in: key`. The secret is the key file of the service account as Google gives it, which is JSON. The address in it, `token_uri`, has to begin with `https://`.
- **BigQuery says before a question what it would read, and this costs nothing.** So each question is first made on paper only. The limit `most_megabytes` is sent with the question too, so BigQuery itself ends one that would read more after all, and puts nothing on the bill. For each table of a question it bills 10 MB at least.
- A right that is too much is looked for at one table of each data set, and at each table that a question reads. The test of a connection looks at up to 200 tables.
- With a role on single tables only, an agent reads them, but the Console and the business map cannot list them. The role "BigQuery Metadata Viewer" on the data set is enough for this.
- The names of data sets and tables look at capitals, and those of columns do not. A table in another project has three parts: `table: other-project.sales.orders`.
- **A value has a type.** A text is not compared with a column of numbers, so write the type of the value into the package as it is in the table, or `cast(:orderNo as int64)` into the query.
- A list in a query: `where order_no in unnest(:orderNos)`. A quote in a text has a backslash before it, and a name with a sign stands in backticks.
- A query that calls another system or a model (`external_query`, `ml.…`, `ai.…`) is refused, and so is one with `|>`.
- `ARRAY`, `STRUCT` and `JSON` come as JSON. An amount of a column such as `numeric(10, 2)` keeps its zeros at the end when the read names the table with its columns, and loses them in a query that a person wrote, because BigQuery sends 10.5 for 10.50.

## Prepare Redshift

Make a user for the agents that may read the tables of a schema and nothing else:

```sql
create user nexgile_reader password '…';
revoke create on schema public from public;
grant usage on schema sales to nexgile_reader;
grant select on all tables in schema sales to nexgile_reader;
```

```yaml
system: redshift
host: asks.abc123.eu-central-1.redshift.amazonaws.com
database: shop
schema: sales                    # without it, a table is looked for in the schemas of the account
user: nexgile_reader
```

- **In the schema `public` everybody may make tables** until somebody takes that away, as the second line does. It holds for every account of the database, so ask first who makes tables there. As long as an account has the right, it is refused.
- A right is for the tables that are there now. For those of later, run `grant select` again, or `alter default privileges in schema sales grant select on tables to nexgile_reader`.
- Groups and roles count: a right that one of them has is one of the account, also one for all tables of a schema or of the database (`grant insert for tables in schema …`).
- **Without a password**: with `sign_in: machine` AWS gives the Runtime a password for an hour, for the role that its machine has, and nothing is stored. With `sign_in: access_key` it does so for an access key, and the secret of the connection is `{"access_key_id": "…", "secret_access_key": "…"}`. The user in the database is the one of the role: `create user "IAMR:nexgile-agents" password disable`, with the same grants. The role needs one right in AWS: `redshift:GetClusterCredentialsWithIAM` for a cluster, or `redshift-serverless:GetCredentials` for a workgroup. For a role in another account of AWS, write `role` and `external_id`.
- The address says the region and the cluster or the workgroup. For another address, such as one of your own network, write `region` and `cluster` or `workgroup`.
- A password that is kept with SHA-256 does not work, because only the programs of Amazon can use it. `create user … password '…'`, without a word before it, keeps it in the usual way.
- Redshift says nothing about a question before it runs it, so a connection to it has no `most_megabytes`: the seconds are what a question can cost at the most. Redshift counts the time in the queue too. A workgroup of Redshift Serverless is paid for 60 seconds at least.
- **An answer that is lost on the way is not fetched again**, because it came over a line that is gone. The read then says `connection_lost`, and the question is not asked a second time by itself.
- Names lose their capitals there, also in quotes. The Runtime finds a table that was made with `enable_case_sensitive_identifier` too, when the read names it with its columns. A query that a person wrote is read as the account is set up.
- Blanks at the end of a text count for nothing when two texts are compared.
- A list in a query: `where order_no in (:orderNos)`. A quote in a text is written twice, and `\'` and `$$…$$` are refused. Where Redshift cannot tell the type of a value, write it: `:status::varchar`.
- `SUPER` comes as JSON. Tables of files (Spectrum) can be read in a query, and the Console and the business map do not list them.
- What a question did read comes from the list of its questions (`sys_query_history`), where the area, the agent and the run stand in `query_label`.

## Databases of documents

MongoDB and DynamoDB keep documents, and no tables with columns. A package reads them with the same call as a table: `table` is the collection or the table, and a column is a field.

```yaml
call:
  table: orders
  columns: { orderNo: order_no, city: ship_to.city, skus: positions.sku, items: positions }
  where:
    - { column: customer_no, is: equals, value: "${input.customerNo}" }
    - { column: ship_to.country, is: one_of, value: [DE, AT] }
  order: [{ column: placed_at, direction: down }]
  limit: 20
```

- **Only these words reach the database.** A package names fields, ways to compare, an order and a limit, and the Runtime makes the question out of them. There is no place for a filter of your own, a stage, an expression or a statement, so `$where`, `$function` and a write cannot be asked for. A name that begins with `$` is refused.
- A value is a value. When a model gives an object in place of one, the call is refused. A text that looks like an order, such as `{"$gt": ""}`, finds the documents in which exactly this text stands.
- **A field inside of another one** is written with a point: `ship_to.city`. Of a list of documents, `positions.sku` gives the list of what stands there in each of them, and `positions.0.sku` only the first. A condition for a list is true when one of its items fits.
- **Each document can have other fields than its neighbour.** Where one has no such field, the output has no value there. When no document of an answer has a field, a note says so, because perhaps its name is written wrong.
- The same field can hold a number in one document and a text in another. A number is found in both writings (`7`, `"7"`). A larger or a smaller one is only looked for among values of the same sort. In the output such a field is best a text.
- Every digit of a number is kept: 34 of them in MongoDB (`Decimal128`), and 38 in DynamoDB. Give such a field the type text, or `format: decimal` for an amount.
- `is_empty` finds documents without the field, with `null` in it, with a text without a letter (`""`), or with an empty list.
- Capital letters matter, also where the collection takes "open" and "Open" for the same.
- They take no query of your own. People can ask MongoDB [questions in plain language](questions.md#documents-of-mongodb), and DynamoDB not: [why](questions.md#why-dynamodb-takes-no-questions). What is in a database, with a first description of its collections and tables, an administrator sees [in the Console](questions.md#in-the-console). Neither of the two knows a person, so `person: row_rules` is refused. Name the field with the person: `person: { column: owner }`.

## Prepare MongoDB

MongoDB 4.4 or later, on your own servers or in Atlas. Make a user with the role `read` for one database:

```js
db.getSiblingDB("admin").createUser({ user: "nexgile_agents", pwd: "…", roles: [{ role: "read", db: "shop" }] })
```

In Atlas, an owner of the project adds a [database user](https://www.mongodb.com/docs/atlas/security-add-mongodb-users/) with a password and with the specific privilege `read` on this one database, and lets in the address of the Runtime.

```yaml
system: mongodb
host: shop.ab12c.mongodb.net
srv: true                      # the name of a cluster, as in an address that begins with mongodb+srv://
database: shop
user: nexgile_agents
auth_database: admin           # where the user was made; without it, admin
```

For one machine, `host` is its address and `srv` is left out. Without `port` it is 27017.

- With `replica_set: rs0` the Runtime finds the machine of the set that takes the writes, and stays with the set when another one takes over. Without it, only the machine at `host` is asked. When this one is a copy, each answer says that nobody knows how far it is behind.
- The machines that a set or a cluster names have to be in the domain of `host`, or be the same machine. Else the read is refused, so that no answer of a database leads the password elsewhere.
- With `sign_in: certificate` the certificate is the account (X.509). Its user is made in the database `$external`, with the subject of the certificate as its name. The secret of the connection is JSON: `{"certificate": "…", "certificate_password": "…"}`, with the certificate and its key as PEM, one below the other.
- **MongoDB checks rights only when somebody has turned that on** (`security.authorization: enabled`, or `--auth`; Atlas always does). A server without it lets every account change everything, so the test
  refuses the connection and says why.
- **MongoDB has no read that would hold back a write**, so an account that can change anything is refused, also in another database, with the right that is too much. The roles `readWrite`, `dbOwner` and `atlasAdmin` have such rights. A role of your own may have `find`, `listCollections`, `listIndexes`, `collStats` and what else only looks.
- To see only some collections, make a role of your own: `db.createRole({ role: "agents", privileges: [{ resource: { db: "shop", collection: "orders" }, actions: ["find", "listIndexes", "collStats"] }], roles: [] })`.
- A read without an index goes through the whole collection, and MongoDB ends it after 5 seconds. Make an index for what a read compares and sorts by.
- For [questions](questions.md#documents-of-mongodb), make an index for the day by which people ask, such as `placed_at`, and one for each field by which another collection finds these documents. The right `collStats` is
  needed to say what a question would read, and `read` has it.
- `begins_with` is for texts. For whole numbers and days it means what a person means: "49" finds 4900012, and "2027-07" finds the days of July.
- A `Date` is a moment, and comes in UTC. A day in a condition begins at midnight in the `time_zone` of the connection. An `ObjectId` and a `UUID` are texts in the output, and such a text finds them.
- A view is read like a collection. What the database keeps for itself (`system.…`) is not read.

## Prepare DynamoDB

DynamoDB finds documents by a key. Make a role in AWS for the agents, with this policy. A table and its indexes are two entries:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "dynamodb:ListTables", "Resource": "*" },
    { "Effect": "Allow",
      "Action": ["dynamodb:DescribeTable", "dynamodb:BatchGetItem", "dynamodb:Query", "dynamodb:Scan"],
      "Resource": ["arn:aws:dynamodb:eu-central-1:123456789012:table/orders", "arn:aws:dynamodb:eu-central-1:123456789012:table/orders/index/*"] }
  ]
}
```

```yaml
system: dynamodb
region: eu-central-1
sign_in: machine               # the role that the machine of the Runtime has in AWS; this one is usual
most_megabytes: 20             # what one read may go through; without it, 20
```

- **Without a key that somebody keeps**: with `sign_in: machine` the Runtime signs each question with the role of its own machine (EKS, ECS, EC2), and nothing is stored. On a page this works when whoever runs the Runtime has named the host in `connectionHosts`, such as `dynamodb.eu-central-1.amazonaws.com`. With `sign_in: access_key` the secret of the connection is `{"access_key_id": "…", "secret_access_key": "…"}`.
- For a role in another account of AWS, write `role`, and `external_id` when its owner gave you one. For a private endpoint, write its name into `host`, and the one of the service that gives the role into `sts_url`.
- **A read names a key.** It compares the first part of the key of the table, or of one of its indexes, with `equals` or `one_of`. The second part can be compared too, with `equals`, `one_of`, a range or `begins_with`. All other conditions are looked at by the Runtime in what the database gives for the key. The Runtime chooses the key itself: the one that fits closest. Its own key goes before an index.
- **A read without a key is refused**, with the keys that there are: "DynamoDB finds the documents of "orders" by a key, and this read names none. Compare with "equals" or "one_of": "order_no"; "customer_no", and then "placed_at" (index by_customer)." When it is right to go through the whole table, because it is a small one, the person who writes the package says so with `whole_table: true` in the call. A model cannot say it.
- **What a read may cost** is `most_megabytes` of the connection, also with a key and also for a whole table. A read that comes to this limit ends with `too_expensive`. It gives no part of an answer, because a part would look like all.
- `order` by the second part of the key comes from the database, and only so much is read as the `limit` needs. For any other order the Runtime reads everything that fits the key, and sorts it.
- A read by the key of the table, or by a local index, is up to date. **A global index and a whole table can be a moment behind**, and the answer says so. An index has no document that lacks one of its fields, and the answer says that too.
- An index that does not hold a field that the read wants costs more: the Runtime fetches these documents from the table.
- At most 1,000 keys can be asked for in one read.
- **AWS tells nobody their own rights, so the Runtime tries them** before the first read of a table, and then every ten minutes: it tries to write, to change and to delete a document that is not there, under a condition that no document can meet. AWS has to refuse each one. When one goes through, nothing has changed, and the account is refused with the right that is too much. You see these calls in CloudTrail when you log what happens to data.
- DynamoDB has no type for times. A time is the text that somebody wrote, so a range works when all of them are written alike, such as `2027-07-01T10:00:00Z`.
- Sets of texts and numbers come as lists. Bytes are left out with a note.
- When the table has no more reads for this second, the Runtime waits a little and asks again until the time of the read is over.

## A copy of the database, or a pooler in front of it

Many administrators give a program that only reads the address of a copy, so that it takes nothing from the main server, or of a pooler that shares a few connections among many programs. Both work, and nothing stands in the settings for it but the address.

**A copy**, such as a standby of PostgreSQL or a read-only copy of MySQL:

- Make the account on the main server. The copy gets it from there, as it gets the tables.
- Every answer says that the database is a copy. PostgreSQL says how many seconds it is behind. MySQL, MariaDB, SQL Server and Oracle do not say it to an account that can only read, so write what your administrators promise into the package, such as `behind: 10m`.
- A copy of PostgreSQL ends a read that is in the way of a change that it has to write. The Runtime asks again. When an agent hears often that "the database ended the read because of another one", set `max_standby_streaming_delay` on the copy above the time of your longest read, or `hot_standby_feedback = on`.
- SQL Server writes the next part of a copy by log shipping only while nobody is connected to it. Choose **Disconnect users in the database when restoring backups**: the Runtime signs in again by itself.
- Nobody can write there, so [the test of the connection](connections.md#the-test) says that the account can only read. Whether it could write on the main server, only a test there shows.

**A pooler**, such as PgBouncer, ProxySQL or the one of a cloud, often with another port (6432 on Azure):

- PgBouncer works with `pool_mode = session` and `transaction`. With `statement` it does not: a read is refused, and the message says what to change. The database of the Runtime itself needs a [connection of its own](database.md) all the same.
- The person in whose name a read is made, the time limit and everything else that a read sets hold for its own transaction alone, so nothing of it is left for the next program on the same connection.
- A pooler has a list of accounts of its own. When the account or a new password is missing there, the Runtime says that the database did not accept the account, also when the database itself knows it.
- When the pooler has no connection left, the read waits a little and is asked again. Then it says that the database takes no new connection at the moment.

This was tried with a standby of PostgreSQL 16, PgBouncer 1.22 and 1.26, a read-only copy of MySQL 9.7, ProxySQL 3.1, a standby of SQL Server 2022 by its backups, and Oracle 23 opened for reading alone.

## What a question may read

A [question in plain language](questions.md#how-a-question-runs) is a query that no person has looked at, so it has a limit that the reads of a package do not have. Before it runs, the database plans it,
and what it would read is compared with `most_megabytes` of the connection:

```yaml
system: postgresql             # also mysql, mariadb and mongodb, and the warehouses above
most_megabytes: 500            # without it, 500
```

- PostgreSQL, MySQL and MariaDB say how they would go through their tables, and the Runtime makes bytes of it with the sizes of these tables. It is what the planner expects and no
  measurement, and a table that `analyze` never saw is guessed. So the time holds beside it: the database ends a question after five seconds.
- MongoDB says whether it has an index for the first step of a question. With one, the documents that fit are counted, up to the limit. Without one it is the whole collection. The Runtime makes bytes
  of it with the size of the collection (`$collStats`). A view has no size, and there the time alone is the limit.
- SQL Server, Oracle, Redshift and Databricks have no such number, and there the time alone is the limit. DynamoDB takes no [questions in plain language](questions.md#why-dynamodb-takes-no-questions).
- A limit that is too small shows quickly: the answer is `too_expensive`, with both numbers. An index on the day of a large table makes most questions small, also [the newest 20 rows](questions.md#how-a-question-runs) of all.

## Reads in the name of a person

When an agent answers a person, it must see only what this person may see. The database decides this, not the model. A read says in the package how, and without it such a read is refused:

| In the call | What it means |
| --- | --- |
| `person: row_rules` | The database has rules about its rows. It gets the person as a setting for this one read. When no rule is active for the account, the read is refused |
| `person: { column: owner }` | The column that holds the person. Only rows with this person are given |
| `person: in_query` | The query names the person itself, as `:for_person` |

**The person is their email address**, as the sign-in service writes it, such as `mia@example.com`. The Runtime takes one only when the service says that it is verified, or when the settings have [`trustAddresses`](runtime.md#settings).

- When the address changes there, the next read after their next visit uses the new one.
- For somebody without an address, the read is refused with `no_address`, and the database is not asked.
- Whether capital letters matter is left to the database, as for every other value. When its column has them in another way, compare in a rule or a query: `lower(owner) = lower(:for_person)`.
- When your tables know people by a personnel number or a login, use `row_rules` or `in_query`, and get it from the address there: `where holder_no = (select no from hr.people where mail = :for_person)`.

A rule on PostgreSQL:

```sql
alter table sales.tickets enable row level security;
create policy own_tickets on sales.tickets for select to agent_reader
  using (owner = current_setting('app.person', true));
```

The setting is gone with the end of the read. The next read, of another person, begins without it.

A view reads its tables with the rights of its owner, for whom the rules about rows often do not hold. Make it with `security_invoker = true` (PostgreSQL 15 or later), or let the view itself compare with `current_setting('app.person', true)`. A read with `row_rules` of another view, of a materialized view or of a table without an active rule is refused. In a query, one table with an active rule is enough, because a table of countries needs none: who writes the query looks at the others.

A rule on SQL Server. The account needs `view definition` on the policy, so that the Runtime can see that it is there and active:

```sql
create function rules.own(@owner varchar(100)) returns table with schemabinding as
  return select 1 as is_own where @owner = cast(session_context(N'app.person') as varchar(100));
create security policy rules.tickets add filter predicate rules.own(owner) on sales.tickets with (state = on);
grant view definition on object::rules.tickets to agent_reader;
```

SQL Server compares in its own way in a rule or a query, and can take a letter for a similar one. So a person whose name has other signs than those of English gets such a read refused. With `person: { column: owner }` it works for every name.

## What the database hides from the login

A database can hide something from a login, and its answer does not say so. A **rule for rows** lets only some of them through, so a sum is the sum of those. A **mask** puts something else in the place of
a value: the sum of hidden amounts is a plain 0 on SQL Server and Oracle, and their newest day is one of the year 1900 or 2001. The Runtime therefore asks the database what it hides before an agent uses
a table, and [the check of the business map](map-checks.md) and [a draft](questions.md#draft-from-the-database) say it too. Questions in Cowork and over the company map
[say the same](../cloud/data-rows.md#what-the-database-itself-hides-from-the-connection).

- **Rows are missing:** the question is answered, and the agent is told of which table only some rows count, and says so. The rules are the decision of whoever looks after the database.
- **A value is hidden:** nobody gets a number or a group that is made of it, and no hidden number or day is shown. The question is refused with the name of the column (`bad_query`, or `values_hidden` when the database says it only
  after the question). A hidden text such as `j***@acme.test` may be shown, and the agent says that it is hidden. SQL Server and Oracle still choose rows by the real value, so a condition on it works there.
- **The login may see everything**, by `UNMASK`, `EXEMPT REDACTION POLICY` or `BYPASSRLS`: nothing is hidden, and nothing is said.

To let agents use such a column, give the login the right to see it. Otherwise say `agents_may: never` for it in the business map, which a draft does by itself. Each system tells another part of it:

| System | Rules for rows | Masks |
| --- | --- | --- |
| PostgreSQL | Said, also behind a view. A rule that lets everything through does not count | It has none of its own. A view that puts `'xxxx'` in a column is a column with this text |
| SQL Server | Said, also behind a view whose tables the login may see. A table of up to 100,000 rows is counted, so a rule that hides nothing from this login is not said. A table without any statistics says nothing. 2016, 2017 and 2019 tell an ordinary login nothing of such a rule, so there the rows that it can count are held against those that the table has: up to 2,000,000 rows for the tables of a question, up to 100,000 with a check of many, and not for a table with a clustered columnstore index. With `view definition` on the policy every version says it | Said, also behind a view |
| Oracle | Said, also behind views | Said, also behind a view, by how 1,000 rows are counted |
| Snowflake | It tells an ordinary login nothing | It names the mask of a column, and not whether this role gets the real value. The agent then says that it can be hidden. A mask that a tag brings is not named |
| Databricks | Said, when a filter stands at the table itself | As Snowflake. A mask or a filter of a policy for a whole catalogue is not named |
| BigQuery | Said after each question | Said after each question, and then an answer that is made of it is not given |
| Redshift | Said, also behind a view | It tells an ordinary login nothing |
| MySQL, MariaDB, MongoDB, DynamoDB | They have neither. A view can do the same, and then the table that agents ask is the view | |

Where the table says "nothing", look yourself once: ask for a few rows with the login of the connection, and hold them against what you know. A fixed read of a package gives what the database
gives, also a hidden value, and only BigQuery says so then. PostgreSQL, SQL Server and Oracle were tried as real servers. The four warehouses were tried as made-up ones that follow their documentation.

## The newest rows of a large table

A read such as "the newest 50 tickets" (`order: [{ column: created_at, direction: down }]`, `limit: 50`) is there in a few thousandths of a second when the table has an index on this column. Without
one the database sorts the whole table, and after five seconds it ends the read. The same index helps a [question in plain language](questions.md#how-a-question-runs).

Rows with nothing in this column stand at the end of an answer, in both directions. An index has them where its system puts them, so this is what each one needs:

| System | The newest first (`down`) | The oldest first (`up`) |
| --- | --- | --- |
| PostgreSQL | An index on the column. Are there fewer rows than the read asks for, it is asked once more with the empty ones | An index on the column |
| SQL Server, MySQL, MariaDB | An index on the column | An index, and the column is `not null` or the read has a condition on it |
| Oracle | An index, and the column is `not null` or the read has a condition on it | The same |

A condition on the column is one such as `{ column: created_at, is: at_least, value: 2027-01-01 }`. It leaves out the empty rows, so nobody has to look for them.

## Times

`time_zone` is the zone of times that the database keeps without one, and of a day in a condition: `at_least: 2027-07-01` begins at midnight there. A condition with a time and a zone, such as `2027-07-01T10:00:00Z`, is compared as this moment, whatever the column keeps. A column with days takes only days.

In a query that a person wrote, the database reads the text of a time itself, and drops its zone when the column has none. Write `:since::timestamptz at time zone 'Europe/Berlin'` on PostgreSQL, and `cast(cast(:since as datetimeoffset) at time zone 'W. Europe Standard Time' as datetime2)` on SQL Server.

The old type `datetime` of SQL Server counts in steps of a 300th of a second and shows them as .000, .003 and .007. A condition compares with what is shown, so a time that a read gave is found again, and "more" than the last one gives no row twice. In a query of your own, write `as datetime` in place of `as datetime2` for such a column: beside the finer type, .003 is .0033333 there.

## Try a connection and a read

```yaml
# warehouse.yaml
settings:
  system: postgresql
  host: db.internal.example.com
  database: sales
  user: agent_reader
password: { env: WAREHOUSE_PASSWORD }     # or { file: /run/secrets/warehouse }
```

```sh
bun run apps/agent-runtime/src/main.ts try-read --connection warehouse.yaml
bun run apps/agent-runtime/src/main.ts try-read --connection warehouse.yaml --read shop/ontology/reads/order.yaml --input '{"orderId":"A-1"}'
bun run apps/agent-runtime/src/main.ts try-read --connection warehouse.yaml --read shop/ontology/reads/my-tickets.yaml --for mia@example.com
```

The first one tests the connection. Each question has a line of its own, so that you know where to look:

```text
Connected: PostgreSQL 16.4.
yes The server answers in 3 ms.
yes The certificate is right.
yes The server takes the account.
yes It can read 14 tables and views.
yes It can only read. The server refused to make a table.
```

For the last one the test tries to make a table with a name of its own, `nexgile_write_test_…`. The database has to refuse it. When it does not, the table is taken away at once, and the test says which right is too much and how to make a better account. With `features: [connections]` in the area, an operator or an administrator asks the running program for [the same test](connections.md#the-test).

The others read the way an agent reads, and print the rows as JSON, with the time and the notes behind them. For a [warehouse](#warehouses) a line more says what the question took: `Said before: 1,310,720 bytes. Read: 917,504 bytes. Time: 1.4 s.` The command ends with 1 when the database refuses something, and with 2 when a file or an argument is wrong.

## What an agent gets

- Every field of the output comes from a column. One that is missing in `columns` is never there, and a required one makes every answer fail. A read with a `limit` above the `maxItems` of its output is refused on the first day with more rows. The [check of the package](checks.md) says all three.
- When there are more rows than the `limit`, the answer is the first part. A note says so to an agent and in the record, but a rule or a sum of a workflow does not read notes. For whatever is only right with all rows, such as a sum or "is it there already?", write `needs_all: true` beside `call`: then the read is refused (`not_all`) when there is more, and nothing goes on with a part. It holds for the lists of a [ready connection](ready-connections.md) and for the files of a folder too.
- Each answer has the time when it was read.
- Amounts and numbers with a point are texts with every digit, such as `"5000.01"`. Whole numbers are numbers as long as JSON holds them exactly.
- A number of four bytes (`real`, `float` in MySQL and Databricks, `BINARY_FLOAT` in Oracle) holds only seven digits. An agent reads it as the number that somebody wrote, `17.1` and not
  `17.1000003815`, and a question adds it up and looks for it in the same way. With more than seven digits the column itself has lost the rest, so money belongs into an exact type.
- An amount (`format: decimal`) has at most six digits behind the point. An exact number with more of them, such as a coordinate, is never rounded: leave the format out, and the field is a text with every digit, or round it in a query. A column with measured numbers (`double precision`, `real`, `float`) is never exact. There the amount is rounded to six digits, and a note says so.
- Yes and no (`type: boolean`) come only from a column with yes and no. What means yes in a column of numbers or texts (`1`, `Y`, `X`), only you know: write it into a query, such as `select active = 1 as active` on PostgreSQL and MySQL, and `cast(case when active = 1 then 1 else 0 end as bit)` on SQL Server. On Oracle a column of the type `NUMBER(1)` can also be yes and no, because it had no other type for them before 23ai.
- A time of day is not dropped: a day (`format: date`) comes from a column with days, or from one without a zone that has midnight in every row. For any other time write a query, which says in which zone the day is: `(placed_at at time zone 'Europe/Berlin')::date`.
- A column with JSON is what the output names: a group or a list with its fields, or, for `type: string`, the JSON as the database writes it.
- A list of PostgreSQL is a list, also of choices (an enum) and of other types that somebody made. If it can hold empty places, say `nullable: true` for its items.
- Times have a zone. The database keeps some without one: then the zone of the connection is taken, and an hour that comes twice in a year is said in a note.
- What JSON cannot hold, such as `NaN`, `infinity` or a file, is left out with a note, and so is 24:00 where the output wants a time. It never becomes a zero.
- No rows is an answer ("nothing was found") and no mistake. A read of one row then gives no value, and a workflow asks for that with [`is_missing`](expressions.md#a-value-that-is-missing): `is_missing(${steps.order.output})`. The check of the package warns where nobody asked.
- A database that is a copy says how far it is behind, when it knows it. For other copies the package says it with `behind: 10m`.

A mistake never holds a value from the database or a password. A table that has a new name is `no_table` with the name that was asked for.

## The look at the tables themselves

Entries of the business map rest on tables, columns and queries. Once a day the Runtime asks the database whether they are still as they were ([map-watch.md](map-watch.md)). It does so with the account of the connection, over one of its connections, and reads only the catalogue: which tables there are, and the columns of those that an entry needs. For a query that a person wrote, the database says which columns would come out, and does not run it.

At the first look it already says when a read can never make its output of a column: a day of a time with a zone, a text of yes and no, yes and no of a number, a list of a single value. Such a read fails at every row with a value, so its entry is stopped until the read is repaired. What nobody can know before is not said: a text can hold a number, and in one row it does not.

The name of a table leads the look to the same table as the read: without a schema, to the first one that the account finds. So another name for a table (a synonym), a part of a partitioned table and the table with the old rows of another one can be read and are watched. Of a table in another database of the same SQL Server nobody can tell whether it is as it was, and an operator reads that.

A database of documents has no catalogue of its fields, so there the Runtime looks at up to 1,000 documents, the oldest and the newest ones of a collection of MongoDB, or some of a table of DynamoDB, and at the rule for documents that MongoDB can have (`$jsonSchema`). A field that none of them has any more can still be in another one, so the owner of the entry is asked, and the entry goes on. It is stopped when the collection or the table is gone.

When a grant is taken away on PostgreSQL, the Runtime sees that the table is still there, and an operator reads that nobody can tell whether its entries are right. The others hide a table that the account may not read, so there it counts as gone, and its entries are stopped.
