# What uses a table or a routine

Before you change a table, or trust what a document says about it, you want to know every program that writes it, also the
one in a folder that nobody named (DBR-4). **Uses in the code** answers that for a table, a column, a file, a program or a
routine of a project's connected repository. The answer comes from the
[code graph](../cloud/code-graph.md#uses-for-people) of the project's agent, which it makes from the default branch.

Everyone with a role on the project may ask, a Viewer too. A [guest](guests.md) may not, nor may somebody a document is only shared
with: they see no code.

## The Uses page

Open **Design** and press **Look up uses**, or go to `/o/<organisation>/specs/<KEY>/uses`.

1. Choose the repository, when the project has several.
2. Type the **name**: `employees`, `hr.employees`, `PAYROLL`, `payroll_api.raise_salary`, or the path of a file. SQL, PL/SQL
   and COBOL do not tell capitals from small letters, and neither does the search when the code has one spelling only.
   A **topic or queue** that services send messages through goes by its name too (`orders`): the page lists who sends to it and
   who receives from it, also when they are written in different languages.
3. When several things have the name, the page asks **which one** and shows of each what it is, where it is declared and how
   often it is used. When nothing has it, the page offers the names close to it.

A **data file** of batch jobs is found by its data set name (`PROD.LEDGER.KSDS`) and by the DD card that the jobs give it to their
programs with (`LEDGER`); a file of online programs by the name in their `EXEC CICS`. It is one thing, however many jobs and
programs name it.

A **copy member** goes by its name, `LGPOLICY` for the file `lgpolicy.cpy`, and so does any other file whose name without its ending
is typed, when nothing else has that name.

The answer lists each piece of code with its file and line, which opens it on GitHub, on GitLab, or here for an
[imported database](../cloud/database-export.md#import-it). It is grouped by how the code uses the thing, then by folder:

| For a table | For a routine | Then, through other code |
| --- | --- | --- |
| Changes this table | Calls this routine | Changes something that uses it |
| Reads this table | Names it in another way | Calls code that uses it |
| Names it in another way (a view, a type) | | Runs code that uses it, such as a job's step |

A DD card does not say who changes a file: a program that gets it with `DISP=SHR` may rewrite it. So a COBOL program is asked: its
`SELECT … ASSIGN TO` and its `OPEN` say whether it reads the file or writes it, and the program is listed beside the step that runs
it, also when another program calls it. `REPRO` of `IDCAMS`, the sort and the usual copy programs are known too. For any other
program the `DISP` counts.

A class that stands for a table uses it, although no SQL names the table: `[Table("orders")]` of C#, `@Table(name = "orders")` of
Java and Kotlin, `@TableName("orders")` of MyBatis-Plus, `@Entity('orders')` of TypeScript, `__tablename__` and `db_table` of
Python. A class with `@Entity` of Java or Kotlin whose mark names no table stands for the one that Hibernate makes of its name:
`PriceConfig` for `price_config`. The code that works with the class follows as a use through it.

**Entity Framework** (EF Core and EF 6) needs no mark. The class of a table is the one that `ToTable("orders")` is said for, in a
configuration of the class or in the context, with a schema of its own or that of `HasDefaultSchema`. Without `ToTable` it is what the
model's snapshot beside the migrations says, else the name of the set (`DbSet<Order> Orders`). The answer says who reads and who
changes the table, for the table's name and for the set's:

- `context.Orders.Where(…)` reads it; `Add`, `Update`, `Remove`, `ExecuteUpdate` and `ExecuteDelete` change it;
- a routine that reads an object, sets a value of it or calls one of its methods, and saves (`SaveChanges`) changes it too, and so does
  `context.Remove(order)` after the read;
- an object that is changed far from where it is read and saved is not seen as a change of the table. Look at what uses the class;
- `context.Set<Order>()`, `context.Add(order)` alone, and a name that is put together when the program runs are not found.

A Java system with **MyBatis** or iBATIS keeps its SQL in XML files, or in annotations such as `@Select("…")`. Each statement is
listed as code that changes or reads the table, at the line that names it, and the Java that runs the statement follows as a use
through it. A fragment (`<include>`) counts for the statement that includes it, for a column too, and so does every branch of
an `<if>`. A table's name that is only known when the program runs (`order_${year}`) is not found.

A program that keeps its SQL in **strings** (Java, Kotlin, Groovy, C#, Go, Python, TypeScript and JavaScript) is read in the same way: a constant
such as `"INSERT INTO orders (" + COLUMNS + ")"`, a text block, or lines that `append` puts together. The constant or the routine that
holds the string changes or reads the table, and the code that runs the constant follows as a use through it.

**Liquibase** and **jOOQ** need no SQL at all. A table that a changelog in YAML or XML makes (`createTable`) is a table of the project
with its columns, declared at that line; a column that a later change adds (`addColumn`) is one of them. The calls of jOOQ in Java, Kotlin
and Groovy say who reads and who changes a table: `insertInto(table("orders"))`, `from(table(name("shop", "orders")))`, a value that holds
one (`val orders = table("orders")`), and the classes that jOOQ makes of the database (`Tables.ORDERS`, or `ORDERS` imported from there).
So does the `SimpleJdbcInsert` of Spring (`withTableName("orders")`). A property that only gives the table of a type names it in another way.

What a **Protobuf** file declares is used through the code that is made of it, in each language another. Type the name of a
message, an enumeration, one of its values (`net.Subscription.State.ACTIVE`, or `Subscription.ACTIVE` as Python and C++ write it), a
service or a routine, or the path of the file:

- the Go made of the file (`orders.pb.go`) counts as a second place where the thing is declared, so its uses are the message's; what
  stands in the made file itself is not listed;
- Python, C, C++, TypeScript and JavaScript files that bring in the made code (`orders_pb2`, `orders.pb.h`, `orders_pb`) are read for lines
  that name the thing, also when the made code is not in the repository and when a header brings it in. Code that only passes a
  message on and never writes its name is not listed.

Some calls have no link in the code graph, because the code does not say what it calls them on: `self._tariffs.tariff_of(line)` in
Python may be the `tariff_of` you ask about, or another one. The page lists them under **Calls that may be of it**, below the uses
and in none of the numbers, and does not say that nothing uses a routine that has such calls. The nearest 50 are listed. Look at the
line before you rely on one.

What names the thing itself comes first; after it what uses that code, up to five steps away, each with what it goes
through ("through SALARY_OF"). The route of a proxy for everything below an address (`/api/**`) is listed and not followed
further: who calls it may want any of the services behind it. The buttons above the list leave one kind of use, and a box leaves out what is in tests. The
nearest 200 uses are shown at first, with the full number; **Show more** adds the next 200, up to 5,000. A heading says "(40 shown)"
when its kind has more that are not listed yet.

The page names the commit the graph is of. When a push came after it, it says that the code is newer; the agent brings the
graph up to date by itself within a minute or two while its machine runs.

The question is in the page's address, so you can send a colleague the same answer.

### A column

Type a column beside the table's name to see only code that names it. These are marked **Found by name**: the code graph
knows which code uses the table, not which code uses the column, so the page lists the table's uses whose own lines hold the
word. It says how many uses do not: `SELECT *` touches a column without naming it. Look at the line before you rely on it.

## Beside a rule and a component

- **Uses of** the routine, under a rule's lines of code in the section **Sources** ([rule-evidence.md](rule-evidence.md)): what
  uses the routine the lines are in, or the file when no routine is named. So a person who confirms a rule sees who else runs
  it.
- **In the code** on a component's page ([design-documents.md](design-documents.md#components-and-data-models)): what uses
  the thing with the component's name.

Both ask only when you open them, show the ten nearest uses, and link the page with all of them.

## The agent's machine

Where the platform has a copy of the graph ([code-index-on-the-platform.md](../cloud/code-index-on-the-platform.md)), the page answers at once, for every
connected repository. Otherwise the graph is on the machine of the project's agent, which sleeps when nobody uses it. The page never wakes it by itself:
press **Start the agent**, and the uses show as soon as it can answer, usually within a few minutes. The first graph of a
large repository takes longer; the page says how many files are read.

| The page says | What to do |
| --- | --- |
| The agent is asleep, or does not have this repository's code yet | **Start the agent**, **Fetch the code** |
| It could not start, or did not answer | **Start it again**, **Retry** |
| The repository has no code graph, because it is too large for the agent's machine or the machine has too little memory | The agent works without it too. For the uses, an organisation admin gives the machine a larger size: **Settings**, **Workspaces**, show **Specs agent**, **Settings** of the project's agent, **Size**. It applies at the agent's next start, and the graph is made then |
| The agent could not get the code of this repository from its Git host | Its sign-in there ended, or it was moved or deleted: an organisation admin checks its connection under **Settings**, **Git**. The agent tries again every ten minutes. **Unused code**, the settings tables, the batch jobs, the callers of an API and the impact of a spec say the same |
| The repository has no code graph for another reason: the disk is full, making it failed or took too long, turned off on the machine | Nothing here; the agent works without it too |
| The agent does not keep this repository open | A project Admin chooses **Keep open** in the project's settings, **Repositories** (at most five, [code-index.md](../cloud/code-index.md#repositories-opened-on-demand)) |
| You can see the uses only of code you can open on the Git host | Your organisation limits the agent to what you may read there: connect your account, or ask for access |

## What it does not find

- A table whose name a program puts together while it runs (`"orders_" + year`), and SQL in the strings of other languages than those
  above. So of a table without uses the page says that none were found, not that there are none.
- A changelog of Liquibase in JSON, a table's name in it that is a property (`${prefix}orders`), and that a later change renamed or dropped
  a table.
- A class whose table only its name or a configuration in code says (`ToTable("orders")`).
- A word inside a text, such as the name of a header or of an event, and a file of settings, such as `things.conf`.
  [Ask the agent](ask-the-agent.md) for those: it searches the text of the files.
- Which code reads or sets a field of a class or a structure, or an entry of an enumeration. The page says so and does not call it
  unused; ask the agent, which searches the text of the files.
- Which pages lead to an address by a relative link (`<a href="orders.html">`), and what a JSP, a Razor page or a Blade template asks for:
  the graph links only what plain HTML asks for by an address that begins with a slash.
- What another repository does with the table. Ask in each repository.
- Java, Kotlin and C# code made of a Protobuf file: it names the package that the file asks for and not the file.
- A data file that a job names only in its control statements (`DELETE`, `DEFINE CLUSTER`, `OUTDATASET`), a name that is made up while a
  program runs, and a `SELECT` or an `OPEN` that stands in a copy member. `ACCTDAT` of the online programs and the data set behind it are
  two names: what joins them stands in the definitions of CICS, which are not in the graph.
- What a minified library or a bundle in the repository does (`d3.v6.min.js`, a script of one very long line): the graph
  does not read such files ([code-graph.md](../cloud/code-graph.md#processes-and-limits)).
- Files the agent does not read: those named in `.nexgileignore`, and files that hold secrets. Nothing is followed through
  them either, and the page does not name them.

## How the agent uses it

The agent asks the same graph with its tool `nxgraph_callers`, whose answer names the calls without a link too. [Reverse engineering](reverse-engineering.md) asks it about
each table, view and data file of a feature before it writes the feature's document.

## Limits and the kill switch

At most 30 questions a minute for a person. A name has at most 300 characters, a column 128. While an operator has
`cloud.code_graph` turned off, the page says so, and the panels and the link on the Design page are gone. The routes are
`GET …/code-uses` and `POST …/code-uses/start` (`packages/platform-client/src/schemas/specs-code-uses.ts`), for a signed-in
person.
