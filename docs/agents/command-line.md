# The command line `nexgile-agents`

One command for a laptop and for a build server: it makes, checks, packs and signs [agent packages](package-format.md). It is one file that needs Node.js 22 or later, and nothing else.

It comes with the kit for TypeScript. From [the first release](publish-libraries.md) on, `npm install --global @nexgile/adk` brings it. The kit is not on npm yet, so build the file from this repository, with [Bun](https://bun.sh) 1.4.4 or later:

```sh
bun install
bun packages/adk/scripts/build.ts ~/bin      # writes ~/bin/nexgile-agents.mjs
alias nexgile-agents="node ~/bin/nexgile-agents.mjs"
```

## Begin

```sh
nexgile-agents init my-agent     # a small package that works: an agent, a workflow, a test
nexgile-agents dev my-agent      # runs it on this machine, and again after each change (see dev.md)
nexgile-agents check my-agent    # every mistake, with its file and line
nexgile-agents test my-agent     # runs its tests, and looks at what is true at the end (see tests.md)
nexgile-agents build my-agent    # one file: my-agent/.nexgile/my-agent-0.1.0.tar.gz

nexgile-agents keygen ~/keys/mine.pem       # once: a private key, and mine.pem.pub for everybody
nexgile-agents sign my-agent --released-by person:mia@acme.test --key-file ~/keys/mine.pem
nexgile-agents verify my-agent/.nexgile/my-agent-0.1.0.release.tar.gz --public-key ~/keys/mine.pem.pub
```

## Commands

`nexgile-agents <command> --help` shows the options, the exit codes and an example of each.

| Command | Does | Options |
| --- | --- | --- |
| `init [folder]` | Writes a small package, or a whole process from a [template](templates.md), with a `.gitignore` and a [`.gitattributes`](#on-windows). It never changes a file that is there | `--name <name>`: another name than that of the folder<br>`--template <template>`: `fixed-flow`, `supervisor`, `side-by-side`, `maker-reviewer` or `handover` |
| `dev [folder]` | Runs the package of the folder on this machine, and again after each saved file, until Ctrl+C. See [Try a package on your machine](dev.md) | `--model <name>`: the model that answers<br>`--model-service <address>`: a service that speaks like the API of OpenAI, also one on this machine<br>`--model-key <variable>`: the variable with your key for this service<br>`--settings <file>`: models and business systems, `.nexgile-dev.yaml` in the folder without it<br>`--database <variable>`: the variable with the address of a PostgreSQL 16; without it `NEXGILE_DEV_DATABASE`, or else a container of Docker<br>`--image <name>`: the Runtime as an image of Docker; without it `NEXGILE_DEV_IMAGE`, or the published one of this version<br>`--program <file>`: the Runtime as a program for Bun, in place of an image; without it `NEXGILE_DEV_PROGRAM`<br>`--port <number>`: 4170 without it, or the next one that is free<br>`--run <test>`: start a run with the input of this test at once, and again after each change<br>`--record <file>`: write the runs into this file, with what models, business systems and people answered<br>`--replay <file>`: start the runs of such a file again, without a key, without the business systems and without cost<br>`--forget`: delete what is kept for this folder, and end |
| `check [folder]` | Names every mistake of a package | |
| `build [folder]` | Checks the package and packs it into one archive, with the same bytes on every system. Prints the path of the archive, and the digest on the error output | `--out <file>`: a place of your choice, but not in the package itself |
| `diff <before> [after]` | Says what the change of a package means, the riskier parts first. Each side is a folder or an archive of `build` or `sign`; without `[after]`, the current folder | `--refuse-riskier`: end with 1 when a change is riskier, or when nobody can say whether it is |
| `map draft [folder]` | Drafts entries of the [business map](business-map.md) from a service, a database or written procedures, as files of the package. See [below](#draft-the-business-map) | `--from-openapi <file>`: the description of a service, also a [WSDL file](drafts-from-openapi.md#from-a-wsdl-file)<br>`--from-sql <variable>`: the variable with the address of a database<br>`--from-document <file>`: the text of a written procedure, once or several times<br>`--choose <pattern>`: what to draft, once or several times; without it, the command lists what there is<br>`--connection <name>`: for a service, as in `connections.yaml`<br>`--name <name>`: what the drafts call the source<br>`--owner <owner>` and `--from-day <day>`: who is responsible for the drafts, and from which day they hold<br>`--day-zone <zone>`: for a database with `--connection`, by which clock a day begins in tables that people may ask questions about, such as `Europe/Berlin`<br>`--files`: for a service, also draft [calls that take or give files](drafts-from-openapi.md#calls-with-files)<br>`--example-values`: for a database, also read different values of columns that look like a list of choices<br>`--model <name>`, `--model-service <address>` and `--model-key <variable>`: for documents, the model that reads them<br>`--keep-mine`: turn down what the source says differently from you |
| `map check [folder]` | Holds the entries of the business map against real data, before a person reads them, and gives the state `tested` to a draft that passes everything. See [below](#check-the-business-map) | `--from-sql <variable>`: for objects, links and numbers, the variable with the address of their database. For a [thing in several sources](map-checks.md#a-thing-in-several-sources) once for each: `crm=CRM_URL`<br>`--name <name>`: what the entries call this database, as in `map draft`<br>`--time-zone <zone>`: by which clock this database writes a time without a zone, such as `Europe/Berlin`. It decides on which day a row counts for a number<br>`--cases <file>`: for rules, settled cases of the past, as CSV or JSON<br>`--entry <entry>`: only this one, such as `link/customer-of-order`, once or several times<br>`--report <workflow>`: in place of the list, one page that says whether the data of this process is ready for an agent. Also `object/order`<br>`--without-examples`: write no key and no value of a row<br>`--results <file>`: write the results for a project of Studio too, without a key and a value of a row<br>`--with-examples`: with `--results`, write them all the same |
| `map approve [folder]` | Shows entries of the map that wait, one at a time, and asks a person to approve each with their key. Only in a terminal. See [below](#approve-without-studio) | `--entry <entry>`: only this one, such as `object/invoice`, or the path of its file; it can be there several times<br>`--by <person>`: who you are<br>`--key-file <file>`: your private key<br>`--note <text>`: a sentence about your decision |
| `map approvals [folder]` | Checks that every approval of the map is signed by somebody whom you trust. See [below](#approve-without-studio) | `--public-key <file>`: the key of somebody who may approve, once or several times |
| `map types [folder]` | Writes the approved entries of the business map as types for your code. See [below](#types-for-your-code) | `--typescript <file>`: where the TypeScript types go<br>`--python <file>`: where the Python classes go<br>`--drafts`: also what nobody has approved yet, with `Draft` in its name |
| `test [folder]` | Runs the tests of a package in a Runtime of their own, and reads the business systems before and after each. See [Test an agent](tests.md) | `--only <test>`: one test by its id, or all of one part, such as `rule:refund-allowed`, once or several times<br>`--runs <number>`: how often each test runs; 1 without it, and 3 to compare or for a report<br>`--at-once <number>`: how many run at the same time, 20 without it<br>`--minutes <number>`: how long one test may take, 5 without it<br>`--at <day>`: every test that does not say what day it is runs as if it were this one. See [Time](tests.md#time)<br>`--before <package>`: the version that is in use now, which runs the same tests, so that the two are compared<br>`--with <package>`: another package that this one uses, as a folder or a signed file, which then answers for itself; once or several times. See [other packages](other-packages.md#tests)<br>`--against one-agent`: one agent alone runs the same tests too, in the place of all that work on a case. See [How often](tests.md#how-often)<br>`--report <file>`: write the report that a release needs<br>`--by <person>`: who let the tests run, for the report<br>`--list`: name the tests, and run nothing<br>`--model <name>`, `--model-service <address>`, `--model-key <variable>`, `--settings <file>`, `--database <variable>`, `--image <name>` and `--program <file>`: as in `dev` |
| `tests make [folder]` | Writes the tests that follow from the approved rules and limits: at each edge, a little below and a little above. It never touches a test by hand. See [Tests that a rule makes itself](make-tests.md) | `--only <entry>`: only for this rule or action, such as `rule:refund-allowed`, once or several times<br>`--most <number>`: for one rule or action, 200 without it<br>`--check`: write nothing, and end with 1 when something would change |
| `documents move [folder]` | Moves the documents of a package into a [knowledge base](knowledge-bases.md#from-documents-of-a-package-to-a-base) of an area, which many agents share and which changes without a release, and lets the package search there | `--base <name>`: the knowledge base, needed; it is made when it is not there<br>`--connection <name>`: which connection, when several lead to the documents<br>`--title <text>` and `--owner <role>`: of a base that is made<br>`--replace`: replace documents of the same name that say something else there<br>`--runtime <address>` and `--access-key-file <file>`: see [below](#ask-a-runtime) |
| `keygen <file>` | Makes a pair of keys: the private one in `<file>`, for you alone, and the public one in `<file>.pub`. It never replaces a key | |
| `sign [folder]` | Checks the package, signs it and packs it into one [release](release.md). Prints the path of the release | `--released-by <person>`: who releases it, needed<br>`--key-file <file>`: the private key; without it, the variable `NEXGILE_SIGNING_KEY`<br>`--report <file>`: the report of the tests<br>`--allow <rule>`: release it although the tests broke this rule, once or several times. See [an exception](test-report.md#an-exception)<br>`--reason <text>` and `--until <day>`: why, and the last day on which it counts, both needed for `--allow`<br>`--out <file>`: a place of your choice |
| `verify <file>` | Says who has signed a release, and that nothing was changed since, or why it is refused | `--public-key <file>`: somebody whom you trust, once or several times<br>`--require-report`: refuse a release without a report of the tests |
| `install <file>` | Brings a signed release into the area of a [Runtime](releases.md), which checks it again. New runs do not take it yet. Prints the id of the release | `--runtime <address>` and `--access-key-file <file>`: see [below](#ask-a-runtime) |
| `activate <release>` | Lets new runs take an installed release, such as `refund@1.2.0`. To step back, activate the older one. In a terminal it shows what changes, and asks | `--reason <text>`: why, needed<br>`--runtime <address>` and `--access-key-file <file>`: see [below](#ask-a-runtime) |
| `releases [package]` | The installed releases, the newest first, and which of them is active | `--limit <number>`: 20 without it, up to 200<br>`--runtime <address>` and `--access-key-file <file>`: see [below](#ask-a-runtime) |
| `runs [run]` | The runs of an area, the newest first, or one of them with everything that happened. What came in and went out is only in `--json`, when the role of the key may see it | `--search <text>`: the beginning of the key of a case or of [what a run is about](interpreter.md#a-run-for-each-of-many), a number that another system shows, such as that of a refund, or an id<br>`--state <states>`: such as `waiting,overdue`<br>`--package <name>`<br>`--limit <number>`: 20 without it, up to 200<br>`--runtime <address>` and `--access-key-file <file>`: see [below](#ask-a-runtime) |
| `stop <what> [id]` | [Stops](stops.md) a `run`, an `agent`, a `workflow`, a `tool`, a `connection`, a `model` or the whole `area`, from this moment on. Prints the id of the stop | `--reason <text>`: why, needed<br>`--end`: also cancel the open runs, which cannot be undone; in a terminal it asks before<br>`--allow-reserve`: for a model or a connection, the reserve model answers in its place<br>`--runtime <address>` and `--access-key-file <file>`: see [below](#ask-a-runtime) |
| `stops` | The stops that hold now, who set them and why | `--runtime <address>` and `--access-key-file <file>`: see [below](#ask-a-runtime) |
| `stops lift <stop>` | Takes a stop away, so that what waited goes on | `--reason <text>`: why, needed<br>`--runtime <address>` and `--access-key-file <file>`: see [below](#ask-a-runtime) |
| `check-server <address>` | Asks a server of your company, which [checks texts or actions](company-checks.md), as the Runtime does, and also what it has to refuse, such as a wrong signature. See [Try your server first](company-checks.md#try-your-server-first) | `--secret-file <file>`: the secret with which the Runtime signs; without it, the variable `NEXGILE_CHECK_SECRET`<br>`--opa <path>`: the server is an Open Policy Agent, and this is the path of the rule<br>`--token-file <file>`: the token for it; without it, the variable `NEXGILE_OPA_TOKEN`, when it is there<br>`--header <name: value>`: sent with each request, once or several times<br>`--seconds <number>`: how long the Runtime waits, 3 without it<br>`--value <file>`: JSON to ask about, too<br>`--place <place>`: where this value goes, `to_system` without it |
| `check-memory <address>` | Tries a [memory service of your company](own-memory-service.md) from outside, before an administrator connects it: every call, wrong keys, two owners who must not see each other, forgetting, and time. What it writes is made up, and it deletes that at the end. See [Try it from outside](own-memory-service.md#try-it-from-outside) | `--key-file <file>`: the key with which the Runtime signs in. Without it, its text is in the variable `NEXGILE_MEMORY_KEY`<br>`--header <name: value>`: also sent with each request, repeatable<br>`--seconds <number>`: how long a step of an agent waits, 2 without it |
| `version` | The version of the command and the format of packages that it reads | |

Every command has these options too:

- `--json` prints one JSON object on the standard output, also for an error: `{ "ok": false, "error": { "code", "message" } }`. New fields can come, and none goes away.
- `--yes` asks nothing. Without a terminal nothing is ever asked.
- `--help`

A folder is the one in which `agent-package.yaml` stands, or a [project in TypeScript](#a-project-in-typescript); without one, the current folder. Names that begin with a dot, such as `.git` and `.nexgile`, are no part of a package. A link is an error, because its other end would not be in the archive.

## A project in TypeScript

`check`, `build`, `sign`, `diff`, `dev` and `test` also take a package that is [written in code](kit-typescript.md): a folder whose `package.json` names the file that exports it.

```json
{ "type": "module", "nexgile": { "entry": "src/index.ts" } }
```

```
src/index.ts:43:31 wrong_value workflows/where-is-my-order.yaml deadline: Write a whole number and s, m, h or d (seconds, minutes, hours, days). For example "48h".
```

- **A finding stands at the line of your code**, and then comes the file of the package that this line writes. An error of the code itself has the code `project_failed`.
- **The command runs your code**, as `npm test` does: in a process of its own, in the folder of the project, for 60 seconds at most. What it prints goes to the error output, and is left out with `--json`. The keys of the command, `NEXGILE_SIGNING_KEY` and `NEXGILE_ACCESS_KEY`, are not in its environment. Do not check a project of somebody whom you do not trust.
- **Node.js** reads TypeScript since 22.18 (and 22.6 to 22.17 with a flag that the command sets, where it names the line of a wrong sign but not the file), when types are all that it has to take out: no `enum`, and whole names of files, as in `import { order } from './map.ts'`. For everything else, start the command with Bun: `bun ~/bin/nexgile-agents.mjs check`. A project in JavaScript works everywhere.
- **Commands that write into a package**, such as `map draft` and `tests make`, work on files only. They refuse a project, because its code would write the files again.
- When there is an `agent-package.yaml` too, the folder is one of files, and nothing of it is run.

A package in [Python](../../sdks/python/README.md) is written to a folder first: `python -m nexgile_adk write refund.py dist/refund`.

## Draft the business map

```sh
nexgile-agents map draft shop --from-openapi ledgerly.json                       # lists what the service can do
nexgile-agents map draft shop --from-openapi ledgerly.json --choose 'GET *' --connection ledgerly --owner role:finance-head --from-day 2027-01-01

export ORDERS_DATABASE_URL=postgres://...                                        # or sqlserver://...
nexgile-agents map draft shop --from-sql ORDERS_DATABASE_URL --choose 'sales.*'  # one schema: its tables, and the links between them
nexgile-agents map draft shop --from-sql ORDERS_DATABASE_URL --choose 'sales.*' --connection warehouse   # the same, for tables that people may ask questions about

export ANTHROPIC_API_KEY=...
nexgile-agents map draft shop --from-document refunds.txt --from-document suppliers.md --model claude-haiku-5-5 --model-service https://api.anthropic.com/v1 --model-key ANTHROPIC_API_KEY
```

Every draft is a file below `ontology/` with `state: draft`, and no agent uses it. What nobody could know stands on top of the file as comments, the riskiest first: write the answer into the file and delete the comment. `check` names every field that is still missing.

The whole way, from a database to code that uses its types, is in [From a database to typed code](map-to-code.md).

Run it again whenever the service or the database changes:

- **A draft that nobody has touched** is written again. Without news, no file changes.
- **A file that you have changed**, if only by a comment, is yours. The command never writes into it. When the source says something new, it shows the difference, each time, until you write it into your file or say `--keep-mine`.
- **A file that you have deleted** stays away. To have it back, take it from Git.

What the command has to remember for this is in `.nexgile-map.json` beside `agent-package.yaml`: put it into Git too. It is no part of a release, and it holds no secret. `--owner`, `--from-day`, `--day-zone` and the `--connection` of a database are remembered there for each source.

**The address of a database** is a secret, so the command takes only the name of the variable that holds it, and prints it nowhere. It reads PostgreSQL, SQL Server, Oracle, MySQL and MariaDB ([their addresses](business-map.md#drafts-from-a-database)), only in transactions that change nothing, with a limit of 10 seconds for each query; use an account that can only read all the same. What is read, and how the links are found, is in [The business map](business-map.md#drafts-from-a-database). No model is asked for a database or a service. For an encrypted connection to PostgreSQL, end the address with `?sslmode=require`; the others are always asked for one. When the certificate comes from your company, set `NODE_EXTRA_CA_CERTS` to its PEM file.

**`--connection` for a database** says that people may [ask questions about these tables](questions.md) through this connection. Each column then also says what agents may do with it, by its kind and by what the database tells: a column that looks like personal data is `never`. Which rows a role sees is not guessed. Until you write it, nobody sees any.

A database of a thousand tables takes about half a minute, and the command says meanwhile how far it is. A package holds at most 1,000 objects: more tables are refused as soon as they are described, so choose the schemas that the agents need.

A description of a service is read from a file, never from the network: [Drafts from OpenAPI](drafts-from-openapi.md). Studio has [a page for the same](drafts-from-openapi.md#in-studio), which gives the same entries.

**Written procedures** become rules, each with the sentence that it comes from. A model reads them, and code checks every sentence and every number: [Drafts from written procedures](drafts-from-documents.md) says what becomes what, and how to make text out of a PDF or a Word file.

- **The model is yours.** `--model-service` is the address of any service that speaks like the API of OpenAI (`/chat/completions`), with its `/v1`: a vendor, a gateway of your company, or a server on your machine such as `http://127.0.0.1:11434/v1`. `--model-key` is the name of a variable with the key. The words of your documents go there and nowhere else.
- **Take a model that answers at once.** One that thinks before each answer can need minutes for a page, and have no room left for the answer. DeepSeek's models are asked not to think: on 26 December 2026 two procedures took 12 seconds and 9,500 tokens, and more than seven minutes and 190,000 tokens when nothing was said. No other service is told anything.
- **Nothing is sent before you say yes.** Without `--model`, the command says how long the documents are and what stands beside their text, such as open changes. With it, it says how much the model would read, and asks. In a build, `--yes` says it.
- **No answer is paid for twice.** The answers are kept in `.nexgile/documents.json` in the folder of the package, which is not for Git. When the connection breaks, the same command goes on from there. The same documents with the same model give the same drafts: nothing is sent, so no yes is needed. Delete the file to ask again.

## Check the business map

A person who gets 400 drafts approves them without reading. So let the data speak first:

```sh
nexgile-agents map check shop --from-sql ORDERS_DATABASE_URL    # objects and links: is each key a key, does each link find its other side?
nexgile-agents map check shop --cases refunds-2026.csv          # rules: what do they say to the cases of last year?
nexgile-agents map check shop --from-sql crm=CRM_DATABASE_URL --from-sql erp=ERP_DATABASE_URL   # things: is a customer of the one a customer of the other?
```

The command names what is wrong with the number of rows and the keys of a few of them, in the order of a review: what can do the most harm comes first. A draft that passes everything gets `state: tested` in its file, and still needs its approval. What cannot be checked, such as a table without rows, is `not known` and stays a draft. All results are kept in `.nexgile-map.json`.

- **The table of past cases** is CSV or JSON, with one case in each row. A column belongs to a field of a rule when it has its name: `Amount` or `paid by` fit `amount` and `paidBy`. A column with the name of a field of the output says what a person decided, and one called `date` when. One file is enough for all rules.
- **Personal data stays in the database**, and of the table of past cases only the numbers of rows are shown. When the keys of rows do not belong into Git either, say `--without-examples`.
- **On a build server** the command ends with 1 when a check has failed.
- **`--results results.json`** writes a file for the people who review in Studio: somebody takes it in on the page of the business map ([more](map-checks.md#the-results-in-studio)).
- **`--report refund`** prints one page about the workflow `refund` in place of the list: is its data ready for an agent? It is written for the person to whom the process belongs ([more](map-checks.md#is-the-data-of-a-process-ready)).
- **Several databases** each have their name in front of their variable, as the map calls them ([more](map-checks.md#a-thing-in-several-sources)). `--time-zone erp=Europe/Berlin` then holds for one of them.
- **Reads and actions** call a system, and only the Runtime can do that. Its command [`check-map`](map-checks.md#reads-and-actions) is this one with `--connection`.

What each check asks, and when it fails, is in [The checks of the business map](map-checks.md).

## Approve without Studio

An entry of the business map becomes true for agents, and a type for your code, only when a person has approved it. With Studio, its owner does that [there](map-review.md). Without Studio:

```sh
nexgile-agents keygen ~/keys/mia.pem        # once for each person
nexgile-agents map approve shop --by person:mia@acme.test --key-file ~/keys/mia.pem
nexgile-agents map approve shop --entry object/invoice --note 'As agreed with the accountants'
```

It shows one entry after the other: where it comes from, with the sentence of the document when there is one, what is still open, what has changed since the last approval, and the whole content. To approve it, you type its id; Enter leaves it as it is. After Ctrl+C, what you had approved before stays.

- **Only a person approves.** Without a terminal the command ends with code 2, and so it does with `--yes` and `--json`. It takes the key only from a file, never from `NEXGILE_SIGNING_KEY`, so the key of your build server approves nothing. Whoever has your key can still approve in your name: keep it where only you can read it.
- **An approval holds for exactly one content.** It has its digest. After any change of the entry, by hand or by a program, the file is a draft again, whatever it says. Only the time and the way in which its source was read are no part of it. When somebody changes the file while you are reading, nothing is approved.
- **An entry with an error** cannot be approved; `check` says what is wrong. What belongs to a person (`owner: person:…`) can be approved only by that person. What belongs to a role, by somebody who says that they have it: nothing on your machine can check that. It stands in the signed text.

The approval stands in the file of the entry, and its signature in `.nexgile-map.json`. Anybody can type an approval into a file, so let your build ask for the signatures:

```sh
nexgile-agents map approvals shop --public-key keys/mia.pem.pub --public-key keys/tom.pem.pub
```

It names every approved entry with the person, the role, the time and the key, and ends with 1 when an approval has no signature of one of these keys. The signature covers the name of the package, the entry, its content, the person, the role, the time and the note. The Runtime does not look at it: it trusts who has [signed the release](release.md).

## Types for your code

```sh
nexgile-agents map types shop --typescript src/business-map.ts --python tools/business_map.py
```

Each approved object becomes a type (`invoice` → `Invoice`), and each read, rule and action one for its input and one for its output (`get-invoice` → `GetInvoiceInput`, `GetInvoiceOutput`). The TypeScript file has also `Objects`, `Reads`, `Rules` and `Actions`, where a type is found by the id of its entry. The Python classes are of the kind `TypedDict`, which is what `json.loads` gives; they need Python 3.11 or later, and no library.

```ts
import type { Invoice } from './business-map'

export const isOpen = (invoice: Invoice): boolean => invoice.status === 'open'
```

A field keeps exactly the name that it has in the map. An amount is a text (`Decimal`), because a number would lose digits, and so are a day and a moment. What stands above a type and a field in your editor comes from the map.

**When an entry becomes outdated**, its source has changed, or its last day is over. After the next `map types`, every use of its type is an error, and the message names the entry:

```
src/use.ts(2,33): error TS2314: Generic type 'Invoice<THE_OBJECT_invoice_IS_OUTDATED>' requires 1 type argument(s).
```

In Python, a check of the types says that the module has no `Invoice`, and a program that imports it stops with the reason. The same happens when an entry is a draft again, was changed after somebody approved it, or is gone; the command names each type that the file had before, and why it is not there.

**Names.** Two ids can lead to the same name, such as `a-1` and `a1`, or a read and an action that are both called `refund`. Then both get a longer one (`A_1_Object`, `Refund_ReadInput`), so that a name in your code never means another entry than the day before.

The files belong to this command: do not edit them, and put them into Git. Run the command in your build too, and let the build fail when `git diff --exit-code` finds a change. It never writes over a file that it has not made, and a file that is right already is not touched. [From a database to typed code](map-to-code.md) shows the whole way.

## Keys

A secret is never an argument of the command, because every program of a machine can read those and a shell keeps them. The private key comes from a file or from the variable `NEXGILE_SIGNING_KEY`, and no command prints it, also not in an error. `sign` warns when others on the machine may read the file.

`keygen` writes what `openssl genpkey -algorithm ed25519` writes, and `sign` takes a key of openssl too, but not one with a password. On Windows a file has the rights of its folder: choose one below your user folder. `verify` knows only the keys that you give it. That a key was revoked, or has ended, is in the settings of the Runtime.

## On Windows

Git for Windows is set to change the ends of the lines of every file that it writes. A package from a checkout there would have another digest than the same commit on your build server, and a signature is for one digest. So `init` writes a `.gitattributes`, which tells Git to leave them:

```
* text=auto eol=lf
```

Put this line into the folder of a package that you have made before, and run `git add --renormalize .` once. Files with the ends of lines of Windows, or with the mark that some editors write at the beginning of a file, have no findings. Only their digest is another one.

## Ask a Runtime

`install`, `activate`, `releases`, `runs`, `stop`, `stops` and `stops lift` ask a [Runtime](runtime.md). An administrator of an area makes an access key for the program [in the Console](console.md#people-and-keys), with one role in this one area, so the commands need no name of an area. Every role reads; to change something, the key needs the role `operator`.

```sh
export NEXGILE_RUNTIME=https://tools.example.com/agents
export NEXGILE_ACCESS_KEY=...      # from the secrets of your build server; or --access-key-file <file>
nexgile-agents runs --state waiting
nexgile-agents stop tool book-refund --reason "Odd amounts"
```

- **What a run waits for** stands behind its state in `runs`: a role with the end of its time, an event with its key, a time, or the function that no action worker takes.
- **The address** needs `https://`. Only a Runtime on the same machine may do without. The key goes to this address alone: the command follows no redirect.
- **A proxy** is taken from `HTTPS_PROXY` and `NO_PROXY`, with Node.js 22.21 or later.
- **The certificate of a company** is trusted when the system trusts it. Otherwise set `NODE_EXTRA_CA_CERTS` to its PEM file.
- **Another version of the Runtime** is no problem as long as it knows what is asked. A newer one may say more: `--json` passes it on. When it does not know the question, the command names both versions and ends with 1.

**From a build server to new runs.** `install` prints the id of the release, and `activate` takes it:

```sh
release=$(nexgile-agents install my-agent/.nexgile/my-agent-0.1.0.release.tar.gz)
nexgile-agents activate "$release" --reason "Build $BUILD_NUMBER"
nexgile-agents activate my-agent@0.0.9 --reason "0.1.0 asks too often"      # the step back
```

- `install` can be sent again after a broken connection, and `activate` too: when the release is there already, or is the active one already, the command ends with 0 and changes nothing.
- `activate` tells the Runtime which release was active when it looked. When somebody else was faster, nothing changes and it ends with 1.
- A connection or a model that the area does not have is named by `install`, and refused by `activate`. [Releases](releases.md#when-a-release-is-refused) has all reasons; a program finds them in `error.reason` with `--json`.
- When something in front of the Runtime takes no large request, `install` says so. A release has at most 36 MB: [raise the limit there](runtime.md#behind-a-proxy), such as `client_max_body_size` of nginx.
- When something in front of the Runtime answers in its place, a command says so, with exit code 4: "Something in front of the Runtime at ... answered in its place, with the status 502". With 502 or 503 the proxy does not reach the Runtime: see whether it runs. With 504 the proxy did not wait for the answer, and what the command asked for may be done all the same: look before you send it again, and let the proxy [wait 100 seconds](runtime.md#behind-a-proxy). An error that the Runtime words itself has its own sentence and the id of the request.

**In a hurry.** `stop` asks nothing, unless `--end` would cancel runs and a person sits there. An id that no package has is taken too, because its package could come later. The command says when nothing in the area has it now, and which one you probably meant: a stop of `book-refnd` stops nothing.

## Findings

One line for each, as compilers write them, so that editors and terminals make a link of it:

```
my-agent/workflows/sort-letter.yaml:23:7 unknown_reference steps[0].with.letter: ${input} has no field "leter". Did you mean "letter"?
    At "steps[0].with.letter" in workflows/sort-letter.yaml: write "letter".
```

That is the file from where you stand, the line and the column, the code, the place in the file, and what is wrong; the line below says what to write. [Findings](checks.md) explains every code with an example. When there are more than 200, the first 200 are shown with the number of the others. `check` prints them on the standard output; every other command prints them on the error output, because there they are why it did not work. A warning has the word `warning` before its code, and does not stop anything.

## Differences

`diff` reads the meaning and not the text. A comment, the order of fields and a default that is written out are no change; it names such files at the end.

```
after/ontology/actions/book-refund.yaml:22:8 riskier action.limit changed in book-refund: max "5000.00" -> "8000.00"
```

`riskier` lets the package do more, or fewer people and checks look at it. `safer` is the opposite, and `neutral` neither. `unclear` guards an action, and nobody can say from the file whether it is more or less, such as another currency. `--json` has the two values whole.

## Exit codes

| Code | Means |
| --- | --- |
| 0 | Good |
| 1 | The package, or what you asked for, has a problem. `verify` refuses a release with this code, and `check-server` and `check-memory` name what is wrong. Or a person was asked, and did not say yes. Or the answer could not be written |
| 2 | Wrong use: a command, an option or a folder that does not exist |
| 3 | The Runtime or the database does not know you, or does not let you |
| 4 | The Runtime, the database or the server cannot be reached, or cannot answer now |
| 130 | Stopped with Ctrl+C |

A file is written whole or not at all. After Ctrl+C, on a full disk or without the right to write, the old file is there as it was, and nothing lies beside it.

**The answer itself can have no place to go**, as with `nexgile-agents runs --json > runs.json` on a full disk. Then the command says so on the error output and ends with 1, so that no script goes on with half a file. What the command had to do is done all the same: `activate` has activated the release. A reader who stops early, as in `nexgile-agents check | head`, is no error.

**A mistyped word does nothing.** The command names it, and which one you probably meant: `There is no option --jsno. Did you mean --json?` Options stand behind the command, and not before it.

There are no colours and no moving signs, so a log of a build server reads like a terminal. A name or a text of somebody else can hold signs that colour or delete a line, or turn it around: they are written out, such as `\u001b`. The commands of the Runtime itself do the same.

## Check every pull request

For GitHub Actions. Put `nexgile-agents.mjs` into the repository of your package, here as `tools/nexgile-agents.mjs`, and this file as `.github/workflows/agent-package.yml`:

```yaml
name: Agent package
on: pull_request
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 24
      - name: Check the package
        run: node tools/nexgile-agents.mjs check my-agent
      - name: Pack it
        run: node tools/nexgile-agents.mjs build my-agent --out "$RUNNER_TEMP/my-agent.tar.gz"
```

A finding ends the step with code 1, and the pull request shows a red check. In another build system, the last two lines are all that is needed.
