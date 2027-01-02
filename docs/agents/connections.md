# Connections of an area

A connection says where a business system is, how the Runtime signs in there, and how much agents may ask of it. Packages name it in their `connections.yaml` and know nothing of the address or the secret ([package-format.md](package-format.md)). This page is for whoever administers an area: which kinds there are, who may change one, and what a page can do beside the [settings file](runtime.md#settings).

A connection comes from one of two places:

- **The settings file.** Whoever runs the installation writes it. It holds first, and no page changes it until an administrator [takes it over](#take-one-over-from-the-settings-file).
- **The Runtime itself.** With the parts `connections` and `settings` on in the area, [on the page **New parts**](new-parts.md#turn-a-part-on-and-off) or under `features` in the file (`mcp` and `a2a` in place of `connections` for these two kinds), administrators add, change and remove connections without a change of the file and without a restart. Each one is the [setting](area-settings.md) `connections.<name>`: every change stands in the list of changes with who, when and why, can be taken back, and holds in every running program within five seconds.

These rules do not depend on a model. No agent can add, change or read the settings of a connection.

When the same agent works for several companies or departments with an account each, the area has [several connections under one name](connection-choices.md), and each start says which one.

## Which kinds there are

| Kind | For | Its page | What a change of these needs: a second administrator |
| --- | --- | --- | --- |
| `a2a` (with the switch `a2a`) | An agent of another platform | [other-agents.md](other-agents.md) | The address, the host where the agent works, the way to sign in, a card without a right signature, telling it more than before, and a skill that only reads where it counted as a change |
| `app` | A system of the catalogue | [ready-connections.md](ready-connections.md) | The system, the way to sign in, its fields, and another name on the list of a service account |
| `http` | A service over HTTP | [http.md](http.md), [sign-ins.md](sign-ins.md) | The address, the way to sign in, the certificates |
| `document_system` (with the switch `knowledge`) | SharePoint, Google Drive, Confluence or Notion, from which a knowledge base reads documents with their rights | [document-systems.md](document-systems.md) | The system, its address, the tenant and the app, whose token it is, the way to sign in, and a site more |
| `git` (with the switch `connections`) | A server of Git repositories in which agents work: GitHub, GitLab, Bitbucket, Azure DevOps or any other one over HTTPS | [repositories.md](repositories.md) | The server and its address, the way to sign in, one more repository, another beginning for the branches of agents, less that they may never change or push |
| `index` (with the switch `knowledge`) | A vector store of the company, in which a knowledge base is searched | [company-index.md](company-index.md) | The knowledge base, the store and its address, the way to sign in, whether the Runtime writes there, the field that says who may see a part, opening the index to everybody, and another index while it is open to everybody |
| `graph` (with the switch `knowledge_facts`) | A Neo4j of the company, in which the facts of a knowledge base lie, too, or which agents ask together with them | [knowledge-facts.md](knowledge-facts.md#in-a-neo4j-of-your-own) | The knowledge base, the machine, the database, the account, `tls`, that the facts lie there, and another label, relation or property that agents may read |
| `mcp` (with the switch `mcp`) | An MCP server | [mcp.md](mcp.md) | The address, the way to sign in |
| `servicenow` | ServiceNow | [servicenow.md](servicenow.md) | The address, the way to sign in |
| `sharepoint` | SharePoint and OneDrive | [sharepoint.md](sharepoint.md) | The address, the way to sign in |
| `sql` | A database or a warehouse, from PostgreSQL to Snowflake | [databases.md](databases.md#connect-a-database-on-a-page) | The machine, the database, the user, the way to sign in, `tls`, and under which name the database hears for whom it reads |
| `web` (with the switch `web`) | A search and pages on allowed sites | [web.md](web.md) | Who searches and where, a site more, a site less that is never opened, a site that lies inside, a form more, less that never goes out, the browser, and an account more with which an agent signs in |
| `worker` | Your own functions | [workers.md](workers.md) | Nothing. A worker comes to the Runtime with a key of its own |

For every kind a second administrator also agrees before an existing connection gets `test: true`, because then [tests of packages and drafts](tests.md#business-systems-for-tests) reach the system, and before a name gets a connection of another kind. A new name needs one administrator, and so does another limit or description.

## The page

**Connections** (`areas/<area>/connections`) has all of them in one list, whatever their kind and whether the settings file or a page made them. It is there with `connections` in the `features` of the area, and administrators can change something when `settings` is there too.

| Part of the page | What it says or does |
| --- | --- |
| The list | Name, kind, state, and which agents and workflows use it. The search finds the words that stand in a line, also those of its kind and its state: "refused" finds what does not take the sign-in. On a wide screen the connection that you choose stands beside the list, on a narrow one it has the page to itself (`connections/all/<name>`) |
| **State** | What the [last test](#the-test) or the last call found: "Answers", "Sign-in refused", "Does not answer", "Its secret is missing", "Secret ends in 9 days". It is as old as the time that stands with it |
| **Test now** | The five questions, each with its answer. Operators have it too |
| **Secret** | **Replace** gives another one, and asks when it ends and whether the one before goes on for some days. **Say when it ends** is for a day that you learn later |
| **Where it leads and how it signs in** | The fields of its kind. The dialog says before you save whether it holds at once or waits for a second administrator |
| **Used by**, **Who changed what** | Who works with it, what begins with it, which runs wait for it now, and every change with its reason |
| **Copy to another area** | The settings come along into the form of the other area. The secret stays, and somebody gives one there. It is offered for areas in which you are an administrator |
| **Problems** | An entry there about a connection, its secret or its worker has a link to the connection |
| **Take it over**, **Remove** | See [below](#take-one-over-from-the-settings-file) |

**Add a connection** asks first what agents should work with: a [ready system](ready-connections.md), a [service over HTTP](sign-ins.md#connect-a-service-on-a-page), a [database](databases.md#connect-a-database-on-a-page), [documents for knowledge bases](document-systems.md#connect-an-account), ServiceNow, SharePoint, functions of [your own program](workers.md), an [MCP server](mcp.md#add-a-server-on-the-page) or an [agent of another platform](other-agents.md#add-an-agent-on-the-page). Each kind has its form, made from the same schema that reads the settings file, so what one takes, the other takes too. Only the kinds whose switch is on in the area are offered.

- **What you have typed stays** while you look at another page of the Console, until you close the browser. The secret does not: you type it again.
- **When somebody else has changed it meanwhile,** the form says who, when and why, and saves nothing until you have seen what holds.
- **Another client of OAuth** (`client_id`) needs nobody else, because the request goes to the same place. The secret of the client before is deleted, and the form asks for the new one in the same step.
- What an agent of another platform and an MCP server may do is chosen on a page of its own: **Open the whole page**.

## What a page may not do

Whoever writes the settings file runs the machine. Whoever uses a page does not, so its rules are stricter:

- **It leads outside.** Only encrypted addresses are taken: `https:`, and for a database `tls` that is on. An address inside of your network is refused until the file names its host in `connectionHosts` of the area. So a page cannot lead agents to the machine itself. To the place where a cloud hands out its keys nothing leads, also not when the file names it ([the whole rule](runtime.md#addresses-that-somebody-types)). Most databases and many own services stand inside, so name their hosts there: `connectionHosts: [db.internal.example.com]`.
- **It says of no site of the web that it lies inside of your network** (`inside`), unless the file names this host in `connectionHosts`.
- **It names no place of a secret.** No file, no variable, no key service: the Runtime keeps the secret itself ([secrets.md](secrets.md#give-a-secret-to-the-runtime)). It can name [a secret of the area](named-secrets.md), and that one may lie outside where the file has opened a place.
- **It does not sign in as the machine** (`access: machine`), because then it could do what the machine may do in your cloud. For a database there is one way: when the file names its host in `connectionHosts`, a page may use the service account of the machine for BigQuery, its role for Redshift and DynamoDB, and its identity in Azure or its ticket of a Windows account for SQL Server.
- **A name of the file stays with the file,** until an administrator [takes it over](#take-one-over-from-the-settings-file). When the file names a connection that a page has made, the one of the file holds. The other one is there again when the file no longer names it.

## The secret

It goes in and never comes out: the page shows who gave it and when, and no route answers with it. Before it is kept, it is held to the settings: a certificate that has ended, a key of another certificate or a text with too few parts is refused with a sentence at its field. The secret of a database is also [tried there](#a-database-is-tested-before-it-is-kept).

- A connection and its secret can come in one request. Then both hold from the same moment, or neither does.
- **It was given for one place.** When the connection leads elsewhere or signs in in another way, the stored secret is deleted, and somebody gives one for the new place. So nobody can send a secret that they do not know to an address of their own.
- **Several connections can share one.** Choose **Use a secret of the area** in place of typing it, or **Make a named secret out of it** for the one that is there already ([named-secrets.md](named-secrets.md#let-a-place-use-it)). When such a connection leads elsewhere, it keeps the name, and a second administrator agrees before the value goes to the new place.
- A `worker` has none itself, but each of its functions can have some ([workers.md](workers.md#secrets-for-a-function)). They are given and replaced one by one. When a function no longer needs one, it is deleted.
- The web has one for each site where an [agent with a computer](computer.md#sign-in) signs in, beside the key of its search. Its part has the name of the site. It stays when the search changes, and is deleted when the account on this site is another one.
- A ready connection can have a second one: the secret with which its system signs [the events that it sends](starts.md#let-the-system-send-its-events). It has at least 24 bytes, is called `events` among the parts, and is given, replaced and forgotten by itself. The one before can go on beside a new one: until its day, what the system signs with either of them is taken.

### When it ends

Most systems let a key, a token or a client end after a year, and say so on the page where you make it. Give this day with the secret, or later. The operators of the area read it 14 days before, or in the last third of a short life (`connection.secret_ends`), and once more when it is over. A certificate says its own last day, so nobody types it, and no later one counts. The day is only for people: the Runtime goes on using the secret for as long as the system takes it.

### A new one, while the one before goes on

A new key often needs a while: somebody has to let it in at the system, or a cache there has to end. So a new secret can come with a day until which the one before goes on, at most 90 days away (`oldUntil`).

- **Each call takes the new one first.** When the system refuses it, the same call goes out once more with the one before, and that one goes first for the next five minutes. A write happens once: a system that refuses the sign-in has not done it.
- The operators read that the system does not take the new one, and until when the one before goes on (`secret.new_refused`). This entry ends with a good test, with another secret, and when an administrator ends the one before.
- When the day comes, nobody uses the one before any more, and within an hour it is deleted. An administrator can end it sooner. A third secret takes the place of the second one, and the first is gone.
- Without `oldUntil` the one before is forgotten at once. This is right after a leak.
- **Not for the password of an account.** An account has one password, and too many wrong ones lock it. So `basic`, `soap_header`, and the passwords of PostgreSQL and SQL Server have none beside them. MySQL and Oracle can [hold two passwords](https://dev.mysql.com/doc/refman/8.4/en/password-management.html) of one account, and there it works. The secrets of a worker have none either: its functions get one value.

It works in the same way for a key, a token, a client of OAuth (also the one with which people connect their accounts), a signed token, the signature of AWS, a signature over what is sent, a certificate, the [two keys of a user](https://docs.snowflake.com/en/user-guide/key-pair-auth) of Snowflake, an MCP server, and for the signature on events that a system sends.

## The test

With `features: [connections]` in the area, an operator or an administrator asks whether a connection works: `POST /api/v1/areas/<area>/connections/<name>/test`. Before there is a running program, [`try-read`](runtime.md) asks the same from a file. The test asks with the settings and the secret that are saved: while somebody has changed the form and not saved it, the page says so. Every kind gets the same five questions, and each has an answer of its own, so that you know where to look:

| Question | How it is asked |
| --- | --- |
| `reached`: does the server answer? | One request without a sign-in, or a first word with the database. The answer says how long it took |
| `certificate`: is its certificate right? | The same request, with the `ca` of the settings |
| `sign_in`: does it take the account? | The first real request. Where it can, the test also asks as a stranger: when a stranger gets the same answer, nobody has looked at the secret, and the test says so (`not_proven`). An agent of another platform is asked for a task that nobody has given: that begins nothing |
| `can_read`: may the account read? | `sql`: how many tables. `http`: what `test_path` names. `app`: whose account it is, and which [rights](ready-connections.md#what-is-missing-before-the-first-run) are missing. `mcp`: what the server offers. `a2a`: how many skills the card of the other agent names. `servicenow`: the names of tables and columns. `sharepoint`: each site. `document_system`: how many sites, drives or spaces, and in warnings what the account lacks so that the rights of documents are known |
| `no_write`: can it only read? | `sql`: [the test tries to make a table](databases.md#try-a-connection-and-a-read), which has to be refused. For the other kinds the release says what an agent may change, so the test changes nothing and leaves this open |

The answer to each is `yes`, `no` or `not_tested`, with a sentence and, where something is wrong or open, a `code`. `ok` is true when the server answers and no question has a `no`. The first `no` stands also beside `ok`, as `code` and `message`.

- **The test takes the secret of today.** It keeps no token of before, and it uses the new one of two. When that one is refused and the one before goes on, the test asks with it, too, and says until when agents go on with it (`old`).
- **Where each person has an account of their own,** the account of whoever tests is asked. Without one, the sign-in stays open (`no_person_access`).
- **A sign-in inside of a SOAP message** (`soap_header`) stays open too (`in_message`), because a test sends no message. The first read of an agent shows whether the system takes it, and `test_path` has no use there.
- **The page says that a connection "works" only when the sign-in is known to be right,** or when nobody signs in there. Where it stays open, the page says that the system answers and that nobody knows yet whether it takes the account.
- **A second test beside a running one** gets the answer of the first. After too many wrong passwords many systems lock an account, so nothing asks twice.
- A server that does not answer costs at most 40 seconds: 10 for the first question, and 15 for each sign-in that is tried.
- No answer holds a secret, also when the system repeats it.
- A `worker` answers when a program of it is connected. The test counts the functions that it offers, and calls none.

### A database is tested before it is kept

An account that can change something must never be used for reads, so nothing of a database is kept before its test went well: no address, and no secret.

- `POST …/connections/<name>/try` takes what [`PUT`](#for-other-programs) takes, without a reason, and answers like the test above. It keeps nothing. Without a secret it takes the stored one, and only when the database, the account and the way to sign in are those for which it was given.
- `PUT …/connections/<name>` and `PUT …/connections/<name>/secret` run the same test before they keep a secret. When it goes wrong, they answer 409 with the `reason` `too_many_rights` or `test_failed`, and what the test found. A test that went well counts for five minutes for the same settings and the same secret, so nobody waits twice.
- A change that leads elsewhere comes without a secret and waits for a second administrator. The test comes when somebody gives the new secret. A connection that signs in as the machine has no secret, so it is tested when its settings change.
- Another limit, another name for the default schema or `test: true` asks the database nothing.
- A connection of the settings file is not held back. [Its test](#the-test) says what is wrong with it, and each read with an account that has too many rights is refused.

## The calls of a day

Many systems take so many calls in a day, and count those of the whole company together: 100,000 in 24 hours and 1,000 more for each licence in an Enterprise Edition of [Salesforce](https://developer.salesforce.com/docs/platform/salesforce-app-limits-cheatsheet/guide/salesforce-app-limits-platform-api.html), 250,000 to 1,000,000 in an account of [HubSpot](https://developers.hubspot.com/docs/developer-tooling/platform/usage-guidelines). When agents take them all at night, the shop, the accounting and the phone of the sales team get nothing in the morning. So a connection has a limit of its own, and the Runtime stops before the company does.

| Setting | For | What it does |
| --- | --- | --- |
| `per_day` | `a2a`, `app`, `git`, `http`, `servicenow`, `sharepoint`, `web`, and the [business systems that are asked like a database](app-sources.md) | So many calls of the Runtime in a day at most, over all of its programs, all runs and the documents of knowledge bases. Without it, there is no limit. Two connections to the same system are counted each for itself |
| `kept_for_others` | Salesforce and HubSpot, which say with their answers how many calls of the day the whole company has used | So many of a hundred calls stay for the other programs: 10 when nobody says anything else, 0 to 90. When only these are left, the Runtime asks nothing more |

- **The day** is the one of the area's time zone, and begins at midnight. What the system itself counts can begin at another time: Salesforce looks at the last 24 hours, and HubSpot at the day of its account. So the Runtime goes by what the system said last, and asks it once in ten minutes whether there is room again.
- **What comes after that waits.** Nothing leaves. A run waits and goes on by itself, as when [the system itself takes no more](gateway.md#when-a-system-takes-no-more-calls), and when somebody allows more, it goes on within a quarter of an hour. A person in a chat hears at once that the calls of today are used up.
- **Some calls always go, and are counted:** the look whether something happened that had begun already, and what a person tries with a button. So a limit never leaves a run without knowing what it did.
- **The operators hear it** when 80 % of `per_day` are used (`connection.share_nearly_used_up`), and when nothing is left for the Runtime (`connection.share_used_up`). Both go away by themselves, the next day or when somebody allows more.
- **The page of the connection** has a card **Calls in a day**: the calls of today, the limit, which workflows made them, what the system said about the whole company, and the last two weeks. `GET /api/v1/areas/<area>/connections/<connection>/calls` says the same. Calls without a run, such as those for the documents of a knowledge base and for a test, have a line of their own. Only numbers are kept, for 35 days.
- **A sign-in is no call** here: most systems do not count it.
- HubSpot says nothing about its day to an app to which a person gave the access (OAuth). There, only `per_day` helps.

With `per_day`, each call asks the database of the Runtime first, so that several programs together never make one more than allowed. Without it, each program counts for itself and writes its numbers every ten seconds and at its end. A program that is killed in between loses those of its last seconds.

## Runs wait until it is repaired

With `features: [connections]` in the area, a run does not fail because a key ran out. When a system refuses the sign-in of a call, the Runtime tests the connection once. When the test says the same, the connection counts as refused, and every step that needs it waits. The run says for which connection, the list of connections says how many wait, and the operators of the area have one entry (`connection.refused`).

- **They go on by themselves** within a few seconds after a test that the system takes. Nobody starts a step again, an approval that was given still holds, and what was done is not done a second time.
- **When it is tested again.** At once when somebody has changed the settings, the secret or the account, also where the secret lies outside of the Runtime. When a person presses the test. And by itself after 5, 30 and 60 minutes and then once an hour, so that a repair on the side of the system is seen. When nobody answers there, it is asked each minute.
- **The system does not see the wrong key again and again.** A hundred runs that need it make one test, and those that come later ask nothing. Many systems lock an account after a few wrong passwords.
- **When the test says that all is right,** somebody may have repaired it while the call was out. So the run asks once more after a few seconds. When it is refused again beside a good test, the step fails as before: then the system takes the account, and refuses this one call.
- **A call had left already** when the key ran out, and its answer was lost: the run waits, too. After the repair the Runtime looks what became of the call, as [after every lost answer](gateway.md#the-same-work-is-done-once), and does nothing twice.
- **A connection that is not there,** because somebody took it away or the settings have it as another kind, is waited for in the same way.
- **How long.** Until the `deadline` of the step or the workflow, as with [a worker that is not there](workers.md). A run that waits needs no place in the Runtime, goes on after a restart, and an operator can cancel it.
- **While a person holds the connection back** ([a stop](stops.md)), nothing is tested. That is so in a [planned pause](stops.md#a-pause-that-is-planned) too, so maintenance at night wakes nobody.

Some do not wait and hear at once that the sign-in was refused, because a person is there who can do something, or because the answer is worth nothing later: a chat, a try of a draft, an agent of another kit that asks for itself, whoever takes an action back, and whoever looks again at what an approval rests on. The account of one person is a matter of that person, who is [asked to connect it again](person-access.md).

A connection of the kind `http` tells apart "the key is wrong" and "this address is not for you" only when it has a [`test_path`](http.md). Without one the test cannot say that the sign-in is refused, and a step fails as before. The same holds in an area without the part `connections`: there [an operator lets the failed steps go on](change-secrets.md#the-key-of-a-business-system).

## Take one over from the settings file

An administrator can take over a connection that the settings file names: `POST …/connections/<name>/take-over`. From then on pages change it as every other one, and what the file says of it does not count. Nothing changes for the agents that work with it.

- **Its secrets come along.** The Runtime reads them once more where the file says that they lie, and keeps them encrypted. Nobody sees them. One that is not there does not stop it: the page then says that it is missing, and an administrator gives it. When a key service does not answer, nothing is taken over, because otherwise the connection would stop to work.
- **Not everything can be taken over.** What [a page may not do](#what-a-page-may-not-do) stays with the file: an address inside of your network that `connectionHosts` does not name, `access: machine`, and `test` with systems that are made for each test. `GET …/connections/<name>` says before why not (`takeOver.problem`).
- **It holds until somebody gives it back,** also when the file names another address by then, or no longer names it. To give it back is the way of every setting: `POST …/settings/connections.<name>/back` with `"to": 0`. The secret that was stored is deleted, and the place in the file counts again. When the file leads elsewhere by then, a second administrator has to agree.
- **`locked: [connections]` in the file ends it.** Then the file holds again, with its own places of the secrets. The same happens while the switch `settings` is off. When the page has the connection again later, somebody gives its secret once more.
- `settings write` [writes it into a file](area-settings.md#back-into-the-file) as every other one, with `secret: stored`.

## Take one away

Before you change a connection or take it away, ask who works with it: `GET …/connections/<name>/uses` names every agent and workflow, the reads and actions with which they do it, what begins when something happens there, and the runs that wait for it now. It also names the schedules that [call a web address](schedules.md#call-a-web-address) over it, and says how many people have connected an account of their own with it (`people`). These hold nobody up: schedules stop when it is gone, and go on when there is one with its name again. The accounts of people end with it, and each of them connects theirs again with a new one. The page of a connection and that of an [MCP server](mcp.md) say all of this before you remove it.

**Nobody takes away what a release needs.** While a release that is active needs the connection, or one with runs that are still open, the answer is 409 `in_use` with the names: "The connection "ledger" is in use: refund 1.4.0 needs it." The same holds when it would become one of another kind, and when an agent has it as [an account of its own](identities.md) under another name. First activate a version that works without it, or retire the release, and let its open runs come to their end. Where a second administrator has to agree, it is looked at once more when they do. A release that is only installed does not count: whoever activates it later reads that the connection is not there.

## For other programs

| Request | Does | Who |
| --- | --- | --- |
| `GET /api/v1/areas/<area>/connections` | All connections with their kind, where the secret lies, who gave it, what the last test said (`lastTest`), and how many runs wait for each (`waiting`). With the switch `connections` also whether the settings file names it or a page saved it (`from`), whether tests may reach it (`test`), what people call a database (`system`), and the packages that new runs take and that work with it (`usedBy`) | Builder, operator, auditor, administrator |
| `GET /api/v1/areas/<area>/connection-forms` | The fields of every kind and of every way to sign in, with their words in English and German. They are made from the schema that also reads the file | Administrator |
| `GET /api/v1/areas/<area>/connections/<name>` | The settings of one, which parts of its secret are missing, when it ends (`endsAt`), until when the one before goes on (`oldUntil`), whether that is possible here (`mayGoOn`), the state of the secret of its events (`eventSecret`, with `isMadeHere` when the Runtime gives it to the system by itself), and whether a page can take it over (`takeOver`) | Operator, auditor, administrator |
| `PUT /api/v1/areas/<area>/connections/<name>` | Saves one: `kind`, `settings`, `secret` with its parts, `secretEndsAt`, `test`, `reason`, and `replaces`, the number of the change that you have seen | Administrator, signed in as a person |
| `POST …/connections/<name>/take-over` | [Takes one of the settings file over](#take-one-over-from-the-settings-file): `reason`, and `replaces` as above | Administrator, signed in as a person |
| `GET …/connections/<name>/changes` | Who added, changed or removed it, took it over or gave it back, connected an account, and gave or took away a secret, the newest first. `?before=<number>` goes on with older ones | Builder, operator, auditor, administrator |
| `GET …/connections/<name>/uses` | [Who works with it](#take-one-away), and which runs wait for it | Builder, operator, auditor, administrator. The runs only for who sees all runs |
| `POST …/connections/<name>/try` | [Tests a database](#a-database-is-tested-before-it-is-kept) with settings and a secret that are not kept. Needs the switch `connections` | Administrator, signed in as a person |
| `POST …/connections/<name>/test` | [Tests](#the-test) one. Needs the switch `connections` | Operator, administrator |
| `PUT …/connections/<name>/secret` | Gives another secret: `{ "value": "…" }`, or `{ "parts": { … } }` where there are several and for a worker. With the switch `connections` also `endsAt`, when it ends, and `oldUntil`, so long the one before goes on: moments such as `2027-04-01T00:00:00Z` | Administrator, signed in as a person |
| `PUT …/connections/<name>/secret/end` | Says when the secret ends: `{ "endsAt": "…" }`, or `null` when nobody knows it. For a worker, for the secret of events and for a site of the web with `"part"`. With `"was"`, the end that somebody has seen before, another one since then is not overwritten: 409 with the reason `changed` | Administrator, signed in as a person |
| `DELETE …/connections/<name>/secret/old` | Ends the one before now. `?part=events` for the secret of events | Administrator, signed in as a person |
| `DELETE …/connections/<name>/secret` | Forgets it. `?part=<name>` forgets one of a worker, `?part=events` the one of events, `?part=<site>` the password for a site | Administrator, signed in as a person |

A saved connection is taken away by going back to the settings file: `POST /api/v1/areas/<area>/settings/connections.<name>/back` with `"to": 0` ([area-settings.md](area-settings.md#over-the-api)), as long as [nobody needs it](#take-one-away).
