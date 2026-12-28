# Exporting the definitions of a database

For the administrator of a database whose program code (procedures, functions, packages, triggers, views) or whose
definitions (tables, checks, defaults) are not in a repository. One script writes them to one text file. Nexgile reads
that file as code: agents then find the rule that stands in a trigger, and name it as evidence.

The scripts are in [`scripts/db-export/`](../../scripts/db-export/). Each is plain SQL with a head that says what it
does. Read it before you run it.

| Database | Script | Runs with | Version |
|---|---|---|---|
| Oracle Database | [`oracle.sql`](../../scripts/db-export/oracle.sql) | SQL\*Plus | 11.2 or later |
| SQL Server, Azure SQL | [`sqlserver.sql`](../../scripts/db-export/sqlserver.sql) | sqlcmd | 2012 or later |
| PostgreSQL | [`postgresql.sql`](../../scripts/db-export/postgresql.sql) | psql | 11 or later |
| Db2 for Linux, UNIX and Windows | [`db2.sql`](../../scripts/db-export/db2.sql) | the Db2 command line processor | 10.5 or later |
| MySQL | [`mysql.sql`](../../scripts/db-export/mysql.sql) | mysql | 5.7 or later |

The versions that a test ran on are [below](#how-it-is-tested); the others follow from the vendor's documentation of the
views that the script reads.

## What a script does, and what it never does

- **It reads the catalogue only**: the database's own tables about tables. No statement reads a row of your tables, so
  no data of a customer can be in the file. `grep -i "from " <script>` lists everything it reads.
- **It changes nothing.** Oracle, PostgreSQL and MySQL run it in a read-only transaction. SQL Server and Db2 have no
  such transaction, so there the login must be one that cannot write; the rights below are enough and give none.
- **It installs nothing** and needs nothing but the vendor's command line tool.
- **It sends nothing.** The result is a file on your machine. You decide who gets it.

Written down are tables with their columns, types, defaults, keys, checks, indexes and comments, views, materialized
views, procedures, functions, packages, triggers, types, sequences, synonyms, scheduled jobs and the *names* of linked
databases.

Left out on purpose: where a sequence stands, the bounds of partitions (they are values), statistics, storage settings,
users and their rights, and the address, login and password of a linked database. A default, a check or the text of a
procedure can hold a value that someone wrote there, also a password. When the file is imported, Nexgile hides what looks
like a secret and lists the places; look for such values yourself if they must not leave your network.

## Before you start: the rights

Make a login for the export and give it these rights. None of them lets it read or change a row, except where this is
said.

### Oracle

```sql
create user nexgile_export identified by "<password>";
grant create session, select_catalog_role to nexgile_export;
```

Without `SELECT_CATALOG_ROLE` Oracle shows a login only what it owns or may use, and of a package only its head. The
script then writes that and says so in the file. An owner can export its own schema without the role.

### SQL Server

```sql
create login nexgile_export with password = '<password>';
use <database>;
create user nexgile_export for login nexgile_export;
grant view definition to nexgile_export;
```

For the scheduled jobs of SQL Server Agent also, in `msdb`:

```sql
use msdb;
create user nexgile_export for login nexgile_export;
grant select on dbo.sysjobs to nexgile_export;
grant select on dbo.sysjobsteps to nexgile_export;
```

### PostgreSQL

Any login that may connect: PostgreSQL lets everyone read its catalogue. If someone took that away from `public`, the
kind that cannot be read is named in the file. Jobs of the extension `pg_cron` are written when it is installed and the
login may read `cron.job`.

The script reads the views a hundred at a time, because PostgreSQL locks the tables of a view while it writes the view down
(with the weakest lock, which stops no reading and no writing) and has room for some thousands of locks only. A table that
somebody holds for more than ten seconds, for example while it is altered, costs the views of its hundred: the file has the
others and says why these are missing. Run the script again then.

### Db2

```sql
grant connect on database to user nexgile_export;
```

Every login may read the `SYSCAT` views and use the module `SYSIBMADM.DBMS_OUTPUT`, unless the database was made with
`RESTRICTIVE`. Then grant `SELECT` on the `SYSCAT` views and on `SYSIBM.SYSMODULES`, and `EXECUTE` on the module.

### MySQL

```sql
create user nexgile_export identified by '<password>';
grant references, show view, trigger, event on <database>.* to nexgile_export;
grant show_routine on *.* to nexgile_export;      -- 8.0.20 or later
```

- MySQL shows the text of a view only to a login that also has `SELECT` on that view, and the names of linked servers
  only to one with `SELECT` on `mysql.servers`. Grant them (`grant select on <database>.<view> to …`) or leave them out:
  the view is then listed as not readable. A login with `SELECT` on a view can read the rows it shows; the script does not.
- Before 8.0.20 there is no `SHOW_ROUTINE`: run the script as the user that made the procedures, or grant
  `SELECT ON mysql.proc`.

## Running it

Run it from a folder where the login of your computer may write. With no other setting the result is
`nexgile-export.txt` in that folder.

```sh
# Oracle (Windows: set NLS_LANG=.AL32UTF8 on a line of its own first)
NLS_LANG=.AL32UTF8 sqlplus -S -L nexgile_export@//<host>:1521/<service> @oracle.sql

# SQL Server (-E instead of -U for a Windows sign-in)
sqlcmd -S <server> -d <database> -U nexgile_export -i sqlserver.sql -f 65001

# PostgreSQL
psql -X -h <host> -U nexgile_export -d <database> -f postgresql.sql

# Db2 (Windows: in the Db2 command window, db2cmd)
db2 connect to <database> user nexgile_export
db2 +c -tf db2.sql > nexgile-export.txt

# MySQL (Windows: in the Command Prompt; PowerShell does not know "<")
mysql --batch --raw --skip-column-names --default-character-set=utf8mb4 -h <host> -u nexgile_export -p <database> < mysql.sql > nexgile-export.txt
```

Some schemas only:

| Database | How |
|---|---|
| Oracle | `@oracle.sql SALES,HR` |
| SQL Server | the line `:setvar schemas ""` at the top: `:setvar schemas "sales,hr"` |
| PostgreSQL | `-v schemas=sales,hr` |
| Db2 | the line `set current path = system path;` at the top: `set current path = system path, SALES, HR;` |
| MySQL | a script always reads the one database that you name |

Names count as the catalogue has them: in Oracle and Db2 mostly in capitals. The schemas of the database itself (`SYS`,
`pg_catalog`, `sys` …) are never written.

Twenty thousand objects took 3 seconds in PostgreSQL 17 and 23 seconds in MySQL 8.4 on a small machine. For the
other three no number stands here, because their terms of use do not let us publish one.

## Reading the result

The file is text in UTF-8. Open it with any editor before you hand it on.

```text
@@ {"format":"nexgile-db-export","version":1,"database":"oracle","server":"19.0.0.0.0","name":"SHOP","time":"2026-12-22T10:00:00Z"}
@@ {"kind":"trigger","schema":"SALES","name":"CHECK_CREDIT","on":"ORDERS"}
|create or replace trigger check_credit before insert on orders for each row
|begin
|  …
@@ {"kind":"procedure","schema":"SALES","name":"SECRET","unreadable":"wrapped"}
@@ {"end":true,"counts":{"table":12,"trigger":1,"procedure":1},"inside":{"column":80,"key":14,"check":3,"index":9}}
```

- `@@` starts a record: the first one says where the file is from, each other one names the object whose text follows.
- `|` is a line of the object's text, `+` the rest of a line that the tool could not print at once.
- `"unreadable"` names a routine whose text the database does not give: SQL Server's `WITH ENCRYPTION`, Oracle's and
  Db2's `wrap`, a program of an assembly. It is listed, its text is not there.
- `"missing"` names a right that the login does not have, and what is not in the file because of it. The rest is there.
  In a Db2 export, Db2's own message `SQL0551N` says the same.
- The last record has the number of objects of each kind that the catalogue counts. The import compares it with what is
  in the file and lists each kind of which the numbers are not the same. A file without the last record was cut off and is
  refused.

Run it twice and the two files are the same, byte for byte, except for `time` in the first line, as long as nobody
changed a definition. So `diff` shows what changed.

### Why one file, and not one for each object

A script of SQL cannot make folders, and a name such as `Größe/Länge` is no file name on every system. So the script
writes one file, and the import makes one file of each object, in folders by schema and kind, with a `manifest.json`:

```text
SALES/tables/ORDERS.sql
SALES/triggers/CHECK_CREDIT.sql
_database/linked-databases/OLDSHOP.sql
manifest.json
```

What a system refuses in a file name becomes `_`, with a short sign of the whole name behind it
(`Odd _Näme~f828cc68.sql`), so two names never share a file. The reader is
[`packages/shared/src/db-export/`](../../packages/shared/src/db-export/).

## Import it

**Settings → Repositories → Database definitions** of a project, for its Admins and Owners. Choose the script's file, or that
one file in a `.zip` or `.gz` archive: up to 128 MB as sent, and up to 128 MB of text once unpacked. The platform reads it in
the background and says what became of it. A project holds up to 10 databases.

An import is a **repository of the project** with the name `database/<name>`, and everything that works with a repository's
code works with it: the code index and search, the code graph, links from a document
(`#[[file:database/shop//sales/triggers/no_weekend.sql]]`), a rule's [evidence](../specs/rule-evidence.md), and the code
coverage. So an agent that looks for a rule finds the one that stands only in a trigger and names its file and lines. A link
to such a file opens it in the web app, at the version and the lines it names.

- **Read only.** A runner gets the files as a Git repository and cannot push to it: a push is refused with the reason. An
  import cannot be exported to, watched for pull requests, chosen for an automation or disconnected; it is deleted.
- **While a file is on its way**, the page says whether it is still being sent or already being read. Once all of it has arrived
  you can leave the page.
- **What was not taken** says why: no file of the script, its end is missing, a damaged line, an archive with more than the
  one file, too much text. The version before stays as it is. A line is also damaged when an editor or a mail program broke
  it in two: send the file as a .zip file, or run the script again.
- **Hidden values.** What looks like a password, a key or a token is replaced before anything is stored, in every file, and
  the version lists the places. The uploaded file itself is deleted once it was read. Text that a rule does not recognise as
  a secret stays: look for such values yourself.
- **Not readable** lists the routines whose text the database keeps encrypted, and what the login had no right to.
- **A newer export** of the same database, with **Import a newer export**, is a new version. The page lists what is new, what
  changed and what is gone, and shows the changed lines of a file. Links are checked against the new version as
  after a push, and [evidence follows its lines](../specs/rule-evidence.md#after-a-push). A file of another kind of database is
  refused.
- **Delete** removes the files, all versions, the uploads, the comparison and, on the runners, the copy and its index. Links and
  evidence that name it stay in the documents and are marked as missing.

`.gitattributes`, `README.md` and `manifest.json` of an import are the import's own. They keep every schema in the index and
the coverage, also one whose name reads like a folder of copied libraries (`dist`, `vendor`), and are not counted themselves.

### What differs from the repository

The project's page **Designs** lists, for each imported database, the procedures, functions, packages and triggers that

- **differ** from the SQL file of the project's other repositories that creates them, with both places,
- are **only in the database**, and
- **cannot be compared**, because the database keeps their text encrypted.

Spaces, line ends, comments before the head and upper or lower case outside of quotes are no difference; a comment inside the
body is one, and so is every letter inside quotes. A routine is known by its kind, its schema (or none, where the file does
not write it) and its name, and by its arguments where a database allows several of one name.

It is compared after each version, a minute after a push to one of those repositories, after one was connected or
disconnected, and with **Compare again**. The list says which commit of which repository was read. At most 2,000 SQL files of
2 MB each are read of a repository; when there are more, or some could not be read, the list says that too, because a routine
in them would look as if it were only in the database. A repository whose Git host does not answer is asked again for about five
minutes; then the others are compared without it, and the list names it. When no host answers, the lists of before stay.

Everyone who reads the project sees all of this; Admins and Owners import and delete. While the kill switch
[`specs.code_imports`](../runbooks/kill-switches.md#specscode_imports) is off, nothing new is imported or compared and no runner
fetches an import. The limits are in [limits.md](limits.md).

## How it is tested

`bun run test:db-export` starts each database in a container, makes a made-up shop in it
([`schemas/`](../../scripts/db-export/__tests__/schemas/)) and runs the script as the login above: every object is there
once and the counts agree, the marked rows are nowhere, names with quotes, lines and letters of other scripts are right,
an encrypted routine is listed, a second run writes the same bytes, a missing right is named, and nothing can be written.
It needs Docker and runs in a workflow of its own ([`db-export.yml`](../ci.md)).

| Database | Image | Terms |
|---|---|---|
| PostgreSQL 17 and 11 | `postgres` | PostgreSQL licence |
| MySQL 8.4 (5.7 once by hand, December 2026) | `mysql` | GPL 2.0 |
| SQL Server 2022 Express | `mcr.microsoft.com/mssql/server` | [Microsoft's terms](https://microsoft.com/en-us/Useterms/Retail/SQLServer2022/SQLServer2022DeveloperExpressEvaluation/Useterms_Retail_SQLServer2022_SQLServer2022DeveloperExpressEvaluation_English.htm): Express may be installed in any number of copies; no benchmark may be published |
| Oracle Database 23 Free | `gvenzl/oracle-free` | [Oracle Free Use Terms](https://www.oracle.com/tr/downloads/licenses/oracle-free-license.html): developing, testing, prototyping and demonstrating inside the company |
| Db2 12.1 Community Edition | `icr.io/db2_community/db2` | [IBM's terms](https://www.ibm.com/support/knowledgecenter/SSEPGG_11.5.0/com.ibm.db2.luw.licensing.doc/doc/c0058536.html): free of charge, up to 4 cores and 16 GB |

No image is a part of the product or handed on with it. Not tested: a server of the oldest versions of Oracle, SQL
Server and Db2, Azure SQL, and the tools on Windows.
