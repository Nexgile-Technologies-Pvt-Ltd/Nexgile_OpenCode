# Connect a Runtime with Studio

The Runtime works in the company's own network, beside the systems that its agents read and change. Studio is where the agents are built.
The two are connected by requests that **the Runtime makes**: it calls Studio over HTTPS, at one address. Nobody opens a door to the
Runtime, and Studio cannot call it.

A Runtime needs no connection. Without one, packages are installed as files. With one, it hears of new releases, takes drafts into an area
for tests, and tells how many runs it had. When the line is cut, it works on: it starts and ends runs, asks for approvals and stops agents
as before, and tells its numbers when the line is back.

## What goes where

| From the Runtime to Studio | From Studio to the Runtime |
| --- | --- |
| its version, whether it is ready, which parts are not | the list of the organisation's [releases](studio-releases.md), and the file of each |
| the kinds of what operators have to repair there, with a count | "try this draft once in the test area" |
| the ids of its areas, and of the packages that are active in each | "run the tests of this draft in the test area" |
| for each day, area and package: runs that started, how runs ended, what the models cost, how many runs a judge scored and the sum of the scores | "nobody waits for this try any more" |
| for each day of the calendar of an area [whose people let Studio know the use](all-runtimes.md#what-a-runtime-tells-for-it): the runs, errors, talks, costs and times by agent, workflow, release, model and cost centre; and by person only where two administrators of the area agreed to it | |
| for each day, area and agent: in how many runs it worked, how many of them failed, what its models cost, how many of them a judge scored and the sum of the scores | |
| for each area: how many runs wait for a person and since when, and what is left of its budget | |
| for each area whose settings say [`tellsSources`](#the-databases-of-an-area): how its databases are called, their kind of system, whether they answer, digests by which the same one is known again, and the names of their tables and columns with types, comments, keys and a rough number of rows | the secret of the organisation for these digests, and whose tables it wants to know anew |
| which of these numbers its settings [keep back](all-runtimes.md#what-a-runtime-tells-and-what-it-keeps-back) | |
| the address of its Console, only when its settings say [`studio.tellsConsole`](#what-the-administrator-of-the-runtime-decides) | |
| with that address, for each area in which [programs](programs.md) can do something: whether they can talk, send files and ask over A2A there, and the ids and addresses of the workflows and agents that are [open for them](asked-by-others.md) | |
| for each area, when a [ready set of rules for a law or a standard](rules-for-laws.md#what-proves-a-rule) is on: how many events of each kind its record holds, in all and for each day, how many were an exception, the newest signed list, and as numbers the settings for which a rule of that set asks, each with the day of its last change | |
| for each area that has [rules in words](checks-by-a-model.md#how-often-the-model-is-right), the models that judge by them: what they cost, and how often each was right about a rule that somebody measured. The rule itself is a digest there, and no word of it goes | |
| for each agent of a package that is active: when it worked last, [whether it answers](#whether-an-agent-answers), and whether people reach it in a [chat program](channels.md) | |
| which version of the [rules of the organisation](content-rules.md) holds there, whether it takes new ones, and which kinds of rules do not hold | the number of the newest version, and its signed file |
| each step of a [try](try-a-draft.md) with its values, and the result of a try or of tests, because somebody in Studio asked for it | what this person says to the try: yes or no, an answer, "go on now" |
| the models of an area for tests, by their names, and which of them cannot answer a try | |
| where an administrator turned on the part `model_choice` of an area for tests: of each of its models the price, how much it reads and writes, whether it calls tools and looks at pictures, the labels of its connection, the day on which it ends, and the time until the first word | "run these tests with this one model", and the question [how hard the work of an agent of a draft is](models.md#studio-proposes-one) |
| "run the tests of this package again in this area for tests", because [the models of another area have changed](models.md#whose-tests-have-to-run-again). It names the package and its active release, and neither that area nor its models | |
| for each group of [what went wrong](improve.md): its name, its kind, how many cases it had on each day and in each release, and the numbers of its newest runs; and how many runs the agent had on each day. When somebody in Studio asks for it, or has said [how often](improve.md#it-begins-by-itself), and an administrator of the area allows it. No piece of a sentence, no number and no name out of a case is in it | "look at what went wrong in the last days", with the names of the groups that Studio knows |
| how many low marks of an agent no look has read yet, from an area that allows it: a number | |
| a [test made of a real case](case-tests.md), or a set of up to 500 of them, with made-up data in the place of people and after two people of the area have agreed | |
| | [the rules and budgets of units](units.md#in-a-runtime): allowed models and ready connections, content rules, and what a unit may still use this month |

Studio says the same on its page **Runtimes**, under **Everything that a Runtime sends here**. A test holds that list against the messages, field by field.

**No input, no output and no name** of the real work is in it: no text of a run, no person, no title of an area, no error message. The
messages have no field for one (`packages/agent-spec/src/studio-link`), and a text in the place of an id is refused. There are three exceptions, and each is the choice of an area.
A test that somebody made of a case says what happened, without the data of a person, and nothing sends it but the yes of two people. An
area [switches that off](case-tests.md#switch-it-off). And the name of the colleague who changed a setting last goes with the numbers of the settings, only
where the area says [`tellsWhoChanged`](area-settings.md#which-settings). For whom agents worked goes to Studio only where two administrators of the area have
said so with [`tellsUse: people`](all-runtimes.md#what-a-runtime-tells-for-it), or its settings file does.

### The databases of an area

A company that has the [company map](../cloud/company-map-sources.md) sees all its systems in one list, whoever reaches them. A Runtime tells of its databases only for an area that allows it: two administrators of the area on the page of its settings in the Console, under **Studio may know the databases of this area**, or the settings file:

```yaml
areas:
  finance:
    tellsSources: true
```

- **Studio gets** how each connection of the kind `sql` is called in the area, its kind of system, and whether it is ready, does not answer, is being checked or was stopped. Of one that answers also the names of its
  schemas, tables and columns with their types and comments, the keys, where they lead, and how many rows a table has as the database believes. Up to 500 databases and 50,000 tables of one Runtime.
- **It never gets** an address, a port, the name of the database, an account, a password, the words of an error, or a row. Why a database does not answer stands in the Console alone.
- **How the same database is known again:** the Runtime makes digests of the kind of system, the machine and the database under a secret that the organisation has for itself. It gets this secret from Studio, over its signed
  line, and keeps it in its memory alone. Whoever has only the digests cannot find an address by trying.
- **How often the databases are asked:** each about every 30 seconds whether it is there, over the connections that reads use. One that refused the account is asked again after 15 minutes, or when an administrator has tested
  the connection, so that no account is locked. A warehouse in the cloud is not woken up for it: what its last test found holds. The names of the tables are read once a day.
- **Nobody in Studio can ask such a database this way.** The list says that a way is there. What goes this way is decided in the Runtime.
- **Switch it off** on the same page, which one administrator can do, or in the file. What Studio had of the area is deleted with the next message, within a minute. Where the file says `false`, no page can allow it.

**With which keys the organisation signs** comes with the list of the releases: name, public key, and since when another one signs. That Studio says so does not make a key count. [Two people of the Runtime](#the-page-studio) decide it, or its settings file.

**Studio cannot** approve, stop, activate or read anything in a Runtime. There is no message for it. The list says which releases exist, and
which were taken back. An operator of the Runtime [installs and activates](releases.md#four-ways-to-install) them there. When one was taken
back, the Runtime lets no new run take it, and an operator can decide otherwise. A draft runs only in an area that the Runtime's own settings mark as one for
tests, and the settings decide whether the Runtime takes drafts at all. It works with the models of that area. Only when somebody of another area of this Runtime
asked for the tests, on the page of the Runtime itself, do they run with the models of theirs. The rules of units can only take something away: they stand beside the
Runtime's own settings, and the stricter of the two counts. Whether it takes them, its settings decide too.

## Pair a Runtime

1. An Owner or Admin opens Studio, then **Runtimes**, presses **Connect a Runtime** and gives it a name. Studio shows a code such as
   `8KZW-3M4T-Q0XR-7HJN`. It works once, for 15 minutes, and is shown only then.
2. An administrator writes Studio's address into the settings of the Runtime (`studio.address`) and starts it anew. With `onPages: true` beside it, they enter
   the code on [the page **Studio**](#the-page-studio) of the Console. Without it, they give the code to the program, on the same server or in the same container:

   ```sh
   bun run apps/agent-runtime/src/main.ts studio pair --code 8KZW-3M4T-Q0XR-7HJN
   ```

   The program makes a key (Ed25519) and sends the public half with the code. The private half never leaves the Runtime's database, where it
   is encrypted. The answer names the organisation. Is it not yours, then `studio leave`.
3. The Runtime begins to speak with Studio within seconds, without a restart, and signs every request with its key. Several programs with one
   database share the key.

When the line breaks at that moment, nobody can say whether Studio took the code. Try the same code again. If Studio does not take it then,
the first request arrived and only its answer was lost: make a new code, and remove the Runtime in Studio from which nothing was ever heard.

`studio status` says whether the two are connected, when Studio answered last, and what is in the way. It ends with 0 when Studio answered this
Runtime in the last five minutes, and with 1 when not, so a monitor can run it. `studio leave` deletes the key in the Runtime.

A new code for a Runtime that is connected already replaces it: when a program uses the code, the one before is refused.

**Taking a key back** works at once, also for a request that is open at that moment. The Runtime goes on working in its network, and
Studio hears nothing of it any more. The numbers that it told stay until the Runtime is removed. **Remove** then deletes what Studio has from it: its numbers, the findings with what people wrote to them, tries, test rounds and attempts at a better version, in all projects. The question says how many there are, and which [ways](ways.md) have a step that brings releases to its areas (`GET …/studio/runtimes/:runtimeId/delete`).

A Runtime belongs to one organisation. On Studio's side every pairing has its own key, so the same Runtime could be paired with a second
organisation; each of the two knows only its own half.

## The page "Studio"

The page **Studio** of the Console (`areas/<area>/studio`) is there when the settings file has `studio.onPages: true`. It does what otherwise needs somebody at the server: it connects this
Runtime with an organisation in Studio, disconnects it, and says whose signature under a [release](releases.md) counts. All of it holds in every area, so only a person with the role
`administrator` in **every** area of the Runtime does it. Everybody with a role in the area reads the page, and administrators find it in the navigation. An access key can read it and nothing more.

- **Connect** takes the code from Studio, as `studio pair` does: also in small letters, with spaces in place of the dashes, or the whole command. The page says why it did not work: the code is wrong or used, Studio is turned off or away, or its answer got lost, when nobody knows whether the code is used up.
- **Keys that count** lists the keys of the settings file and those of this page, each with its id, which is the SHA-256 of the public key. The page **Signing key** in Studio shows the same id: compare the two.
  A request also says whether Studio has named this key. When it has not, the name and the reason are all that anybody knows about it: ask the person who keeps the key what its id is.
- **To trust a key takes two people.** Studio says with which keys the organisation signs. For one that does not count yet, or for one whose public key somebody pastes, one administrator asks, with a reason, and another one agrees within 7 days.
  From then on, releases with this signature can be installed, in every running copy of the Runtime within a few seconds and without a new start.
- **One of them alone takes a key back.** What it has signed is not trusted any more: [no new run begins with it, and open ones stop](releases.md#when-a-key-is-revoked) until an operator decides. To trust it again takes two people.
- **The settings file has the last word.** The page cannot change a key that the file names, also not one with `state: revoked`. When `studio.onPages` leaves the file, the page is gone and its keys do not count any more, until it stands there again.

The record of every area has each step, with who did it and why: `studio.connected`, `studio.left`, `studio.key_asked`, `studio.key_trusted`, `studio.key_refused` and `studio.key_ended`. `studio pair` and `studio leave` at the server stand there too, as `server:<user>`.
Each step lies in the database with a seal of the newest [key of the settings](change-secrets.md#the-encryption-key). A row that somebody writes into the table by hand counts for nothing, and the log says `studio_trust_not_ours`.
When a row was changed by hand or is gone, nobody knows whether it was the one that took a key back. So no key that was trusted before it counts any more, until two people trust it again. The log says `studio_trust_lines_missing` or `studio_trust_not_ours`, and the page says it at the key.

**Before you go back** to a version of the Runtime without this page, write the keys that count here into `releases.keys`. The older program knows only those, and would stop what the others have signed.

| Request | What it does |
| --- | --- |
| `GET /api/v1/areas/<area>/studio` | All of the page |
| `POST …/studio/connection` | Connects: `{ "code": "8KZW-3M4T-Q0XR-7HJN" }` |
| `POST …/studio/connection/end` | Disconnects: `{ "reason": "…" }` |
| `POST …/studio/keys` | Asks for a key: `{ "name": "2027", "publicKey": "-----BEGIN PUBLIC KEY-----…", "reason": "…" }` |
| `POST …/studio/keys/requests/<request>/agree`, `…/refuse` | The second person, or whoever asked takes it back with `refuse`: `{ "reason": "…" }` |
| `POST …/studio/keys/<id>/end` | Takes a key back: `{ "reason": "…" }` |

## The page in Studio

`/o/<organisation>/studio/runtimes` shows every member of the organisation what each Runtime said last: when, its version, its areas with the
agents that are active and the runs that are open, a clock that is wrong, what an operator has to look at, and the runs of the last 30 days
with what their models cost. Owners and Admins connect, rename, take a key back and remove there. A Runtime that did not ask for 5 minutes is
"not heard from".

[All Runtimes](all-runtimes.md) has the numbers of all of them on one page, with who answers for what.

## A Runtime of a unit

A Runtime can belong to a [unit](units.md). Then only the people of that unit and of those below it see it. It hears of the releases of its unit, of those below it and of those above it, and of
every release that was taken back. A draft can be tried there when its project belongs to one of these units. With `rules` in [`studio.orders`](#what-the-administrator-of-the-runtime-decides)
it holds what [the units say about agents](units.md#in-a-runtime).

## Whether an agent answers

The list of agents in Studio says of each agent that works whether it answers. Two things tell:

- **The Runtime is heard from.** Without it, nobody knows how its agents are: the list says "Not heard from", with the time of the last request.
- **The agent has answered a question.** The file of an agent can have one, the [sign of life](package-format.md#agents):

  ```yaml
  sign_of_life:
    question: Which refunds do you take care of?
  ```

  About once an hour the Runtime sends it to the model of the agent, with the agent's title and description, and with nothing else: no tool,
  no part of a case. So the agent can look at nothing and change nothing. The answer is thrown away. That one came is what counts, and how
  long it took. An agent that did not answer is asked again after 15 minutes.

So people hear that a model is away, that its key has run out or that its price is missing, before a case needs the agent. An agent without
such a question works as before: the list says that it is there, and not whether it answers.

**What it costs.** In no 24 hours do the questions to one agent cost more than 0.01 US dollars. Before each question the Runtime adds the
most that it can cost to what the others did cost. With a dear model it therefore asks less often than once an hour. If one question alone
could cost more than a cent, it is never asked. The answer has 32 tokens at the most, and a model that thinks first is asked not to. The
money is in the costs of the day, of the package and of the agent.

**When it is asked.** Only in an area that has the switch [`signs`](runtime.md#new-parts-of-an-area), and only with a connection with Studio:

```yaml
areas:
  finance:
    features: [signs]
```

Never in an area for tests, and not while a [stop](stops.md) holds the agent. Without the switch the agents work the same, and Studio still hears
when each of them worked last.

The [content checks](content-checks.md) of the area look at the question before it leaves, once for each release. If they hold it back,
the agent is not asked.

| Studio and the log say | What it means, and what to do |
| --- | --- |
| `too_late` | No answer within a minute. Look at the model's address, and at the load of a model in your own network |
| `no_connection`, `rate_limited`, `server_error`, `not_allowed`, `model_gone`, `filtered`, `not_set_up` | What the [model's provider](models.md) said or did, as in a run: it cannot be reached, it has had enough, it has an error, the key does not work, the model is gone, its filter refused, or the area has no model for this role |
| `price_unknown` | The model has no price, so no agent can use it: [name it in the settings](models.md#prices-and-costs) |
| `broken_answer` | The model answered with nothing |
| `too_dear` | One question can cost more than a cent, so it is not asked. Give the agent a cheaper model, or take the question out |
| `content_held` | The content checks hold the question back. Write it without what they look for |

The log has `agent_does_not_answer` and `agent_answers_again` once for each change, and `agent_not_asked` once for each reason.

## What the administrator of the Runtime decides

```yaml
studio:
  address: https://app.example.com
  orders: [releases, try, tests, tables, fields]
  testDatabase:
    url: { env: AGENTS_TEST_DATABASE_URL }
    ownerUrl: { env: AGENTS_TEST_DATABASE_OWNER_URL }
areas:
  sandbox:
    name: Sandbox
    forTests: true
    ...
```

| Setting | What it means |
| --- | --- |
| `studio.address` | The one address that the Runtime calls. It follows no redirect to another one. Without it the program calls no Studio |
| `studio.orders` | `releases`: hear which releases the organisation has. `try`: run a draft once. `tests`: run the tests of a draft. With `tests` it also runs [rounds of simulated users](simulated-users.md) with an agent of a draft, up to the limit of money that whoever starts one gives, and [puts together what went wrong and tries a change for it](improve.md), when an administrator of the area allows that. With `try` or `tests` it also takes [answers for a judge](judges.md#does-it-judge-as-people-do) and [cases for the scores of a step](scores.md#are-the-scores-right), which only ask a model of an area for tests, and [texts that somebody tries with the content rules](#a-text-that-somebody-tries). `tables`: [look at the tables of a database for tests](#the-tables-of-a-database). `fields`: [say which fields, projects, states and lists the company has in its systems](#the-fields-of-the-company). `rules`: hold [the rules and budgets of units](units.md#in-a-runtime) beside the own settings. Without the setting: `[releases]`. With `[]`, Studio hears how the Runtime is and can ask for nothing |
| `studio.keepsBack` | Which numbers do not go to Studio: `runs`, `failed`, `cost`, `waiting`, `quality`, `budget`, `agents`, `proofs`. Without it all of them go. [What each word means](all-runtimes.md#what-a-runtime-tells-and-what-it-keeps-back) |
| `studio.tellsConsole` | `true`: Studio learns the address of this Runtime's Console, so a number on its page over [all Runtimes](all-runtimes.md#from-a-number-to-its-runs) opens the runs behind it, a [try](try-a-draft.md) leads to the files that it wrote, and [ready code](ready-code.md#in-studio) has the real address and what programs can use there. Without it Studio does not know the address |
| `studio.onPages` | `true`: the Console has [the page **Studio**](#the-page-studio), where administrators of every area connect this Runtime and trust a key of releases. Without it, both need somebody at the server: `studio pair`, and `releases.keys` in this file |
| `studio.contentRules` | Whether new versions of the [content rules of the organisation](content-rules.md) come in by themselves. Without it, an administrator of every area decides on the page "Overview" of the Console. Until then none comes in |
| `areas.<id>.forTests` | Drafts run only in such an area. A draft is not signed and nobody approved it. So a [try](try-a-draft.md#what-a-try-can-reach) reaches only the connections that have `test: true`. Give the area no connection to a system with real work all the same: its releases may use every one |
| `studio.testDatabase` | A PostgreSQL server for the [tests of a draft](#the-tests-of-a-draft). `tests` needs it |

Studio shows people what these settings say, and does not offer what they do not take. The Runtime looks at them once more with every order,
whatever Studio looked at.

### The tests of a draft

Somebody who builds agents starts them on the page [Releases](studio-releases.md#started-from-here) of Studio, and the report that comes back is
the one that a release needs. The Runtime runs them as [`nexgile-agents test --report`](test-report.md) does, in a process of their own that
has nothing of the real work:

- **A new database for each run,** which is deleted at the end. `studio.testDatabase` names the server: `ownerUrl` is a login that may make
  databases there (`alter role <login> createdb`), `url` the login of the program, which has fewer rights. Take a server that is not
  busy with real work, and that has room for as many connections as a second Runtime opens: 21, unless `database.connections` says otherwise. One that a killed program left behind is deleted by the next run, after an hour, and its files after a day.
- **Only systems for tests:** of the connections of the area, those with [`test`](tests.md#business-systems-for-tests). With
  `{ worlds, system }`, each test gets a system of its own; with `true`, all of them share one, and run one after the other.
  A SharePoint needs nothing: [its documents stand in the test](tests.md#documents), and yours is not asked.
- **The connections as they are when the tests begin,** also those that an administrator [made on a page](connections.md) with **Tests of packages and
  drafts may use it too**, and the parts of the area that somebody turned on there. The secrets that only the Runtime has go to the process over its
  standard input, like the keys of the models, and stand in no file. Of a [ready connection with one account for the area](ready-connections.md#one-account-for-the-area)
  it gets the access of now and nothing to renew it with: two programs that renew one access would end it for each other. The Runtime renews it before,
  when it is about to end. One of an hour can end during a long run of tests, and then these cases say so: run them again. A connection whose secret
  nobody has given yet, or to which no account is connected, is named in the report, with who can change that. Of a connection for real work
  nothing goes there but its name and its settings.
- **No [functions of your own](tests.md#your-own-functions).** Their worker would have to find a program that is there for a few minutes. When the
  area has a connection to one for tests, the page says so: run these tests with `nexgile-agents test`, and add the report by hand.
- **The models of the area,** with the roles `reserve` and `judge` when it has them, as they are when the tests begin: also those that an
  administrator has chosen on the page [Models](models.md#the-page-models), and [the providers](models.md#providers-on-the-page) added there. Their keys go to
  the process over its standard input and stand in no file. They cost as in the real work: each case runs three times,
  as often with the release before and with the reserve, and [one agent alone](teams.md) runs them too in the place of a team.
  Give the area a [budget](budgets.md) for the day, and a key of its own with a limit at the provider.
  When somebody of an area with real work asked for the tests [on its page](models.md#whose-tests-have-to-run-again), the models, values and keys of that area take the place of these.
  When somebody [tries models for an agent](models.md#studio-proposes-one), each run has the first model of each role alone: neither the reserve nor one agent alone runs the tests too.
- **One run after the other** in each program of the Runtime, and each needs as much memory as a second Runtime: with the tests of the example
  `refund`, a Runtime that had little else to do needed 512 MiB. The Helm chart allows 1 GiB for a pod (`resources`). Give it more when the real
  work needs most of that, because a pod that needs more than it may have is killed, with its real work.
- **A temporary folder** for the draft, the locked cases and what the tests store. The Helm chart gives one to each pod. A container that is
  started by hand with `--read-only` needs `--tmpfs /tmp` too. Without it the page says so, and no test runs.
- **What a judge could look at** goes to Studio beside the report when `studio.orders` has `try` too: the answer, the input, the calls and the sources of the first run of each test, for the last 20 tests, so that
  somebody can [try a judge](judges.md#write-one-in-studio-and-try-it) that is a program on them. Never of a locked case, and nothing longer than 200 KB. Without `try` only the report goes.
- **When the program ends, so do the tests.** The next program begins them again.

What goes wrong is said on the page. The log of the Runtime has the errors of the process with the tests too, with the id of the order, and
one line `studio_tests_ended` for each run. To see more, run it by hand: `test --settings <file> --area <id> --package <archive> --release`, with `--first-models` for the first model of each role alone, and with `--judged` for a line of JSON for each test with what a judge could look at.

### The tables of a database

With `tables` in `studio.orders`, somebody who builds agents lets the page [Rules](questions.md#in-studio) of Studio draft what the tables of a
database mean, and compares the map with it. Studio has no way to a database, so the Runtime does three things for it:

| Order | What it does | What goes to Studio |
| --- | --- | --- |
| list | asks the catalogue of the database | the names of its tables, how many columns each has, and about how many rows |
| draft | reads the catalogue for up to 200 chosen tables, looks for links, and lets a model of the area propose meanings | drafts of [objects, links and numbers](questions.md#draft-from-the-database), with their names, kinds and comments, and what the model cost |
| check | runs the [checks of the map](map-checks.md) for up to 2,000 entries | what each check said, in a sentence. The known answer of a number and what came out are in it |

- **Only a database for tests:** a connection of the kind `sql` with `test: true`, in an area with `forTests`. The account of the connection may
  only read, as for every [read of a database](databases.md), and everything it does stands in the log of that database.
- **No row goes to Studio.** Of a column that looks like a list of choices, at most 20 short values such as `DE` are looked at. A column whose
  name or values look like personal data is never looked at. What the [content checks](content-checks.md) of the area hide in a request to a
  model is hidden here too, before anything leaves the Runtime.
- **The model** is one of the area, with the price and the limits that it has there. Without one, the draft has what the database itself says.
- Nothing is kept in the Runtime. An order that is given a second time is done again. When the database stops answering in the middle, what was
  read until then comes back, and the page says which tables are missing.

### The fields of the company

With `fields` in `studio.orders`, somebody who builds agents chooses the fields that the company has added to its systems for customers and
tickets, and the projects, states, lists and labels that it has set up there, and types no name. Studio has no way to such a system, so the
Runtime asks for three things there:

| Order | What it does | What goes to Studio |
| --- | --- | --- |
| kinds | asks the system which kinds of records it has | their names and titles, up to 5,000 |
| fields | asks for the fields of one kind | of up to 2,000 fields: the name, the title, the kind, the length, the choices of a list, what a record can name, whether a new record needs it, whether this account may write it, and what people wrote about it over there |
| choices | asks for what the company has set up for one word of an action or a start, such as the states of the project PAY | up to 2,000 names, for each one its number or key, and a few words that tell two of the same name apart, such as the space of a list. Never a person, and never a record |

- **Only an area for tests, and only a [ready connection](ready-connections.md) that signs in by itself.** What a person may see is nobody
  else's to know. The connection needs no `test: true`: no record is read and nothing is written.
- **No value of a record goes to Studio.** The messages have no place for one, and Studio drops what it does not know. The names and choices
  themselves say something about the company, so `fields` is not in `studio.orders` unless somebody writes it there.
- **The fields are those of the account.** One that it may not see is not in the list. When the real work has an account with other rights,
  [the step says so](ready-connections.md#fields-that-a-company-has-added) as soon as a field is missing.
- Each order asks the system anew, so a field that somebody has added over there just now is in the list.
- A Runtime of before may know the system and not the choices. The page in Studio then says which version is needed, and the name is written by hand as before.
- Studio encrypts orders and answers, and deletes them after 30 days. Only the fields that somebody chooses come into the project.

### A text that somebody tries

Studio tries the [content rules](content-rules.md) on a text by itself, with the code of the Runtime. Two things it cannot do: ask a server in your
network that checks for the company, and ask a model what a text is about. With `try` or `tests` in `studio.orders`, the Runtime does the whole check
for a person who asks for it, in an area for tests:

- **The rules** are those of the area, of the project that the person chose, and of the version or the draft in Studio. That version stands in the
  place of the one that holds in the Runtime. [The strictest of them counts](content-rules.md#how-the-rules-join).
- **Your servers and the model** get the text as they get one of a run: after the Runtime's own checks, with signs in the place of what the rules
  hide. The case has the name `try`, and there is no run.
- **What the agent has read** can come with the text. Then the Runtime also says [which sentence has a source](sources-of-answers.md#try-it). It asks the model of the
  area for it, with what the rules leave of both texts, for at most 30 seconds. The question belongs to no run, so its cost is in no budget: the log says it,
  and how many sentences there were.
- **What the services of your cloud find** beside the Runtime's own check ([cloud-checks.md](cloud-checks.md#what-it-finds-beside-ours)). For this no text comes from Studio: the Runtime asks each service that finds personal data about a made-up
  text of its own. A service that the rules of the draft do not allow is not asked.
- **Nobody can read the text on its way.** Studio locks it with a key that only this Runtime has, so what lies in Studio's database until the Runtime
  takes it is of use to nobody. The answer is locked for the one request that waits for it.
- **Nothing of it is kept in the Runtime:** no case, no row, no file. The log has `studio_text_tried` with the area, the place, how long the text is
  and how much was found.

**The way out.** The firewall has to let HTTPS out to the host of `studio.address`, port 443, and nothing in. The company's proxy and its own
certificate authority are those of [`network`](models.md#proxy-and-certificates). Some proxies cut requests that stay open for 25 seconds. The
Runtime notices, and asks shortly every 10 seconds from then on.

## A Runtime that is older than Studio

Studio changes every day, and a company updates its Runtime when it has time for it. So a Runtime is nearly always older than the Studio that it is connected with. Everything
that it knew before goes on:

| What Studio has that came later than the Runtime | What happens |
| --- | --- |
| A new kind of order, such as a round of made-up people | Studio does not send it. The page says that this Runtime is too old for it |
| A version of a project that says something new: a field, a kind of step, a judge that is a program | The Runtime refuses the version and says what it does not know. Studio holds its own check beside that: when it finds no mistake there, the try, the tests or the change say "This Runtime is older than Studio, and version 7 says something that came later", with the file and the field. Update the Runtime, or take that part out |
| A release with such a version | The Runtime does not install it. Its page says that the release was made for a newer Runtime, with the file and the field. What is active there stays active |
| A kind of [rule about content](content-rules.md) | The rules that it knows hold. Studio says for each Runtime [which ones do not](content-rules.md#in-studio) |
| A field beside an order, a list or an answer | The Runtime leaves it out, and does the rest as it always did |

## When something is wrong

Agents work on in each of these cases. The log has a line for each, and what an operator has to do stands among the
[troubles](runtime.md#what-an-operator-has-to-repair) of each area too.

| `studio status` or the log says | What it means, and what to do |
| --- | --- |
| `studio_away` with `connection`, `timeout` or `http_…` | Studio cannot be reached. The Runtime tries again, at least once a minute, and the log says it once an hour. The numbers wait for up to 400 days and are told when the line is back |
| `studio_away` with `certificate` | The certificate is not trusted here: a proxy that looks into HTTPS? Name its authority in `network.certificates` |
| `studio_away` with `not_studio` | Something else answered, such as a sign-in page of the network |
| `studio_clock_wrong`, "The clock of this server is 10 minutes behind …" | The connection works all the same, because the Runtime signs with Studio's time. But the record, deadlines and schedules follow the [clock of the database](runtime.md#one-time-for-all-runtimes), which says about the same as that of the server: put both right. The page in Studio shows the same. The Runtime goes on at once when somebody does, however wrong the clock was |
| `studio_hears_of_some_areas`, and a sentence on [the page **Studio**](#the-page-studio) | Studio takes 200 areas of one Runtime, and this one has more. It hears of the first 200 in the settings file; the page says in each area whether it is one of them. The others work as before, and releases from Studio can be installed there. Put the areas that Studio has to see at the beginning of `areas`, or give some of them a Runtime of their own |
| `studio_numbers_left_out` | Studio keeps the numbers of 1,000 packages in areas for each day and Runtime, and of 5,000 agents, and there were more that day. The others are missing in Studio, and complete here |
| `studio_cost_counts` | `studio.keepsBack` holds back the cost, but a [unit](units.md#in-a-runtime) of this Runtime has a budget, so the cost goes to Studio all the same: it counts for the budget. Who looks at the numbers sees "Kept back" |
| `studio_rule_unknown` | A [unit](units.md#in-a-runtime) asks the content checks for something that this version does not know, with its name. The rest of the rules hold. Bring the Runtime up to date |
| `studio_rules_not_read` | The rules of the units could not be read from the database. Those that were read before go on |
| `studio_content_rules_not_taken` | Studio has a newer version of the [content rules](content-rules.md) that does not hold here. `why` says what is missing: nobody has decided (`undecided`), its file did not come (`away`, `not_found`), or it was [refused](content-rules.md#what-a-runtime-refuses). The version from before holds on |
| `studio_refused` with `runtime_unknown` | The key was taken back in Studio, or the Runtime or its organisation was removed. The Runtime asks every 5 minutes. To connect it again: a new code, on [the page **Studio**](#the-page-studio) or with `studio pair` |
| `studio_refused` with `signature_invalid` | Another program was paired in the place of this one. The same way back |
| `studio_refused` with `studio_off` | Studio is turned off for the organisation. Nothing has to be done here |

A restored copy of the Runtime's database holds the key of its day. Is it still the newest one, the Runtime goes on with it; else it needs a
new code. **Two Runtimes must not have the same key**: before a copy of the database is started as a second Runtime, for example for tests,
run `studio leave` in the copy.

## For developers

| Request | What it is for |
| --- | --- |
| `POST /api/v1/studio-link/pair` | the code for the public key |
| `POST /api/v1/studio-link/ask` | how the Runtime is; answers with orders, the newest list of releases and the rules of the units, after 25 seconds when there is nothing new |
| `POST /api/v1/studio-link/numbers` | the numbers of the last days. They take the place of those that were told before. Answers with `leftOut` when a day has more lines than Studio keeps |
| `POST /api/v1/studio-link/agents` | the numbers of the agents of the last days, and of each area the whole list of its agents: when each worked last, and whether it answers. A list takes the place of the one before. It is told when it changed, and every 6 hours. A Studio that does not know the request answers 404, and is asked again after an hour |
| `POST /api/v1/studio-link/cases` | a [test from a real case](case-tests.md) that two people agreed to, for the project of its package. Answers with `problem`: null when Studio has it, else `package_unknown`, `full` or `not_usable`. The same one again changes nothing |
| `POST /api/v1/studio-link/case-sets` | a part of a [set of tests out of many real runs](case-tests.md#many-at-once), at most 50 of them, for the project of its package. Answers as for a single test. The same part again changes nothing. A Studio that does not know the request answers 404, and the set waits |
| `POST /api/v1/studio-link/tests` | somebody of the Runtime wants the [tests of a package again](models.md#whose-tests-have-to-run-again). Studio orders them for the newest version of its project, under the `id` of the request, so the Runtime knows them again. Answers with `problem`: null when they are ordered, else `package_unknown`, `tests_running` or `no_place`, with a `message`. The same one again changes nothing. A Studio that does not know the request answers 404 |
| `GET /api/v1/studio-link/releases/:digest` | the file of a release |
| `GET /api/v1/studio-link/content-rules/:digest` | the signed file of a version of the content rules |
| `GET /api/v1/studio-link/orders/:orderId/package` | the draft of an order |
| `GET /api/v1/studio-link/orders/:orderId/files/:fileId` | a file that somebody handed in for a try, for the Runtime whose order names it |
| `POST /api/v1/studio-link/orders/:orderId/progress` | how far a try is, the conversations of a round of [simulated users](simulated-users.md) that are over, each as soon as it is, or everything that is known of a [change that is tried](improve.md) |
| `POST /api/v1/studio-link/orders/:orderId/answer` | what came of an order |

- **The messages** are Zod schemas in `packages/agent-spec/src/studio-link`, because both sides may import this package. Studio's side is
  `apps/platform-api/src/studio/runtimes`. What the signature covers, the pairing code and the reading of a signed body are shared with the
  [relay](../adr/0031-relay-inside-the-company-network.md) (`apps/platform-api/src/signed-link`).
- **The Runtime's side** is `packages/agent-runtime/src/studio-link`: `client.ts` signs and sends, `link.ts` asks, tells and holds the orders,
  `days.ts` counts. `src/signs` asks the agents. `studio-link/testing` has a Studio for tests. Whoever adds a kind of order gives `StudioLink` a runner for it
  (`orders.ts`); without one, the Runtime does not say that it takes the kind. The tests of a draft are `studio-tests.ts` of
  `apps/agent-runtime`, a round of simulated users is `studio-rounds.ts`, and a change for an agent is `studio-improving.ts`: all of them start its own program (`studio-program.ts`), with the command
  `test --area`, `simulate --area` or `improve`. The tables are its `studio-tables.ts`, the fields of a company its `studio-fields.ts`, and a text is its
  `studio-text.ts`.
- **The numbers** come from the events of the record, each counted once in the transaction that deletes its note, like those for the
  customer's own [collector](telemetry.md#numbers). They are counted from the first start with `studio.address` on, also before the Runtime is
  paired. Runs for tests are not in them. A run that a run started counts with its costs alone. A run that a person lets go on after it
  failed counts as failed on the one day, and with its new end on the other.
- **A signature** covers the method, the path, the time, a word that is used once and the SHA-256 of the body. A request is refused with 401
  and `details.reason`: `signature_invalid`; `replayed`, when it came before; `clock`, when its time is more than 5 minutes from Studio's,
  with Studio's time; `runtime_unknown`, when the key was taken back, or the Runtime or its organisation is gone.
- **An order** belongs to the program that took it for 90 seconds, and longer as long as each question names it (`busy`, `waiting`). After that it is
  given again, three times at most. Its id is the id of the work in the Runtime, so whoever gets it a second time goes on with the run of
  the first. The first answer counts, and every later one changes nothing. An order for simulated users that is given again also says which
  conversations are there (`round.done`) and what they have cost (`round.spentUsd`), and one for a change everything that was tried (`improve.state`), so that nothing is paid twice.
- **A program works on 16 orders at the same time**, and says with each question how many more it takes (`free`). A try that waits for a person, a
  time or an event does nothing meanwhile, so it takes none of these places: it stands in `waiting`, up to 100 of them. Studio says that
  number in its answer (`waiting`), and only then the Runtime counts so. A Studio from before this does not say it, and a Runtime from before
  this does not name them: then each try takes a place until it ends.
- **Studio takes no new order** (409, `too_many_orders`) when 50 orders of a Runtime did not end, or 100 tries that it has taken. The 50 are those that wait
  for the Runtime and those that it works on, without the tries.
- **Orders and answers** are encrypted with the organisation's key and deleted after 30 days.
- **The list of releases is a state and no message**: the Runtime says the digest of the list that it has, and gets the whole one when it is
  another. `releasesChanged(tx)` in `releases.ts` tells the connected Runtimes at once.
- **`areas` stands beside a release only when the [step of the organisation's way](ways.md#where-the-releases-go) that it came from has areas.** The Runtime then offers it in these areas alone. An older Runtime does not know the field and offers it in all of its areas.
- **`signedAt` stands beside a release only when its files were [signed again](studio-releases.md#sign-the-same-files-again)**: the time in the
  statement of the newest file. The Runtime compares it with the statement that it has, and offers the file when it is a later one. An older
  Runtime reads the list as before, and takes the file when somebody installs it by hand.
- **An organisation can have more releases than the list.** A Runtime takes 2,000 and refuses a longer list, so `listForRuntimes` in
  `releases/store.ts` chooses. What was taken back comes first, however old it is: all of it, or the last 1,500. Then the newest release of
  each package, one for the real work and one for tests. Then what is left: the releases for the real work before those for tests, and the
  newest first. A release that has no room is still in Studio, and its file can be installed by hand.
- **Old Runtimes.** A field that one side does not know is left out and is no error. What changes the meaning of an order gets a new
  `STUDIO_LINK_VERSION`, and Studio gives no order to a Runtime that is too old for it. `messages-1.json` beside the tests holds the messages
  of the first programs, `messages-2.json` the order for a judge, `messages-3.json` those about the tables of a database, and
  `messages-4.json` a try of one step alone, with whether each area runs code (`areas[].code`) and what the programs of a step printed,
  `messages-5.json` a try with [pinned answers](try-a-draft.md#pinned-answers), `messages-6.json` a text that somebody tries, `messages-7.json`
  a [chat with an agent](try-a-draft.md#talk-with-an-agent), with whether each area has one (`areas[].chat`), `messages-8.json` a round of
  [simulated users](simulated-users.md), `messages-9.json` the classes of a step with
  [cases that people have marked](scores.md#are-the-scores-right), `messages-10.json` the fields of a
  company, and `messages-11.json` what [goes wrong and a change for it](improve.md). The schemas have to read them for ever.
- **The lock of a text** is `texts.ts` beside the messages: X25519, HKDF-SHA-256 and AES-256-GCM. The Runtime makes its key for it from the one with
  which it signs, so every copy of the program has the same one, and says the public half with each question (`textKey`).

- **Tests.** `runtimes.integration.ts` has a made-up Runtime and every refusal. `real-runtime.integration.ts` starts real programs behind the
  proxy of a made-up company, lets them work a day with Studio and a day without it, and searches every byte that arrived for the words of
  the work. It also runs the tests of a draft and a round of simulated users, stops them, and kills the program in the middle. It needs `openssl`.

```sh
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres bun run test:platform studio/runtimes
```
