# Ready connections

A ready connection is a system that many companies have, such as Todoist, with everything that an agent needs to work in it: how one signs in, what can be read and changed, which right each action needs, and what a call looks like. Nobody writes an adapter for it. It is **one description** in the repository, `packages/agent-connectors/apps/<system>/app.yaml`, and what the pages, the checks and the Runtime do with it comes from there.

The first part of this page is for whoever connects a system. The second one, from [What lies where](#what-lies-where), is for developers who add a system or change one.

It works in an area that has the [switch](new-parts.md) `connections`. In Studio it is there when the organisation has the group `cnx`.

## The systems

<!-- systems: written by `bun run catalogue` in packages/agent-connectors -->
43 systems with 1382 actions, of which 568 only read and 814 change something, and 123 starts.

| System | Actions that only read | Actions that change something | Starts | Tried with |
| --- | --- | --- | --- | --- |
| [Algolia](content-systems.md#algolia) | 5 | 3 | 0 | A made-up service |
| [Apollo](visit-systems.md#apollo) | 12 | 14 | 2 | A made-up service |
| [arXiv](content-systems.md#arxiv) | 5 | 0 | 0 | The real system, 31 December 2026 |
| [Asana](work-systems.md#asana) | 24 | 42 | 6 | A made-up service |
| [Box](file-systems.md) | 3 | 8 | 0 | A made-up service |
| [Calendly](message-systems.md#calendly) | 4 | 2 | 0 | A made-up service |
| [ClickUp](work-systems.md#clickup) | 6 | 11 | 4 | A made-up service |
| [Confluence](work-systems.md#confluence) | 21 | 29 | 5 | A made-up service |
| [Confluence Data Center](work-systems.md#confluence) | 20 | 25 | 5 | A made-up service |
| [Contentful](content-systems.md#contentful) | 6 | 11 | 0 | A made-up service |
| [Discord](message-systems.md#discord) | 5 | 13 | 0 | A made-up service |
| [Docusign](signature-systems.md) | 5 | 3 | 1 | A made-up service |
| [Dropbox](file-systems.md) | 3 | 8 | 0 | A made-up service |
| [Dynamics 365](customer-systems.md#dynamics-365) | 17 | 22 | 9 | A made-up service |
| [Freshdesk](customer-systems.md#freshdesk) | 15 | 13 | 2 | A made-up service |
| [GitHub](work-systems.md#github) | 34 | 48 | 9 | A made-up service |
| [Google Maps](visit-systems.md#google-maps) | 9 | 0 | 0 | A made-up service |
| [Google Workspace](google-workspace.md) | 20 | 62 | 3 | A made-up service |
| [Hacker News](content-systems.md#hacker-news) | 5 | 0 | 0 | The real system, 31 December 2026 |
| [HubSpot](customer-systems.md#hubspot) | 45 | 62 | 10 | A made-up service |
| [Instagram](social-systems.md#instagram) | 6 | 6 | 2 | A made-up service |
| [Instantly](social-systems.md#instantly) | 9 | 12 | 1 | A made-up service |
| [Intercom](customer-systems.md#intercom) | 18 | 21 | 4 | A made-up service |
| [Jira](work-systems.md#jira) | 22 | 32 | 6 | A made-up service |
| [Jira Data Center](work-systems.md#jira) | 22 | 32 | 6 | A made-up service |
| [Linear](work-systems.md#linear) | 8 | 11 | 4 | A made-up service |
| [LinkedIn](visit-systems.md#linkedin) | 5 | 5 | 1 | A made-up service |
| [Microsoft 365](microsoft-365.md) | 60 | 128 | 6 | A made-up service |
| [n8n](content-systems.md#n8n) | 4 | 3 | 0 | A made-up service |
| [Notion](work-systems.md#notion) | 11 | 26 | 3 | A made-up service |
| [Salesforce](customer-systems.md#salesforce) | 43 | 54 | 11 | A made-up service |
| [SAP S/4HANA](finance-systems.md#sap-s4hana) | 13 | 11 | 2 | A made-up service |
| [SAP SuccessFactors](people-systems.md#sap-successfactors) | 9 | 2 | 2 | A made-up service |
| [Shopify](finance-systems.md#shopify) | 8 | 4 | 3 | A made-up service |
| [Slack](message-systems.md#slack) | 4 | 4 | 0 | A made-up service |
| [Stripe](finance-systems.md#stripe) | 6 | 6 | 3 | A made-up service |
| [Telegram](message-systems.md#telegram) | 6 | 14 | 0 | A made-up service |
| Todoist | 3 | 6 | 1 | A made-up service |
| [Trello](work-systems.md#trello) | 11 | 38 | 6 | A made-up service |
| [Workday](people-systems.md#workday) | 10 | 2 | 2 | A made-up service |
| [X](social-systems.md#x) | 8 | 5 | 1 | A made-up service |
| [YouTube](social-systems.md#youtube) | 8 | 9 | 1 | A made-up service |
| [Zendesk](customer-systems.md#zendesk) | 10 | 7 | 2 | A made-up service |
<!-- /systems -->

## Set one up

A package names the system, and which actions of it it uses, in their version ([the format](package-format.md)):

```yaml
# connections.yaml
connections:
  to-do: { kind: app, app: todoist, access: itself }
```

```yaml
# ontology/actions/add-task.yaml, only the lines about the connection
connection: to-do
call: { action: make-task, version: "1", values: { priority: high } }     # what is not in "values" comes from the input
key_sent_as: connection                                                  # the description says how our key is sent
```

The [settings of the Runtime](runtime.md) say with which account an area works in it:

```yaml
areas:
  purchasing:
    features: [connections]
    connections:
      to-do:
        kind: app
        settings:
          app: todoist
          sign_in: key
          actions: [find-tasks, read-task, make-task]
          only: { make-task: { project: [6XGgm6PHrGgMpCFX] } }
        secret: { env: TODOIST_KEY }
```

| Setting | What it says |
| --- | --- |
| `app` | The system, by its id in the catalogue. The package names the same one. Otherwise nothing is called |
| `sign_in` | `key`: with a key or a token, which is the `secret`. `channel`: [as the bot with which people of the area talk](message-systems.md#one-bot-for-the-channel-and-the-connection), without a secret of its own. `{ program: { client_id } }`: the area signs in as a program, and the `secret` is the one of the program. `{ certificate: { client_id } }`: [the same with a certificate](#a-certificate-in-place-of-a-secret), and the `secret` is its private key. `{ area: { client_id } }`: [an administrator agrees once for the area](#one-account-for-the-area) on a page of the system. `{ person: { client_id } }`: [each person uses their own account](person-access.md) and agrees once. For these two the `secret` is again the one of the program. `{ service_account: { acts_for: [...] } }`: [a service account that works for the people on a list](#a-service-account-for-the-people-on-a-list), and the `secret` is the file with its key. `none`: [the system knows no account](content-systems.md), so there is no `secret` |
| `actions` | The only actions that this area allows, whatever a package wants. Persons are asked for the rights of these actions and no others. Without it, all are allowed but those that are more private than the rest, such as [what was said in a meeting](microsoft-teams.md#meetings): an area has to name them here |
| `starts` | The only starts that this area allows. When `actions` is there and `starts` is not, none is allowed |
| `only` | Which values a field may have, for the fields of an action that the description names under `bounds`, and for those of a start that it names under `only`. The description says how a list is meant: these values, addresses of these domains, or files in these folders (`of: values`, `mail_domains` or `paths`). For some, what lies in a value of the list is allowed too: a Discord channel stands for its threads, and a category for its channels. On the page of a connection, one list stands for all actions that have the same field, when the catalogue has four or more of them, and an action that somebody allows later gets it too. A button gives each action a list of its own |
| `asks_nobody` | The actions that go out without the yes of a person, although the catalogue [asks for one first](#a-person-says-yes-first). A package can still ask |
| `fields` | What the system needs to know beside that, such as the name of the site or [the branches in which agents may write](work-systems.md#where-agents-may-write) |
| `ca` | Only for a system on a server of the company, such as GitHub Enterprise Server or an own n8n: the certificate of the authority that signed the one of the server, as PEM. Then no other authority counts for the hosts that `fields` names. Without it, those that the [network of the Runtime](models.md#proxy-and-certificates) knows |
| `at_once`, `per_second` | How many calls it gets at the same time, and in a second. The description has a number that suits the system |
| `per_day`, `kept_for_others` | How many calls it gets [in a day](connections.md#the-calls-of-a-day), and how many of a hundred stay for the other programs of the company where the system says how many are used |
| `number_header` | A header in which the system hears [our number of the call](http.md#our-number-in-their-log), such as `X-Correlation-ID`. Without it, nothing of it goes along |
| `made_up` | Only for tests: the address of a [made-up copy](made-up-apps.md). It needs `test` beside `settings` |

The addresses, the way to sign in and the requests stand in the description. The settings refuse an address of your own, so a key can go nowhere else.

**Two accounts of one system** are two connections with two names, each with its own secret: `support-desk` and `sales-desk`. A package says which of them an action uses. They share no token and no line.

A workflow can also begin when something happens over there, such as a task that was finished: [Something that happens in a ready connection](starts.md#something-that-happens-in-a-ready-connection). That page also says how the system sends its events, and where their secret lies (`events`).

### One account for the area

With `sign_in: { area: … }` everything that the area does over there happens with one account, to which an administrator of the area has agreed. It is best an account that belongs to the work, such as `purchasing@example.com`: the account of a person ends when they leave.

1. Register the Runtime as a program at the system, with the address `https://<address of the Runtime>/connect/callback`. It is the same one as for [the accounts of people](person-access.md#settings). Write the `client_id` into the settings, and the secret of the program below `secret`.
2. An administrator of the area opens the system in the Console, **Accounts**, and presses **Connect an account**. The same page has the address `/connect?area=<area>&connection=<connection>&for=area`. It says which system it is and that every agent of the area works with this account.
3. They sign in over there **with the account that the area gets**, and agree. When they come back, the Runtime asks the system whose account it is, and says so on the page. It also says when a right is missing.

| What happens | Then |
| --- | --- |
| A token is near its end, or the system does not take it any more | It is renewed by itself. Several programs on one database renew it once |
| The access is over: somebody ended it over there, or the service does not renew it | The runs that need it [wait](connections.md#runs-wait-until-it-is-repaired), and the operators get the entry `connection.account` until an administrator connects it again. Then the runs go on by themselves |
| An administrator takes it back: `DELETE …/connections/<connection>/account` | The tokens are deleted here, and the next call is refused with `no_secret`. On its own page, the system usually lists the programs that may use the account. There you end it too |
| The administrator who agreed leaves | Nothing: the account is the one of the area |
| The system or the `client_id` in the settings is another one | Somebody agreed to something else, so the account has to be connected again |

The tokens lie encrypted in the table `area_access`, bound to the area and the connection. No route, no log and no record has them. The record of the area says who connected the account and who took it back (`connection.account_connected`, `connection.account_taken_back`).

### A certificate in place of a secret

With `sign_in: { certificate: … }` the area signs in as a program too. The Runtime signs a statement with its own key, and the system checks it with the certificate that an administrator has entered over there (RFC 7523). So nothing goes over the line that somebody could use again.

```yaml
sign_in:
  certificate:
    client_id: the-id-of-your-program
    user: agents@example.com               # only where the program works as one account, such as Salesforce
secret: { file: /run/secrets/crm-key }     # or { env: CRM_KEY }
```

1. Make a key and its certificate: `openssl req -x509 -newkey rsa:3072 -sha256 -nodes -days 365 -subj "/CN=agents" -keyout key.pem -out certificate.pem`.
2. Give the certificate to the program over there. The key stays with the Runtime.
3. Before the certificate ends, make the next pair, enter its certificate beside the first one, and then give the Runtime the new key. A system that knows the key by its certificate needs both files as the `secret`, one behind the other. The page of the system in the Console says so.

Each statement holds for some minutes and is used once. The access that it brings is kept in the memory of the Runtime, used for many calls, and asked for again before it ends.

**An app that is installed** signs in the same way, and there is no certificate to make: a GitHub App gets its key from GitHub. `user` is then the number of its installation, and it stands in the settings as a text.

```yaml
sign_in:
  certificate:
    client_id: Iv23liexample               # of the app
    user: "12345678"                       # the end of the address of the page of its installation
secret: { file: /run/secrets/github-key }  # the file that GitHub gave out
```

The page of the system in the Console says what to do for each of them.

### A service account for the people on a list

Some systems, such as [Google Workspace](google-workspace.md), let an administrator of the organisation give a program its own account that works in the name of people, without asking each of them. A shared mailbox or a calendar of a team is reached like this, and nobody has to sign in again when a person leaves.

```yaml
sign_in:
  service_account:
    acts_for: [service-desk@example.com, bookings@example.com]
```

- **Over there, its key opens the account of everybody** in the organisation, for the rights that an administrator has entered. The system does not hold it to a few people. The Runtime does: it asks for access only in the name of an address in `acts_for`, whatever a package, an agent or a text from outside wants. Every other name is refused with `value_not_allowed`, before anything is sent. Keep the key like the password of an administrator.
- Every action of such a system has a field that says in whose name it happens, such as `person`. Without it, the first address of the list is meant. A connection of another kind works with one account, so there the field may only name this account.
- Each call asks for the rights of its own action and no others. The page **Accounts** has the list of rights to copy for the administrator over there. An access lasts an hour and is asked for again by itself.
- A test asks for each right, and tries up to 100 addresses of the list. It finds a right that is missing, a mailbox that is gone and a key that was taken back.

### Mailboxes beside the own one, and for a program

In some systems, such as [Microsoft 365](microsoft-365.md), an account gets into more than its own mailbox, and a program that signs in without a person has none of its own. The settings name those in which the agents of the area may work:

```yaml
sign_in:
  program:
    client_id: 0f1e2d3c-4b5a-4968-8776-655443322110
    acts_for: [service-desk@example.com, invoices@example.com]   # at least one, for actions that need a mailbox
# or, beside the mailbox of the account itself:
sign_in:
  person: { client_id: 0f1e2d3c-4b5a-4968-8776-655443322110, acts_for: [invoices@example.com] }
```

- An action that has the field `mailbox` works in the one that it names. Without the field, a program works in the first one of the list, and an account of a person or of the area in its own.
- Every other name is refused with `value_not_allowed`, before anything is sent. That holds too when the system itself would let the account in.
- The rights follow the list. Without a mailbox beside the own one, no right for shared mailboxes is asked for. A program needs the right under the name that it has for programs. The page **Accounts** shows the list as it is.
- A test looks into up to 100 of them, without changing anything.

### What is missing, before the first run

A connection asks for the rights of the actions that its area allows, and no others. The Runtime finds out what the account may do when an administrator connects it, when somebody tests it, and once a day by itself. This changes nothing over there. So a missing right shows before an agent needs it:

- **When a release is installed or activated**, the answer has `missingAccounts`, the command prints them, and the page of the release shows them: the connection, whether an account is missing, is over or lacks a right, the right in words, and the page of the system where its administrator gives it. It also names each action and start of the release that the settings of the connection do not allow (`notAllowed`), such as the one that takes a draft back, and a connection that leads to another system than the one of the release (`madeFor`). The release can be activated all the same, because the other steps work.
- **The page of a connection** marks what a release does there and the settings do not allow, under "Used by".
- **The operators have the entry `connection.account`** for as long as a release that is in use needs what is missing. It goes by itself when it is repaired.
- **The test of a connection** (`POST /api/v1/areas/<area>/connections/<connection>/test`) asks at once. It answers [the questions of every test](connections.md#the-test), whose account it is, and `code` when something is wrong: `rights_missing`, or why the system could not be asked. `GET …/connections` shows what the last test has found.
- **In a run**, a call for which a right is missing does not leave when the system has told which rights there are. The step says the right and the page.

Some systems do not say which rights a key has. Then nothing is named before, and the step says it when the system refuses.

An older Runtime, without this kind, refuses a package that uses it when somebody installs the package. It never runs half of it.

## Choosing it in Studio

Nobody has to write these lines. On the picture of a workflow, **All parts**, **Ready connections** opens the catalogue. It finds what has to be done by the task ("send a mail") or by the system, and asks what belongs to it:

- **Connection.** One that the project has already, or a new one: its name, and whether the area has one account or each person their own.
- **Title and name** in the project.
- **What goes in.** What the system needs is ticked and stays so. Whoever uses the action can fill in the fields with a check mark, and no others.
- **What comes back.** A field without a check mark never reaches the project. A list also has a longest length.
- **Fields of your company.** For systems in which every company adds its own ([below](#fields-that-a-company-has-added)). A [connected Runtime](connect-studio.md#the-fields-of-the-company) looks up which there are, and a new record gets those that the company needs in it. An action for any kind of record asks for the kind first, and is for that one alone afterwards. Without a Runtime, or for a field that the list does not have, **Write a field yourself** takes its name and what it holds. A read or an action that is there already has the same choice: **Fields of your company** on its page.
- **Also add …, which takes it back.** An action that another one undoes comes with that one.

**Add to the project** writes all of it as one change, so one undo takes it away. A read is ready then. An action is a draft: how much it may do, who approves it, which record it is about and how one sees that it has happened are decisions, so nobody fills them in, and the check asks for them. A start goes to the workflow on the page.

**Choose from Jira.** Where a value names something that your company has set up in the system, such as a project, a state, a label, a board or a database, the field has a button with the name of the system. A [connected Runtime](connect-studio.md#the-fields-of-the-company) asks what there is, and you choose from the list. The button stands beside a value of the call, of a step and of a start, and beside the values that an input may have. What the value belongs to, such as the project of a state, comes from the package. When the package leaves it open, the list asks for it first, and it does not go into the package. The package keeps the name. When two have the same name, or when the system only takes a number, it keeps the number. What the system does not name any more stays in the field until you take it out. Without a Runtime you write the name yourself, as before.

A step gets one in the same way: **New…** in its list of reads or actions, then **Take one from a ready connection**.

The forms and [the editor](code-editor.md) know what the systems of the project can do. They offer its actions, its starts and their fields. The form writes the newest version beside the action, and never changes it afterwards by itself.

[Studio's assistant](assistant.md#when-a-step-needs-a-system-that-is-not-there) looks in the same catalogue when a sentence needs a system that the project does not have. It shows what fits on a card, and **Use it** brings it into the project.

## The pages in the Console

**Connections** (`areas/<area>/connections`) is there for administrators, operators, builders and auditors of an area with the switch `connections`.

**The catalogue** has every system, those that the area uses first. The search finds a system by its name and by the task, in English and German: "send a mail", "Aufgabe abhaken". What it finds within a system is a link to that action. The kinds (office, tickets, customers, …) make the list shorter. A system that is pressed shows below which connections of the area lead to it: whose account each has, which actions it allows and which of them ask a person, when an agent or a workflow worked with it the last time, and a test. **Ask for another system** says what works without the catalogue, and makes the words of a request to copy. Nothing is sent from there.

**The page of a system** (`…/connections/ready/<system>`) has five parts. With several connections, somebody chooses which one they look at.

| Part | What it shows |
| --- | --- |
| **Actions** | Each action: whether the area allows it, whether it changes something and can be undone, whether a person is asked before it, and which right it needs over there. The chosen one in full: its fields, its limits, which action takes it back or why none does, what happens after a lost answer, an example with made-up data, and the page of the vendor. Below stand the [starts](#a-start). A right that is missing stands beside, with the link for whoever gives it. With a connection for tests, the chosen action can be [tried here](#try-an-action-on-its-page) |
| **Accounts** | Each connection: how it stands, whose account it is, who agreed and when. An administrator connects an account, connects it again and takes it back. Where each person has an account of their own, everybody does this for themselves. Of a service account, it lists the addresses for which it works. **Set up a connection** says which rights the program or the key needs, what each is for and how many of them an administrator over there has to agree to, and has the lines for the settings file to copy |
| **Test** | What the last test found: whether the sign-in works, whose account it is, and whether it may do everything that the area allows. Administrators and operators test one or all. An administrator can also [check everything](check-a-connection.md#from-the-page-of-a-connection): each action with the account of the connection, and the day of the last check stands beside it |
| **Used by** | The agents and workflows of every package in use, what they do there, which action only takes another one back, and what begins when something happens there |
| **Changes** | Who connected the account, took it back, or gave another secret, as the record of the area says it |

Which actions a connection allows stands in the settings file, so the page shows it and does not change it.

"Tried with a made-up service" means that nobody has reported yet that the system works with a real account. The description says so in `tried_with`. "Tried with a real account" (or "with the real system", where nobody has an account) says when somebody [checked it](check-a-connection.md), and names what was not seen to work there.

## Try it

### Try an action on its page

A builder, an operator or an administrator of the area can try each action before a package has it. The page of the system has the form **Try it** beside the list of its actions, with values from the documents of the system. **What came back** has a line for each try as long as the page is open: which values were different, and the first thing that the system gave, such as the number of a commit, or why it was refused.

A list of entries stands as a table, such as the cells of a workbook with what stood there before and what stands there now. What all entries have in common is said once below it. Under a change that can be taken back stands a link to the action that does it. Its form has all values already, so one more press puts back what was there. When somebody has changed it over there since, the system or the action refuses, and nothing is overwritten.

It needs two lines in the settings: the area is there for tests, and so is the connection. Where one of them is missing, the page says which.

```yaml
areas:
  try-out:
    forTests: true
    features: [connections]
    connections:
      code: { kind: app, settings: { app: github, sign_in: key }, secret: { env: GITHUB_TEST_KEY }, test: true }
```

- **An action is really done**, in the system behind this connection: once for each press, also when the answer gets lost and somebody presses again. Take an account for tests over there, or a [made-up copy](made-up-apps.md).
- **All limits hold:** the actions and values that the settings allow, the branches of [GitHub](work-systems.md#where-agents-may-write), the pace, the [content checks](content-checks.md). An action that the settings do not allow can be tried too: it shows the words of the refusal that an agent would get.
- **What [asks a person first](#a-person-says-yes-first) asks here too.** Whoever tries it sees what would come of a yes, and answers. Nobody else can answer for them. In real work, a person whom the package names is asked.
- **Where each person has an account of their own,** it is done with that of whoever tries it.
- **A field for a file** takes a name, such as `plan.txt`. A small made-up file with this name is sent. The area needs the switch `files` for it.
- Of a list, the first 20 entries are asked for.
- It is a run like every [try of a draft](try-a-draft.md): it has a record, says who pressed, and is deleted after 30 days. When nobody looks at the page any more, one that still waits is ended after five minutes, and nothing more is sent.

For a program: `connections.tries.start`, `connections.tries.look` and `connections.tries.answer` in the [routes of the Runtime](runtime-openapi.json). Only a signed-in person may call them, and no access key.

### Try it without a Runtime

[`try-read`](runtime.md) needs a file with the same words, no running Runtime, and changes nothing:

```yaml
# to-do.yaml
kind: app
settings: { app: todoist, sign_in: key }
secret: { env: TODOIST_KEY }
```

```sh
try-read --connection to-do.yaml                    # tests the connection: Todoist takes the account. It is "Mia Member" (2671355).
try-read --connection to-do.yaml --read ontology/reads/open-tasks.yaml --input '{"order":"LO-4711"}'
```

When an account is connected on a page (`area` or `person`), the secret in this file is an access token of that account.

[`nexgile-agents dev`](dev.md) takes the same lines in `.nexgile-dev.yaml`, and prints them when they are missing. In [tests of a package](tests.md), `test: { worlds: "http://127.0.0.1:4154/_dev/worlds", system: todoist }` gives each test a Todoist of its own. With `sign_in: { area: … }`, write `account: mia` beside `system`: nobody can agree on a page during a test, so the place that makes the system gives this account. A test can let one call go wrong by the action that makes it. Where a system has one address for all changes, as Todoist has, the fault meets the next change of any kind.

## What lies where

| File | What it is |
| --- | --- |
| `packages/agent-connectors/apps/<system>/app.yaml` | The description, in English and German. It is the only place where the system is described |
| `packages/agent-connectors/apps/<system>/examples.yaml` | What the system gets for each action and what it answers, and sentences with which people look for the actions |
| `packages/agent-connectors/apps/versions.json` | A checksum of each version of each action. A version that was changed is found by it |
| `packages/agent-connectors/apps/app.schema.json` | The form of a description, for the editor: it completes names and marks mistakes |
| `packages/agent-connectors/src/catalogue/files/` | The descriptions and their examples as modules, one for each system, so a page loads only what it shows (`loadSummaries`, `loadApp` and `loadExamples` of `src/late`). `bun run catalogue` writes them |
| `packages/agent-connectors/src/schema/` | The form, with the words for each mistake. `parts.ts` has what a page needs of it, without the library of the checks |
| `packages/agent-connectors/src/calls/` | How a request is made from a description, and an answer is read. Pure functions: nothing here calls anybody |
| `packages/agent-connectors/scripts/guide.ts` | The table of rights in the guide of a system, `docs/agents/<system>.md`, between its two marks. `bun run catalogue` writes it |
| `packages/agent-connectors/src/run/` | Functions for the few actions that HTTP alone cannot say |
| `packages/agent-spec/src/apps/entry.ts` | How an action becomes an entry of a project (`entryFromApp`, `startFromApp`). Decisions stay open |
| `apps/web/src/studio/ready/` | Choosing it in Studio: the search, what goes in and comes back, a new connection |
| `packages/agent-runtime/src/connectors/app/` | The way to the system: it sends what the description says, with the sign-in of the area or of the person |
| `packages/agent-runtime/src/connectors/area/` | The account of the area (`AreaAccess`), and how each ready connection stands (`ReadyConnections`) |
| `packages/agent-runtime/src/connectors/consent.ts` | What the accounts of areas and of people have in common: the way through the service, renewing, one renewal at a time |
| `apps/agent-console/src/systems/` | The pages in the Console. They have the catalogue in them, and ask the Runtime only for what holds in the area |
| `packages/agent-runtime/src/connectors/app/__tests__/app-tests.ts` | The list of tests that every system passes, from its description and its examples |
| `packages/agent-runtime/src/connectors/app/__tests__/made-up/refusals.ts` | What each system says when it refuses, in its own words, and what that means. `refusals.test.ts` holds every description to it |

## Add a system

1. **Read the documents of the vendor today**, not a page from memory. Write the day into `docs.read`. For each call that changes something, find out what the vendor does when the same call comes twice, because an answer can get lost.
2. **Write `apps/<system>/app.yaml`.** Take [Todoist](../../packages/agent-connectors/apps/todoist/app.yaml) as the example. An editor that knows YAML shows the form.
3. **Write `examples.yaml`**: at least one example for each action, with the request and the answer from the vendor's documents and made-up people (addresses that end in `.test`). When a function makes several requests, the others stand in `then`. What is asked for the fields of a company stands in `fields_of`, and for further kinds of records in `others` there. An example is the test of its action.
4. **Run it:**

   ```sh
   cd packages/agent-connectors
   bun run catalogue     # reads every description, says what is wrong, writes the modules
   bun test ./src        # every example against its description, the search with your sentences
   cd ../agent-runtime
   bun test src/connectors/app/__tests__/every-app.test.ts     # the common list, against a made-up copy that is made from your examples
   ```

   The common list needs no line for your system. It sends every example, and looks at what the Runtime makes of a missing right, an ended token, too many calls, a lost answer, pages, and a key that must not show up anywhere.

   Only `refusals` needs lines of its own, in `__tests__/made-up/refusals.ts`: for each entry the answer from the vendor's documents and what it means. Write them from the documents, and not from your description. A test that takes the meaning from the description agrees with a mistake in it, and an agent then tells people to ask for a right that would not help.

5. Write `tried_with: made_up_service`, and [its round](check-a-connection.md#for-developers) for the check with a real account. Nobody writes `real_account` by hand: [`bun run connection:prove <system>`](check-a-connection.md) does it, with the day in `tried`, after it has seen everything work. The pages say which of the two it is.

## The description

```yaml
id: todoist
name: Todoist                      # as the vendor writes it
group: office                      # office, tickets, customers, finance, files, messages
short: { en: "Tasks, projects, comments", de: "Aufgaben, Projekte, Kommentare" }
words: { en: [to-do list], de: [Aufgabenliste] }     # what people call it
docs: { url: "https://developer.todoist.com/api/v1/", read: 2026-12-28 }
tried_with: made_up_service
addresses: { api: "https://api.todoist.com/api/v1" }
```

An address can hold a field that an administrator fills in: `https://${settings.site}.example.com`. `settings` then says what `site` is. By itself such a field takes only letters, digits and hyphens, so nobody can lead the calls to another host. An address that `stores` names is a place that keeps files for the system, `stores: [files]`: only the link that the system has given is called there, with `GET`, or with `PUT` or `POST` and `bytes` to put a file or a part of a large one there, and it never gets the sign-in. When such files lie at many hosts below one name, the address of the store begins with `*.`: `https://*.files.example.com`. No other address can do that. For a system on the servers of the company the field is the whole host: when every address begins with `https://${settings.host}` and a `/` or nothing follows, a `pattern` can allow a port and a path too, `tools.acme.test:8443/jira`.

**The same system on a server of the company.** Some systems can be bought to run yourself, with the same actions. Then one description serves both, and `own_server` says what is different there:

```yaml
settings:
  host: { title: { en: Your own server, de: Ihr eigener Server }, example: tools.example.com, pattern: "^([a-z0-9-]+\\.)+[a-z0-9-]+$", optional: true }
own_server:
  setting: host                                      # without an entry there, the system of the vendor is meant
  docs: https://developer.example.com/own-server
  addresses: { api: "https://${settings.host}/api" } # every address of the vendor, in its place, and more when the server needs them
  key: { from: "https://${settings.host}/keys" }     # each way to sign in that `sign_in` has: `key`, `consent`, `certificate`
  rights_page: "https://${settings.host}/apps"
```

`stores`, `headers` and `account` can stand there too. In every address a setting has to stand, so that no call of such a connection goes to the vendor by mistake, and an address whose setting is empty is not called at all. What one server has and another one not, a function finds out by asking (`src/run/github/server.ts` does), and refuses with the words of the server. A system whose own servers have other actions or another way to sign in has a description of its own for them, as Jira and Confluence do.

### Sign-in and rights

`sign_in` has one or more of these ways. A system that tells everybody the same has `sign_in: { none: true }` and no other way: there is no secret, nothing has a right, and no action changes anything. Its `account` is only the question that tests the connection, and `id` is a place that the answer has whenever it comes from this system. `as_xml: true` is for an answer in XML.

| Way | When |
| --- | --- |
| `key` | An administrator pastes a key or a token. `as` says how it goes over the line: `bearer`, `{ header: X-Api-Key }`, `{ header: Authorization }` for a key that stands there without a word in front of it, `{ header: Authorization, with: 'OAuth app="${settings.app_key}", token="${key}"' }` for one that stands there beside a setting or behind a word of the system (`with: "Bot ${key}"`), `{ path: /bot }` for a key that is a part of the address, `{ header: X-Goog-Api-Key, in_address: { name: key, at: [maps] } }` for a system of which these addresses know no header and take the key only behind the "?", `{ header: X-N8N-API-KEY, signs: { at: [hooks], title: {…} } }` for a system of which these addresses take no key at all: each request there brings a token for five minutes (JWT, HS256) that a second word of the secret has signed (`signing_key`), a connection does without this word, and then nothing goes there, `{ header: X-Algolia-API-Key, asks_itself: /1/keys }` for a system that tells at `/1/keys/<key>` what a key may do: `account` asks for `/1/keys`, and the key is put behind it only when the request leaves, so it stands in no record, `{ basic: "${settings.mail}" }` for a key that is the password, or `user` for a key that stands in the place of the name |
| `channel` | `true`: the bot of the [channel](channels.md) with the same id signs in with the key that it has there. It is a program: a right with `of_program: null` is not for it, and an action that needs one says that a person has to sign in |
| `consent` | A person agrees on a page of the system (OAuth 2.0 with PKCE). This connects each person, and also one account that belongs to the area. It asks for the rights of the chosen actions. A system with one right for everything has it in `scope`, which can name a setting: `https://${settings.site}.example.com/use offline_access`. For a service that does it otherwise: `asks_rights: false` when whoever registers the program gives the rights to it, `extra` for more in the address of the page, `told_in: nowhere` when what comes beside a token about its rights cannot be used and `told_in: permissions` when they stand there in place of `scope`, `answer_at` when the answer for a code stands at another place than the top, `asks_in: json` when the service takes no form, and `pkce: false` when it refuses the fields of PKCE |
| `program` | The area signs in as a program, without a person (client credentials). `asks_rights: true`: the rights of the actions are asked for with the token; without it, whoever registers the program gives them to it. `in_header: X-Api-Token` is for a system that wants the token in a header of its own, and not behind `Bearer`. `extra`: more that the system wants to hear with this question, such as for which company the program works: `{ box_subject_type: enterprise, box_subject_id: "${settings.enterprise}" }` |
| `certificate` | The same, with a statement that the key of the program has signed (RFC 7523). `as: client`: it stands for the secret of the program. `as: grant`: it is the permission itself, for one `account`, which the settings call `user`. `algorithm`, `certificate_as`, `audience` and `seconds` say what the system wants to read in it. `scope` goes beside it, or with `scope_in: token` inside of it. `as: bearer` is for an app that somebody has installed: the statement goes in the header, `token_url` has the installation in it as `${account}`, `account.pattern` says what it looks like, and `answer: { token, ends_at }` where the access and its end stand. `as: saml` is for a service that takes a signed SAML 2.0 statement (RFC 7522) in place of a token: `statement` says who writes it (`issuer`), what it says (`says`) and what the form of the request needs beside it (`beside`). `makes_key` is what somebody presses over there when the system makes the key itself, such as Docusign: the page then speaks of that button and of no certificate. `agree` is the page on which the user of a `grant` agrees once, with `{client}` and `{callback}` in its address: the page of the connection makes the whole address, to copy for that user |
| `service_account` | A program works in the name of people whom the settings list (a signed grant, RFC 7523). `person` names the field that says in whose name: every action and every start has it, as a text with `format: email` that can be left out. `from` is the page about making its key, and `page` the one where an administrator enters its rights |

**What a key may do.** `rights` beside `key` says what we know of it: `all` when it may do everything that its owner may, `not_told` when the system does not say, and `{ told_at: acl }` when the answer to `account` has the list of its rights at this place. Then the test of the connection names the rights that are missing, and says when the key may do more than the connection allows. `first` names a smaller key that opens some of the actions. The form asks for it before any other, and a new connection allows only what it opens:

```yaml
key:
  as: { header: X-Algolia-API-Key, asks_itself: /1/keys }
  rights: { told_at: acl }
  first: { title: { en: Search API Key, de: Search API Key }, rights: [search] }
```

A service that has no refresh token renews an access with itself. `renews_itself` in `consent` names both questions, which it answers to a `GET`: `change` makes a long access of the short one that a code gives, and `renew` gives a long one a new end. `after` says how old an access has to be for that. It is renewed as soon as it is used after this time, so one that is used now and then never ends:

```yaml
renews_itself:
  change: { url: "https://graph.instagram.com/access_token", grant: ig_exchange_token }
  renew: { url: "https://graph.instagram.com/refresh_access_token", grant: ig_refresh_token }
  after: 25h
```

`rights` lists the rights with a title for people. A larger right names the smaller ones that it has in it (`includes`), so a connection asks for as few as possible. `larger_plan: Enterprise` marks one that only accounts with this plan have. Where a service refuses the whole sign-in for the sake of such a right, `optional_as: optional_scope` in `consent` says the name behind the `?` with which these are asked for beside the others: an account without the plan signs in all the same, and the page names the right that is missing at the actions that need it. `by_administrator: true` marks one to which a person cannot agree alone: the page of the actions says it, so that an administrator agrees for the whole company before the people connect their accounts. `by_vendor` marks one that the vendor gives only to programs that it has let in, with the page that says how to ask for it: the page of the actions, the guide of the system and a refusal name it. `rights_page` is where an administrator of that system gives a right. `account` asks whose account it is. It changes nothing, so it is the test of a connection too. Where a right has another name for a program that signs in without a person, it says so with `of_program`. `of_program: null` is a right that only a person can have, so an action that needs it is refused for a program. When a program can have the right and yet cannot do this one thing with it, the action says `person_only: true`. `account: { …, of_program: itself }` says that a program has no account over there that it could ask for.

An action whose field changes what it needs says so with `right_with`: `right: Mail.Read` and `right_with: { mailbox: Mail.Read.Shared }` asks for the second right in place of the first when the input names a mailbox. `acts_for` names this field for the whole system, with a title for people and `looks`: requests that change nothing and show whether the account gets into such a mailbox.

`right_too` names a right that a function uses when the connection has it anyway, because something else that the area allows needs it. Nobody is asked for it because of this action. Without it the function does the same and says less: a change in a Google document names who else has written into it only where the connection may read Drive as well.

```yaml
acts_for:
  field: mailbox                   # a text with format: email that can be left out
  title: { en: Mailboxes, de: Postfächer }
  looks:
    - { right: Mail.Read.Shared, request: { method: GET, path: "/users/{mailbox}/mailFolders/inbox" } }
```

### An action

```yaml
finish-task:
  version: "1"
  title: { en: Finish a task, de: Eine Aufgabe erledigen }
  words: { en: [tick off, mark as done], de: [abhaken] }
  docs: https://developer.todoist.com/api/v1/#tag/Sync/Tasks/Close-task
  changes: true                    # an action of a package. False: a read
  undo: reopen-task                # or null: nothing takes it back, and then `no_way_back` says why
  repeat: key                      # what a second time does, see below
  right: data:read_write
  record: "task/{task}"            # a read and a change with this name are about the same record
  input: { type: object, properties: { task: { type: string, title: Number of the task } }, required: [task] }
  output: { type: object, properties: {} }
  request: { method: POST, path: "/tasks/{task}/close", headers: { Idempotency-Key: "${run.key}" } }
```

**A change without a way back says why.** Where `undo` is `null`, `no_way_back` names the reason, and the page of the system shows it as a sentence:

| `no_way_back` | What it means |
| --- | --- |
| `sent` | Other people have it then, such as a mail |
| `gone` | What it removes is gone for good |
| `bin` | What it removes lies in the bin of the system, where a person can fetch it |
| `before` | Somebody may have changed it since. The action itself puts the values of before back |
| `history` | The system keeps the version of before, and a person can go back to it there |
| `one_way` | There is no way back from there in the system |
| `by_hand` | Whoever may do that removes it in the system |
| `takes_back` | It takes back another action itself |
| `spent` | What it costs is spent then |

**Each field has a `title`**, because people choose the fields by it, in Studio and in the Console.

**What an administrator can hold to a list** stands under `bounds`, by the name of the field: `{ channel: { of: values, needed: true, within: above } }`. With `needed`, nothing is sent while there is no list. `within` names a function of the system that says in what a value lies, from the nearest place to the farthest: a thread in its channel, and that one in its category. When one of these is on the list, the value may go too. The function only asks. It says nothing for a value that is not there or that the account does not see, so such a value is refused.

**A system with many actions puts them under headings.** `parts` of the system names them in their order, and `part` of each action names one of them:

```yaml
parts:
  files: { en: Files, de: Dateien }
  tables: { en: "Excel: sheets and tables", de: "Excel: Blätter und Tabellen" }
actions:
  make-folder: { part: files, added: 2027-01-15, ... }
starts:
  row-added: { part: tables, ... }
```

A start may name a heading too. The page of the system shows it then when somebody has chosen this heading.

`added` is the day on which an action came into the catalogue. The pages mark it as new for 90 days.

**Null empties a field.** An optional field that a package does not give, or gives as `null`, counts as not there, and the change leaves it alone. When a package can empty it, the field says `nullable: true`, and the action has a function that takes `null` for "empty this".

**What a request can name.** `${input.x}` is a field of the input, `${settings.x}` one of the settings, and `{x}` in a path a field of the input, written so that it cannot climb out of its part. `${run.key}` is our key against repeats, `${run.uuid}` the same as a UUID, `${run.uuid4}` as a UUID of the kind that is drawn by chance, for a system that takes no other, `${run.attempt}` the number of the attempt, and `${run.version}` the version that the record must still have. `${made.x}` is a value that [a function has made](#when-http-cannot-say-it) from the input. A field whose value is only a reference to something missing is left out. Nothing that comes from an input or a model can stand in a header. `headers_else` says what a header says when there is no value for it: `{ If-Match: "*" }` for a system that would otherwise make a new record with a change.

**What a second time does** (`repeat`). Find it in the vendor's documents:

| Value | Means | What follows |
| --- | --- | --- |
| `key` | The system knows our key, and does the work once | The request sends `${run.key}` or `${run.uuid}` |
| `look` | The system takes a mark of ours, and we can look for it | The request sends `${run.attempt}`, and `look` says how it is found again. When the answer also has entries of others, `mark` names the place in an entry where our mark stands. A system that takes the number of a new record from us gets `${run.uuid}`, and `look` asks for the record with this number. When one request cannot say whether it was done, such as for an answer in a conversation, `look` names a function in `code`, which only reads and gives what it found as a list |
| `never` | Nobody can tell | After a lost answer a person looks. It is never sent again by itself |

`unseen: true` stands beside `never` or `key` when no read of this system shows afterwards what was done, as for a message of a Telegram bot, or only one for which the connection need not have the right, as for a message in Teams. Then the yes of the system is the whole proof. The `check` of a package is not asked, because whatever it reads proves nothing. When every answer is lost, a person says in the inbox what is there. `unseen: { without: [page] }` says it of the calls that give none of these fields, such as a post in somebody's own name on LinkedIn, and it can stand beside `look` too.

#### A person says yes first

What everybody can see, what goes to many people and what is gone for good waits for a person, also when a package asks nobody. The description says so, and why:

```yaml
asks_first: [{ because: public }]                                            # every time
asks_first: [{ because: many, when: { field: to, more_than: 1 } }]           # only for more than one receiver
asks_first: [{ because: public, when: { field: shown_to, is: [everybody] } }]
asks_first: [{ because: strangers, when: { see_each_other: [to, cc] } }]      # everybody in these fields reads the addresses of the others
```

`because` is `public`, `many`, `deletes`, `rights` (it changes who may do what), `costs`, `starts` (it starts something over there that does more than the action itself, such as a workflow) `team` (a whole team works with what it changes, such as a sprint) or `for_good` (nobody can ever bring it back, such as a person who is forgotten), and `strangers` for what people get together who may not know each other. `when` looks at one field of the input: `more_than` counts the entries of a list or takes a number, `is` names values, `given: true` means that the field says anything, and `given: false` that it says nothing, for a system that then takes a value of its own. With several entries, each one that holds is a reason. The check of the description refuses a condition that no input can meet.

`strangers` stands beside `see_each_other` alone, which names the fields with email addresses that everybody reads who gets it. It asks only about an action of an agent, and only when [the people in them do not know each other](who-gets-it.md#people-who-do-not-know-each-other). Hidden copies do not belong there.

The [gateway](gateway.md#approvals) asks then, and the person reads the reason. Those decide whom the approval of the package names. Where it names nobody, those who answer for the action (`owner`) are asked, and the operators when no answer comes. Nobody is asked a second time when the package asks already. Only an administrator of the area lets such an action go out without a yes: with `asks_nobody` in the settings of the connection, action by action, or on the page of the connection under "Without asking a person first". A connection that is there already gets one more only when a second administrator agrees. For `for_good`, nobody can let it go: the settings refuse it, the page does not offer it, and also where a package lets people decide alone about [something of their own](approvals.md), somebody else says yes.

**What an area has to name.** `when_named: true` marks an action that is more private than the rest of its system, such as the notes of a meeting. "Everything" does not open it: the settings of the area name it in `actions`, or somebody ticks it on the page of the connection, which says so beside it. The right for it is asked for only then.

An action that was there without `asks_first` gets it only with a [new version](#change-an-action-or-a-start), so that a release behaves as it was tested. Only `strangers` may be added to a version that is there: an agent hears it before anybody is asked.

#### Whether somebody has answered already

An action that answers a customer names in `answered` a function that says who else of the company has written to them, so that they do not get [two answers](observations.md#when-somebody-else-has-answered-the-customer):

```yaml
answer-customer:
  changes: true
  answered: { code: answered-since, shown_by: [read-conversation] }   # the reads of this system that show the conversation
```

The function stands in `ANSWERED` of the system's file in `src/run`. It gets the input and `ask` as the one in `prepare`, `since`, and in `ours` what this piece of work has written there itself, each with our number, its time, its input and the answer of the system. It only reads, and gives through `answersOf` (`run/answered.ts`):

| Field | Says |
| --- | --- |
| `conversation` | The number by which a read of `shown_by` names the conversation |
| `answers` | Up to ten messages, the newest first: `message` (its number, as these reads give it), `by` (`null` when the system does not say it), `at`, and how the `text` begins |
| `oursAt` | When this piece of work has written there last |

- **Only what the customer gets counts.** Leave out notes for colleagues, drafts, what was passed on to somebody else, and what the system writes by itself.
- **Ours is found** by our number where the system keeps it with the message (`mark`), by the number that the system gave for it, or by its words and its time.
- **It is asked at first without `ours`**, and a second time with them when something was found. So mostly it is one request.
- The `right` of the action has to hold for these reads too. When the account may not read there, nobody can tell, and the answer goes out as before.
- An action that was there without `answered` can get it at any time, because it takes the same input and gives the same answer. So it holds for releases of before as well.

[Which systems have it](customer-systems.md#has-somebody-answered-already), and what each counts.

#### Whether the time of an appointment is free

An action that makes or moves an appointment names in `appointment` a function that says when it is and who is busy then, so that [nobody gets the hour of somebody else](appointments.md):

```yaml
make-event:
  changes: true
  appointment: new-time
```

The function stands in `APPOINTMENTS` of the system's file in `src/run`. It gets the input, `ask` as the one in `prepare`, `now`, and in `ours` what this piece of work has written there itself, so that its own appointment does not stand in its way. It only reads, and gives through `appointmentTimes` (`run/appointments.ts`):

| Field | Says |
| --- | --- |
| `dates` | From when until when it is. Of a series the dates of its first eight weeks (`datesOfSeries`) |
| `before` | When it was until now, for one that is moved |
| `zone`, `looked` | By which clock people read it, and from when until when the calendars were asked |
| `invites` | Whether somebody is invited |
| `calendars` | For each calendar, guest and room that the account may see: when it is `busy`. Never what stands there |
| `takes` | Every calendar, guest and room that the appointment takes, also one that nobody can see. By these the Runtime tells that two agents want the same hour at the same moment |

- **Null when there is nothing to look at**, such as a change of the title alone, a whole day, or a time that the system itself will refuse.
- **Who cannot be seen is left out.** When the system does not answer at all, the action waits and is tried again.
- **It looks some days further**, so that the agent hears when all of them are free.
- An action that was there without `appointment` can get it at any time, because it takes the same input and gives the same answer. So it holds for releases of before as well.

#### Whether it came back

An action that sends a mail names in `came_back` a function that says later which of them did not arrive ([Mails that came back](came-back.md)):

```yaml
send-mail:
  changes: true
  came_back: { code: came-back, same: [mailbox] }   # asked once for all that went from the same mailbox
```

The function stands in `CAME_BACK` of the system's file in `src/run`. It gets `ask`, `since`, and in `sent` what has gone out, the oldest first, each with our number, its time, its input and the answer of the system. It only reads, and gives for each that came back:

| Field | Says |
| --- | --- |
| `attempt` | Which of them |
| `at` | When the system said so |
| `isLate` | `true`: the system goes on trying |
| `why` | `no_address`, `full`, `too_large`, `refused`, `not_reached` or `other` |
| `who` | Whom it did not reach, as far as the system says it |
| `said` | What the other side has said, in its words |

- **For a system with a mailbox** `reportIn` reads a report ([RFC 3464](https://www.rfc-editor.org/rfc/rfc3464)), and `reportedOf` says which of ours each is about (`run/came-back.ts`). A report that names another mail is left out: everybody can write our address as the sender.
- **When the account may not read there**, throw the refusal. Nobody can look then, and the page says so. An empty answer would say that all arrived.
- **Who gets it** stands in the fields that `bounds` holds to domains (`of: mail_domains`). By them the Runtime knows later that a mail goes to the same address again, whatever a package calls its own fields.
- The time for it is the one of a read. An action that was there without `came_back` can get it at any time, and it holds for releases of before as well.

#### What stands below it

What the company has [below each of its emails](below-emails.md) is written there by the action itself. It names the field with the text of the email:

```yaml
send-mail:
  changes: true
  code: send-mail
  below: text      # the words of the company come under the text of this field
```

The function gets the words as `parts.below`, and nothing when there are none. It writes them with `wordsWith` into a plain text and with `htmlWith` into a page (`run/texts/below.ts`). It writes them as the last words of the letter, above what it quotes. Only an action whose text goes
out as an email has `below`: where the same action can also answer in a chat, or where the system puts a design of its own around each email, it does not. An action that was there without it can get it at any time, and it holds for releases of before as well.

#### What the person sees before the yes

A template with its values, twenty receivers of whom two want no mail, a lead for which a customer is there already: the input of such an action does not say what comes of it. `shows` names a [function](#a-function-in-code) that does:

```yaml
send-email-from-template:
  changes: true
  shows: what-the-email-says      # reads only
  code: send-the-email            # gets what it gave, as `agreed`
```

The function stands in `SHOW` of the system's file in `src/run`, gets the same as the one in `prepare`, and gives a `ShownBefore`:

| Field | Says |
| --- | --- |
| `as` | In whose name everybody sees it: `{ name, handle }` |
| `parts` | What goes out, one by one: `to`, `title`, the finished `text`, `files` of the case. `before` holds the words that stand there now when `text` takes their place, so people see both below each other. `described` has a sentence for each picture, for people who cannot see it, and `null` where nobody has written one, so the page says that it is missing. `raw` is for the sender alone, such as the number of the receiver or the text with its layout |
| `people`, `records` | To how many people it goes, how many records it changes |
| `leftOut` | Who or what gets nothing of it, each with a reason: `wants_none`, `no_address`, `bounced` (mail to them comes back), `not_there`, `twice`, `not_allowed`, `closed`, `is_so_already`, `not_checked` (nobody has checked their address), `in_another` (such as another sequence of mails) |
| `facts` | What stands beside it: `belongs_to`, `written_down_at`, `from_template`, `with_files` (files that lie in the system), `takes` (what is there already), `makes`, `goes_to`, `stands_in`, `seen_by`, `at`, `until` (how long the system takes it), `costs`, `left`, `into`, `lacks` (which value of the text is not there, and for how many), `not_public` (what a text leads to although the public does not see it yet), `begins`, `ends`, `runs_already` (what of the same kind runs at this moment), `keeps` (the version that stays in the history), `closed_above` (which page above keeps people out all the same). `below`, what the company has below the email, comes from the Runtime and not from the function |
| `rights` | For a change of who may open something: `who`, `about` (such as the people of a group), and what they may do `before` and `after`: `read`, `change`, `own`, the name that the system has for it, or `null` for nothing. Everybody who may open it stands here, those with a difference first, and it is shown as a table. `standsFor` says that a line is no single person: `everybody` who may open what `who` names (such as a space), `us` (the account of the connection) or a `group` |
| `versions` | For a file that goes back to an older version: the one of now and that one, each with who made it, when, and the comment |

- **It is asked when a person is**, before they are. A `BadInput` of it refuses the action, and nobody is asked about something that cannot be done. When the system does not answer, the action waits for it.
- **The yes is for exactly this.** After the yes, the gateway asks the function again. When something is different, a person is asked again, and the page says what changed. So the same question gives the same answer: no time of now, and no number that is new each time. When it is the same, the function in `code` gets it as `agreed` and sends `agreed.parts` as they are. A repeated call after a lost answer gets what the yes was given for.
- **Without a person** the function in `code` gets it all the same, made in that moment. So there is one place that says who is left out. When such an action is tried again after a lost answer, the function in `shows` gets what the action has written down as `known`: what it would show may be gone already.
- It is a read: it counts against the limits of the system, and what it gives goes through the check of the content.

The page of the approval, the card in a conversation, the cards in Teams and Slack and a try in Studio show it before the input, and the decision keeps it with a sum of all of it. An action that was there without `shows` can get it at any time, because it does the same with the same input.

**The body** goes as JSON. `as: form` writes a form with `name[inner]=…`, `as: form_with_json` a form with JSON in its fields, `as: text` a text.

`as: soap` writes the call of a SOAP 1.1 message, for the few things that a system has only there. The body names the one call, and a list in it is the same element several times. `soap` of the system says how its messages look: the namespace of the calls, and the header with the field in it that take the token of the sign-in in place of the header `Authorization`. The answer comes as an object, as every other one. A fault with 500 is a refusal when `refusals` knows its code. Any other one leaves open whether the change was made.

```yaml
soap: { docs: "https://…", space: "urn:partner.soap.sforce.com", session: [SessionHeader, sessionId] }
request: { method: POST, path: /services/Soap/u/69.0, as: soap, body: { convertLead: { leadConverts: { leadId: "${input.lead}" } } } }
```

**A file** is a field with `format: file`. The system knows nothing of our numbers of files, so its bytes take its place:

```yaml
input: { type: object, properties: { comment: { type: string, title: Comment }, scan: { type: string, format: file, title: File } }, required: [scan] }
request: { method: POST, path: /attachments, as: multipart, body: { comment: "${input.comment}", file: { file: "${input.scan}" } } }
# or the file alone:  as: file, body: "${input.scan}"
```

A field with a list of files sends each of them. The Runtime says the type of the file, and one request holds 32 MB. More than that goes in parts, with a function. Which files may leave, and what the record says of them, is the same as [for every connection](files.md).

Some systems take no bytes and fetch a file by themselves, such as Instagram. An action with `code` names the fields of such files: `fetches: [pictures]`. Then each of these files has a [`link`](files.md#links-to-a-file) in the function, for some minutes. The area has to allow such links, so a release with this action is not made active in an area that does not.

**A picture that everybody sees** needs words for people who cannot see it. `told_of: { pictures: pictureTexts }` says which field has them. When a package gives the picture and not the words, `check` says so as a warning.

**The answer.** A field of the output that has another name over there stands in `answer.fields`: `due: due.date`. A name with a dot in it needs a list: `["@odata.etag"]`. `{ text: "https://app.example.com/{id}" }` makes a text, `{ time: created_at }` writes a time as we do when the system counts seconds since 1970 or writes the zone without a colon, `{ plain: body }` gives the text that a person sees where the system writes HTML (with struck words as `~~90~~`, the rows of a table as lines, and nothing of what is hidden), `{ plain: body, pictures: ["/inline/attachment?"] }` also says where somebody has put a picture, when its address has this part (`[image: screen.png]`), `{ written: body, pictures: ["/attachments/"] }` does the same for a text that is no HTML and has its pictures as `![](https://…)`, `{ said: body, subject: subject }` what the sender of a mail has written now, `{ older: … }` [the old mails below it](old-mails.md) and `{ passes_on: … }` whether it passes another one on, with the same two places (and with `page: true` where the system writes HTML), `{ as_text: status }` makes `"3"` of the number 3 that is the name of something, `{ linked: Contact.Name }` takes a value of another record that comes along (when the system writes `null` for the whole record, this is `null` too, and not missing), and `{ each: attendees, fields: { mail: email } }` a list of objects. A system that writes `0` for nobody says so with `nothing`: `{ text: "{assignee_id}", nothing: "0" }` gives `null`. A link can name the site of the company: `{ text: "https://${settings.site}.example.com/tickets/{id}" }`. The same goes for `rights_page`, and for `page` of an event. `codes` puts our words in place of signs: `{ priority: { urgent: 4 } }`.

**What says something about a person.** `personal` names the fields of the output that hold it, and what they hold: `personal: { name: name, mail: email, "manager.name": name, birthDate: birth_date }`. The kinds are those of the [content checks](content-checks.md#what-a-system-says-about-its-own-answer). A list is as its entries, and a list of texts as each of them. Write it for every action and every start of a system for people. Without it, the checks look at the value alone, and a name that is a word too goes through. A field that nobody needs and that says something about a person belongs into no output at all.

**The version of a record.** When the system says which version a record has, a change can carry it, so nobody overwrites what somebody else wrote in between. The read says where it stands, `answer: { version: ["@odata.etag"] }`, or nothing when it is in the header `ETag`. The change sends it: `If-Match: "${run.version}"`. Both need the same `record`. A system that knows only the time of the last change says `answer: { version: { http_date: changed_at } }`, and the change sends `If-Unmodified-Since: "${run.version}"`. A header knows seconds only, so two changes in the same second look like one. For a system that knows a version and no way to send it, a [function](#when-http-cannot-say-it) reads the record right before the change and throws `ChangedThere` when it is another one than `run.version`. The action then says `holds_version: true`. Two such changes of one record go [one after the other](#one-change-after-the-other) by themselves, so that none of ours fits between the look and the change.

**Signs of the address.** Behind the `?` and in a path, every value is written with percent signs. A system that speaks Rest.li, such as LinkedIn, reads brackets, commas and colons as signs of its own: with `address_signs: rest.li` those of the description stay (`ids: List(${input.pages})`), and those in a value do not count as signs.

**Pages.** An action whose output is a list says where the list stands (`list`), how the next page is asked for (`next`: a cursor, a link, the header `Link`, the number of the page, or the number of entries before), and how many entries a page can have (`size`). Some systems name a next page on the last one too, and say beside it whether anything is there: `next: { link: links.next, while: meta.has_more }`, or the other way round `{ link: after_url, until: end_of_stream }`. A system that counts pages and lets nobody choose how long one is needs the number of entries of a full page, and may end long lists early: `next: { page: page, first: 1, full: 30, pages: 10 }`. Whoever reads such a list to its end hears that there may be more. `in: body` puts what asks for a page into the body, and a point leads inside: `size: { as: pagination.per_page, most: 150, in: body }`. A system that leaves an empty list out of its answer says so with `no_list: empty`. Without this line, an answer without its list is one that nobody can read, and not "there is nothing".

**Whose account it is.** `account` asks the system for the name and the id of the account, which is also the test of a connection. Some systems tell nobody. Then `is_setting: user` says that it is the account that the settings name under `user`, and `id` is a place that the answer has only when the sign-in is right. Where one service says who somebody is and another one does the work, `also` names a second question that has to be answered too, so the test finds a wrong host or a wrong number of the account. `or: { name: …, id: … }` has the places that count when `name` and `id` have nothing, for a system that answers otherwise than its documents say.

**What every request needs**, such as the version of the API, stands once at the top of the description: `headers: { Example-Version: "2.19" }`. A secret never stands there.

**A token before each change.** Some systems take a change only with a token that they have given a moment before, and with the cookies of that answer: `change_token: { header: X-CSRF-Token, ask: Fetch, again: Required }`. The Runtime asks for it at the address of the change, keeps it for ten minutes for each connection, account and address, and sends it with the change. When the system refuses one with `again` in the same header, nothing was changed, so the Runtime gets a new token and sends the change once more. It never does so for another refusal.

**A refusal inside of a good answer.** Some systems answer with 200 and a refusal in the body. `says_no` says where it stands. It lies in the `answer` of an action, or once for all of them in `refusals`, as for a system that is asked with GraphQL. `words` leads to its words behind that place, and `beside` to words that stand somewhere else in the answer: `{ at: status, yes: OK, beside: error_message }`.

### When HTTP cannot say it

There are two ways, and both name a function in `packages/agent-connectors/src/run/<system>.ts`. It gets the input and a way to ask the system, never the secret.

- **`prepare: <function>`** stands beside `request`. The function makes values from the input, and the request takes them with `${made.x}`. In a start that asks, the places of the answer can name them too, for a system where the kind of a record says which field is its number. Use it to write a question in the language of the system, so that a quote or a wildcard in a value stays a part of the value. What it finds wrong with the input it says with `BadInput`, and nothing is sent. `NotAllowed` says that the account has no right to this, for a system that says it in words that mean something else. `NotDone` is for a system that takes a change with a good status and says in the answer that it did nothing: the step is refused with these words, and nobody has to find out what became of it. It may read something first. When that fails, the change was not sent, so the step may be tried again.
- **`code: <function>`** in place of `request` does everything itself. Use it for one action that needs several requests, such as a file that is made first and filled afterwards. A list that a function puts together from several answers comes whole, so its `answer` has no `next`. Beside the list it can say `more: true` when it did not read everything, and in `fields` which [fields of the company](#fields-that-a-company-has-added) it has seen in the answer, so that nobody has to ask for them once more.

#### A function in `code`

```ts
/** Nobody sees a draft, and it is gone once it was sent. Our number in it says that it is ours. */
async 'send-mail'({ input, ask, known, writeDown }) {
  if (!known) await writeDown({ begun: true })
  let draft = known?.draft
  if (known && !draft) draft = (await ask({ method: 'GET', path: '/drafts', query: { mark: '${run.uuid}' } })).value[0]?.id
  if (!draft) draft = (await ask({ method: 'POST', path: '/drafts', body: { to: '${input.to}', mark: '${run.uuid}' } }, input, { prepares: true })).value.id
  await writeDown({ draft })
  await ask({ method: 'POST', path: '/drafts/{draft}/send' }, { draft }, known ? { takes: [404] } : {})
  return { id: draft }
}
```

| What it gets | What it is for |
| --- | --- |
| `input`, `run`, `limit` | The input with the signs of the system, our key and our numbers, and how many entries of a list are enough. One entry more says that there are more |
| `settings` | What the connection says about this installation, by the names in `settings` of the description: the number of a workspace that a link or an answer names. Never a secret |
| `ask(request, values, how)` | One request, written as in a description. `${input.x}` is a field of `values`, or of the input when there are none |
| `file(id)` | A file that the input names: its name, type, size, checksum and bytes. `wholeOf` gives them at once, `inParts` in parts of one size |
| `keep({ name, type, bytes })` | Keeps a file that has come. What it gives stands in the answer, in a field with `format: file` |
| `writeDown(value, holds)`, `known` | What the next try needs to do the work once, see below. The function that looks has it too: where a system keeps no mark of ours, write down what is the newest there before the change, and only something newer can be ours |
| `turn(name, isOfAccount)` | For a change in a system that takes no condition with it: nobody else of the Runtime works on the thing with this name until the function is over, see [below](#one-change-after-the-other) |
| `inRun()` | For a change whose answer costs money: what the other changes of the same run have written down for this connection, so that nobody is paid for twice. Until the function is over, no other one of the run that calls it goes on |
| `note(text)` | Something that the reader has to know about the answer |
| `wait(ms)` | For a system that takes an order and does it later: some moments until the function asks how far it is, and never more than a few seconds in all. When it is still not done, throw `NotYet`: nobody knows then, and the next try goes on. There are three tries, the second after one second. A function that sees from when on it can say more gives that along, `new NotYet(words, ms)`: then the next try waits for it (`stillComing` in `run/common.ts` counts the minute after which nothing arrives any more). When nothing was changed yet, because the system still works on what was prepared (a file that it reads), throw `NotReady`: the run waits as it does for too many calls, and begins the whole once more. A read that somebody asked to wait for the end of something, such as the run of a workflow over there, throws `StillAtWork`. The case is then asked again after ten seconds, later once a minute, after an hour every few minutes, and for seven days at most (the code `still_at_work`), and no worker is held in between |
| `me()` | The number of the account of the connection, as `account` reads it. The Runtime asks once in an hour, so a function that wants to leave out what the account did itself does not ask each time |

`how` says more about one request: `link` is a whole address that the system has given (only one of its own is called), `bytes` go out as they are, `asFile` takes the answer as a file (with an `Accept` of the request, when the system wants one), `asXml` reads an answer in XML and gives it as if it were JSON, with `_` before the name of an attribute, and `takes` names refusals that are an answer here. A redirect is one too: `takes: [302]` gives its `location` in place of the page behind it. What only says "later" never comes as an answer, also with such a status: too many calls, the same call that is still running, a day whose calls are used up, and an access that has ended. The code under `refusals` tells them apart, and the function does not have to look for them. Where a system says every no with one status, `only` beside `takes` names the codes that are an answer (`takes: [409], only: [already_shared]`), and any other code is the failure that it is. `within: 15_000` ends the wait for this one answer after so many milliseconds with `TookLonger`, for a request that has arrived and whose answer can come much later. `costs: true` marks a `GET` for whose answer the system takes money: it goes once, and when no answer comes, nobody knows, as after a change. `ifVersion` is the version of the record that the function has just read itself: the change is then sent only when nobody was faster, as with the version that a step has read (see *The version of a record* above).

**A system leaves out more than its documents say**: what is empty, what the account may not see, or what an old entry never had. A function never puts such a hole into a text, because a person or a model reads "undefined" in a link as a fact. `run/common.ts` has what it needs:

| It says | When the value is not there |
| --- | --- |
| `` filled`https://box.com/file/${id}` ``, `textOrNull(one.id)` | The field is empty (`null`). Where the description says that the field is always there, the Runtime says that it is missing |
| `inAnswer(one.id, 'the number of the page')`, `withId(one, 'the number of the page')` | The action stops and says: "The answer comes without the number of the page." For what the next request, a filter or a note for the next try needs |
| `asAsked(page, id)` | The number is the one that was asked for |

`run/__tests__/left-out.test.ts` holds every function to it: it plays each example again without one field of an answer, for one field after the other, and looks for `undefined`, `null` as a word, `NaN`, `Invalid Date` and `[object Object]` in everything that comes of it, also in what is asked next. A new function is in it as soon as it has an example.

**An action can stop between any two requests.** What is known then depends on what came before:

| The request | When it goes wrong |
| --- | --- |
| A question (`GET`) | It goes again by itself. When it fails for good, nothing has happened |
| `prepares: true`: nobody sees anything of it, such as a draft | It goes once. When it fails, nothing has happened, and the next try with the same key looks whether the draft is there |
| `mayRepeat: true`: a second time leaves nothing more behind | It goes again by itself. After that, nobody knows. With `prepares: true` beside it, nothing has happened |
| Any other one | A clear no is a no, when nothing was changed before it. Everything else is not known |

**Something prepared can stand there for everybody already,** such as a quote that has no lines yet. Then a lost answer is no "nothing has happened": the next try would know nothing of it and make a second one. Write down first how to find it, and send the request through `preparedOnce` (`run/asking.ts`), so that the same try goes on with it. Its example has `stays: true` beside `prepares: true`. When the database of the Runtime goes away after such a request, the Runtime itself sees to that.

While a look of your function cannot tell yet (`NotReady`, no answer, too many calls) and it has written something down, the `check` of the package is not asked: it would find the quote without its lines, and take a part for the whole. The Runtime looks again until your function can tell.

An action with `repeat: key` is called again with the same key when nobody knows. A system that takes our key needs no more. For any other one, the function writes down the number of what it has made, before the request that nobody may do twice, and finds it in `known` the next time. It lies beside the attempt until the case is forgotten, and holds up to 4,000 characters: numbers, and nothing of the content. Where nobody could say afterwards what stood there before the change, `writeDown(value, 'before')` keeps that too, up to 2,000,000 characters, and it is deleted with the values of the run. `writeDown(value, 'paid')` keeps as much of what the system takes money for, so that the next try and the other steps of the run (`inRun`) have it without paying again. When it cannot be written, nothing more is sent.

**When a try ends in the middle.** A call goes out three times at most, and then the Runtime only looks. That look sees a whole result, and not the half of one: a chart that was made and has no name yet, or a sheet without its cells. So when only a look, or a person, said that nothing was there, the next attempt with the same key and input gets in `known` what the last one has written down, and goes on where it stopped. This holds for the same step of the run, however long it takes, and for another run of the case within 30 minutes. After a clear no of the system it begins from the start. So write down what you have made as soon as you know its number.

Before that next attempt, the Runtime waits until nothing can come late any more, five minutes. A function in `look` that knows better, because every request of the calls before had its answer, says so with `goesOn: true` beside its empty list: a part is done, nothing is on its way, and the same call does the rest. Then it goes out again at once, also a fourth time and up to 20 times, as long as nobody has pressed Stop. While a long job of the system is still running, such as a copy that takes minutes, the look says `NotReady`, and is asked again after a pause.

**Its examples** have one entry in `then` for each request after the first. Beside a request stand `prepares`, `repeats`, `costs` and `takes` when the function says them, `tidies: true` when it only ends something after the work, such as a session, so that the action is done whatever comes of it, `made` in the example of a start when a place of its answer takes something from its function, and `headers` of the answer. A body or an answer that is no text, such as a workbook, is written as `base64:UEsDB…`. `files` has the files that the input names and `kept` those that came, by their names. `written` is what it writes down, and then another example with `known` shows the second try. `agreed` is what a person has said yes to, for an action with `shows`: what that function asks comes before the example, and has tests of its own. `version` is what the step has read, for an action that compares it itself. A list needs an example with nothing in it. When each entry costs a request, the function can give fewer than were asked for, with `more: true` beside them. The common list breaks the line at every request, so it finds a function that says "nothing happened" too early.

**A search that is behind.** A function in `look` that finds nothing says with an empty list "it was not done", and the step may be done once more. Some systems need minutes until their search knows a new record. Then the function compares `now()` with the time of the attempt (`isTooEarly` in `run/common.ts`), and says with `BadInput` that nobody can know yet. The Runtime asks again later, and nothing is done twice. The `check` of the package can show in the meantime that it has happened. That it shows nothing proves nothing then, because the read behind it may use the same search.

Everywhere, five minutes after the call it has to be known what happened. A system that needs longer says so beside its `look`: `late: 11m`. It holds for every action of a package that has no `check.late` of its own. An action whose package gives less time hears "nobody knows" at its end, and a person says what became of it.

#### One change after the other

Most systems take a condition with a change ("only when it is still version 7"). Some do not, such as Excel over the internet: it writes into a cell whatever stands there now. Then two agents can read the same value, both write, and one of the two is lost without a word.

Such a function calls `turn` before it reads what its change rests on. Others that want the same thing wait, whichever run, agent or program they belong to, and read what stands there afterwards. The turn ends with the function. When nobody knows whether something is still on its way, or a program was killed, it ends by itself after 45 seconds, and the same attempt goes on at once. Who waits for half of the time of its call has done nothing, and its case tries it again later, as when a system takes no more calls.

`name` has to be the same for everybody who means the same thing: a workbook has one, whether somebody names it by its path or by its number. With `isOfAccount` it counts only for this account, such as a path in "my files". A turn holds for one area of one Runtime. **People who work over there at the same moment are not held by it**, so a function still compares what it has read.

An action with `holds_version: true` needs no `turn` for its own record: the Runtime takes one when the change carries a version, under the name of its `record`. The second one then finds another version and is told so, and the agent reads the record again.

### Fields that a company has added

In the systems for customers and tickets every company adds fields of its own. A description cannot know them. It says where they stand, and the package names them:

```yaml
fields_of:                         # how the system says which fields there are; the functions are in src/run/<system>.ts
  docs: https://developer.example.com/ticket-fields
  right: tickets:read
  kinds: { ticket: { en: Ticket, de: Ticket } }     # without it, the system says which kinds of records there are
  # by_name: true                  # in place of kinds: nobody can list them, so a person writes which one, such as the address of a list
actions:
  read-ticket:
    own_fields:
      of: { kind: ticket }         # or { field: object }: the input says which kind of record it is
      input: more                  # the field of the input that takes them, for a change
      output: more                 # the field of the output that gives them, or of each entry of a list
      at: custom_fields            # where they stand in the answer. Without it, beside the other fields
      named: { name: id, value: value }     # when they stand there as a list of names and values
      texts: { between: ";" }     # when the system writes every value as a text, and what it writes between two choices
      is_new: true                 # the action makes a new record, so what the company needs in one is needed here
      filled: { subject: Subject } # the fields of the input that fill one over there: Studio does not offer that one twice
    output: { type: object, properties: { …, more: { type: object, title: More fields, properties: {} } } }
```

- A package writes the fields that it needs into `more`, with their types, and gets no others. The check of a package looks at everything beside them, and warns about a field that has to be there: the account may not be allowed to see it.
- With `by_name: true` the function that reads the fields gets what the person wrote, and can say with `at` what a call has to name in its place. In Studio there is a field for the address and no button that lists the kinds.
- A name that a package cannot have is written in its letters: the field `360001` is `field_360001`, and `Lead score` is `Lead_score`.
- **A field that the account may not see is never empty.** The Runtime knows from `fields_of` which fields there are for this account. One that is there without a value is `null`. One that is not there is left out, and the step says that it is missing and that this does not mean that it is empty.
- A day or a time that the system counts in seconds comes as a day or a time. The day is the one in UTC.
- The Runtime keeps what `fields_of` says for a day, for each connection and each person, and asks again when a name is missing, at most once a minute. When the system refuses a call that carries such fields, somebody may have taken one away over there. The Runtime then asks for the list anew, when its own is older than a minute, and makes the call once more.

### Choices for whoever builds an agent

Which projects, states, labels and lists there are is different in each company, and a word with a typing mistake is only found when the system refuses it. `choices` of the system names what somebody can choose from, and `choices` of an action or a start says which field takes which of them:

```yaml
choices:                           # the functions are in CHOICES of src/run/<system>.ts
  project: { title: { en: Project, de: Projekt }, docs: "https://developer.example.com/projects", right: tickets:read }
  state:
    title: { en: State, de: Status }
    docs: https://developer.example.com/states
    right: tickets:read
    within: { project: needed }    # needed: it cannot be asked for without a project. optional: with one, the list is shorter
actions:
  move-ticket:
    choices: { to: state }         # a field of the input that takes a text or a list of texts
```

- **The value of a choice is what the action takes**: the name where that is clear, because people can read the package then, and the number where two have the same name. `nameOrNumber` and `eachOnce` in `src/run/choices.ts` do this.
- **Only what a company sets up**, and never a person, a customer or a ticket. Those would go to Studio.
- `choices` in `examples.yaml` holds what each function asks, with the answer from the vendor's documents, and what it gives. The common list plays it as it plays an action, and looks at refusals, an ended token and pages. When a 403 is no failure for it, because every account has some entries anyway, `refused` says what is there then. `fields_of.kinds` takes it too.
- `within` names the field by the choice that it takes. The same action says where the project of its state stands: `choices: { project: project, to: state }`.
- The table of rights in the guide of a system says "Choosing in Studio" beside a right that nothing else needs.

### What may not be kept

The terms of some systems forbid to keep what they answer. The description says it for the whole system, and the Runtime lets it [leave the record after the run](record.md#what-a-system-does-not-allow-to-keep):

```yaml
leaves_record:
  after: run                       # or for so long after the end of the run: 48h, 30d
  stays: [place]                   # fields of the answers that may be kept for ever, such as the numbers of places
  docs: https://cloud.google.com/maps-platform/terms/maps-service-terms   # where the terms stand, https
  about: { en: "Google does not allow to keep most results. …", de: "…" }  # the sentence on the page of the system
actions:
  read-page:
    leaves_record: { after: 56d }  # this one by another rule of the same terms
  find-my-pages:
    leaves_record: false           # this answer may stay
```

It holds for the reads of a system: of a change the record has to prove what was done. The entry of a package has no word about it, and nobody can switch it off. Because it belongs to the terms and not to the form of an action, a change of it needs no new version, and holds for old packages too.

### When two records are made one

In some systems somebody merges two records, and one number is left. [What a run does then](customer-systems.md#two-records-that-became-one) is the same everywhere. The description says where this system has such numbers:

```yaml
merged:
  docs: https://learn.microsoft.com/en-us/power-apps/developer/data-platform/webapi/merge-entity-using-web-api
  code: merged-into                # the function in src/run/<app>.ts that says what became of a number
  kinds: [incidents, contacts, accounts, leads]   # of which two can be made one. Without it the number itself says the kind
  fields: { case: incidents, contact: contacts, record: "{object}" }  # of an input: the kind, or the field that has it
  seen_at: [_masterid_value]       # where the answer to a read says it itself
  stays: true                      # the system takes a change of the old number, so the Runtime looks before each one
```

- The function gets `kind` and `record` and gives `{ into }` with the number of the record that is left, or null. It only reads, and it is asked only after the system has refused a number, unless `stays` is true.
- A start for two records that are made one tells the number that is gone and the one that is left. Only people do this, so it needs no `circle`.

### When a system refuses

By itself, the status says what a refusal means. Some systems use one status for several things, such as 403 for a missing right and for a day whose calls are used up. `refusals` says which code means what:

```yaml
refusals:
  code: [0, errorCode]
  codes: { REQUEST_LIMIT_EXCEEDED: day_used_up, INVALID_SESSION_ID: sign_in_needed }
```

A system that refuses with a line of plain text has no code, and `unless` with `status` reads the line. A code that is not in it counts by its status. Six fields say more, for a system that needs them:

- `between: "/"`, when a code is several words, from the outside to the inside, as in `path/conflict/file`. The last word that `codes` knows counts.
- `finer: [error, error_subcode]`, when a second code beside the first one says more. It counts when `codes` knows it, and the first one otherwise.
- `unless: [{ code: REQUEST_LIMIT_EXCEEDED, says: concurrent, means: too_many_calls }]`, when one code has two meanings and only the words beside it tell them apart. `status` in place of `code` is for an answer without one, as from a gate in front of the system. It holds for a refusal inside of a good answer too. With `only_changes: true` it holds only for a request that changes something: some systems answer "not found" to an account that may read a record and not change it.
- `statuses: { "409": still_running }`, when a status means something of its own. `still_running` says that the first request with the same key is not done yet, so nobody knows how it ends, and the Runtime asks again.
- `resets: [{ header: x-ratelimit-reset, in: seconds, while: { header: x-ratelimit-remaining, is: "0" } }]`, when the system says with a header of its own until when a limit holds, and not with `Retry-After`. `in` is `seconds` or `milliseconds` since 1970, or `seconds_from_now`. `while` is for a header that every answer has. When the answer itself says it, `at` names the place in place of `header`: `{ at: [parameters, retry_after], in: seconds_from_now }`.
- `details: [{ at: [0, fieldErrors, "*"], says: "{field}: {message}" }]`, when the reason stands deeper in the answer. The step then says these words in place of the first sentence. `"*"` is every entry of a list and every field of an object. Without `says`, what stands there is the text itself: `{ at: [errorMessages, "*"] }`.

`not_possible` means that no other right would help, such as when the store of the system is full; without it, a 403 tells people to ask for a right. `day_used_up` means that the system takes no more calls until its next day begins. The runs that need it wait and ask again about every ten minutes, for up to 26 hours. Then the step has failed, and the package says what comes next. The operators get one entry, `connection.day_used_up`, and not one for each run. It goes when a call works again.

`in_use` means that somebody has the record or the file open over there at the moment, or that another program is at work on it, and that it can be changed when they are done. The runs [wait for that](gateway.md#when-somebody-has-it-open), for up to 24 hours. Write it only for what ends without us: what an approval or a rule for keeping locks is `not_possible`.

Some systems count a part of their calls for itself, such as posts beside everything else. Give this part an address of its own in `addresses`, also when it is the same one, and name it: `pace: { own_day: [publish] }`. Then only these calls rest when their day is used up. `own_limit: [mails]` says the same for a shorter time: when the system asks for a pause with one of these calls, such as after 20 in a minute, the others go on.

Some say with each answer how many calls of the day the whole company has used. `pace: { says_day: { header: sforce-limit-info, name: api-usage } }` reads `api-usage=10018/100000` in this header, and `says_day: { all: X-HubSpot-RateLimit-Daily, left: X-HubSpot-RateLimit-Daily-Remaining }` two headers with a number each. Then the Runtime [leaves a part to the other programs](connections.md#the-calls-of-a-day).

#### One pace for the whole Runtime

A system that knows no account counts by the address on the internet from which it is asked. There all areas are one, and so are all copies of the program. `together` says what it asks for:

```yaml
pace:
  at_once: 1
  together:
    - { at: [api, subjects], every: 3s }     # one call at a time, and three seconds until the next
    - { at: [search], per_hour: 10000 }      # so many calls in an hour
```

`at` names the entries of `addresses` that count as one. The line stands in the database of the Runtime, so it holds for all of its copies, and for every area and connection. A call waits its turn as long as its step may take. After that the step ends as with any other limit, and is tried again later. When a copy of the program goes away in the middle of a call, the line goes on after two minutes at the latest. A made-up copy and a proxy of the company count for themselves.

Say `at_once` and `per_second` too when one connection has to be slower than the whole.

### A start

A workflow can begin by itself when something happens over there. `ask` asks for what is new since the last time, and `event` takes what the system tells us by itself, with its signature. Every start has `ask`, because an event can be lost.

```yaml
task-finished:
  version: "1"
  title: { en: A task was finished, de: Eine Aufgabe wurde erledigt }
  words: { en: [when a task is done], de: [wenn eine Aufgabe fertig ist] }
  docs: https://developer.todoist.com/api/v1/#tag/Webhooks
  right: data:read
  input: { type: object, properties: { project: { type: string } } }          # what somebody can choose
  output:                                                                     # what the workflow gets
    type: object
    properties: { task: { type: string, title: Number of the task }, title: { type: string, title: Title }, project: { type: string, title: Number of the project }, finishedAt: { type: string, title: Finished at, format: date-time } }
    required: [task, title, finishedAt]
  fields: { task: id, title: content, project: project_id, finishedAt: completed_at }
  only: { project: project }       # the field of the input, and the one of the output that has to be the same
  event:
    signature: { header: X-Todoist-Hmac-SHA256, form: base64, of: "{body}", secret: client_secret }
    page: https://app.todoist.com/app/settings/integrations/app-management    # where somebody writes our address down
    is: { at: event_name, one_of: [item:completed] }                          # which events mean this start, or "begins_with" for a number such as gid://shopify/Order/5412
    account: user_id                                                          # whose it is
    value: event_data                                                         # where the entry stands
  ask:
    every: 5m
    id: "{task}/{finishedAt}"      # the name of an entry: the same thing never starts a second run
    time: finishedAt
    request: { method: GET, path: /tasks/completed/by_completion_date, query: { since: "${run.since}", until: "${run.until}" } }
    answer: { list: items, next: { cursor: next_cursor, as: cursor }, size: { as: limit, most: 200 } }
```

**The name of an entry** is the most important line. It has to be the same in the event and in the answer, whatever else the two write differently: a time counts as the same time in every spelling. It has to change when the same thing happens again. A task that is finished, opened and finished again is two entries, so its time is in the name.

**`${run.since}` and `${run.until}`** are the time that we ask for, to the second. When the system cannot take an end, leave `until` out: the Runtime then reads up to 10,000 entries at once in place of 1,000. When a function makes the question, `open_end: true` says that it names no end. `whole_minutes: true` stands where the system cuts its times to the minute, as Notion does: what happens in the minute in which a workflow is switched on is then told too, also when it was some seconds before. `behind: 1m` stands where the answers of the system may leave out for so long what its event has already told, as the search of Jira does: after an event, the Runtime asks again 4 and 16 seconds later, and once more when that time is over.

**`remembers: true`** is for a system that does not say when something came, such as Excel with the rows of a table. The function then compares what is there with what it has seen the last time. It gives the entries, and in `remember` what the next look has to know, and finds that in `parts.remembered`. That is null in the first look, which tells nothing and only sees what is there. The Runtime keeps `remember` when every entry beside it has its run, and else the next look gets the old one: so the names of the entries have to be the same then. Keep marks and no contents, and at most 1 MB. When there are more entries than `limit`, give the first ones with `more: true` and leave the others out of `remember`: the Runtime asks again at once. The function decides which time an entry has, and it lies never before `${run.since}`.

**`account`** says whose an event is. One program at the system often has one address for the events of everybody who agreed to it. So the Runtime looks which of its connections has this account. Leave it out only when the system has an address for each account.

**`tells_only: true`**: the event says only that something is new. The Runtime then asks at once. **`secret: own`**: the system has a secret that is only for its events. **`time`** names the header with the time that is signed too, in seconds or thousandths since 1970 or written out, and an event that is older than five minutes is refused. When the time stands in the body that is signed, `time: { at: webhookTimestamp }` names its place there. **`part`** is for a header that holds more than the signature, as `t=1806402000,v1=5257a8…` of Stripe: `{ header: Stripe-Signature, part: v1, form: hex, of: "{part:t}.{body}", time: { part: t }, secret: own }`. When the header has several signatures under this name, because the secret is just being changed, one right one is enough. **`{address}`** in what is signed is the address that the event was sent to. **`list: true`**: the system sends several events at once, and each one counts by itself. `list: value` says that the list stands at this place of the body.

**A token in place of a signature.** Some systems send their events through a service for messages, and that one shows with a token who it is (OpenID Connect). `inside` is where the event lies in the message, as JSON in Base64:

```yaml
settings:
  mail_topic: { title: { en: Topic for new mails, de: Topic für neue Mails }, example: projects/acme/topics/mail, pattern: "^projects/[a-z0-9-]+/topics/[A-Za-z0-9-]+$", optional: true }
  push_account: { title: { en: Account that sends the events, de: "Konto, das die Ereignisse sendet" }, example: push@acme.iam.gserviceaccount.com, pattern: "^[^\\s@]+@[^\\s@]+$", optional: true }
starts:
  mail-came:
    event:
      token: { issuer: https://accounts.google.com, keys: https://www.googleapis.com/oauth2/v3/certs, email: push_account }
      page: https://console.cloud.google.com/cloudpubsub/subscription/list
      inside: message.data
      account: emailAddress
      account_by: name             # the event names the mailbox, and not the id of its account
      tells_only: true
      renew: { every: 1d, request: { method: POST, path: /users/me/watch, body: { topicName: "${settings.mail_topic}" } } }
```

The Runtime takes the event only when one of the issuer's keys has signed the token, when it is made for the address of this connection and holds now, and when its `email` is the account that stands in the settings under this name. While the keys cannot be read, the answer is 503 and the system sends it again.

**`renew`** is for a system that tells what is new only after it was asked to, and only for a time. The Runtime asks for it with the first look and then as often as `every` says. When the system says no, the operators have the entry `start.not_told`, and everything new is still found by asking.

**A secret in the event itself.** Some systems sign nothing. They bring back a secret that they were given together with our address. And before they send anything, they ask the address whether it wants to hear them. Microsoft 365 does both:

```yaml
starts:
  mail-came:
    event:
      secret_in: clientState          # each event brings the secret at this place
      question: validationToken       # the name behind the "?" of the question, whose text the system wants back
      list: value
      tells_only: true                # nobody has signed what stands in it, so it starts nothing by itself
      renew: { every: 1h, code: tell-of-mails, when: lifecycleEvent }
```

- `secret_in` needs `tells_only: true`. Whoever sees one event knows the secret of all, so an event is only a reason to ask the system itself, with our own account.
- **`renew.code`** names a function that tells the system our address, so there is no `page` on which somebody writes it down. It gets `told: { address, secret }`. The secret is the part `events` of the connection, which an administrator makes on its page. Until then nobody tells the system anything, and the Runtime asks for what is new. Behind the address stands a short mark of the secret, `?mark=…`. So the function sees that what it once told the system belongs to a secret of before, and tells it anew.
- **`renew.when`** is a place that only an event about the telling itself has, such as that it ends soon. The function runs at once then.
- **`question`**: the Runtime answers with the same text, as plain text that no browser runs, and only for a connection whose system asks like that. It says nothing about who sent the question, and nothing begins with it.
- After a "no" of the system, nobody asks it again to tell what is new for ten minutes.

**`optional: true`** of a setting: the connection works without it, and only the events do not come. So such a setting can stand nowhere but in `event`. It can also stand beside the key (`with`, or the name in `basic`) of a system that has another way to sign in: then a connection with a key has to say it, and one with another way does without it. The same holds for a setting that stands only in `extra` of `program`: a connection that signs in as a program has to say it.

**`code` in place of `request`** names a [function](#a-function-in-code) that gives the entries of this time, for a system whose list has only numbers. It gets `run.since` and `run.until`, and `limit` as the most that it should give. When there is more, it can give the list as it is, without asking for each entry: the Runtime takes a shorter time then.

**What the format cannot say yet**: an event that comes as a form, and a signature with SHA-1 only, which is too weak to start anything. The first system that needs one adds it to `event` in `packages/agent-connectors/src/schema/app.ts` and to `packages/agent-runtime/src/connectors/app/events.ts`, with a test in `start-tests.ts`. Until then such a system starts workflows with `ask` alone. Intercom does, because it signs its events with SHA-1 only, and Dynamics 365, because nothing on its events says who sent them.

**`circle`** says which thing an entry is about, in the words of the actions of the same system. With it the Runtime sees when a workflow begins because of its own work, or because of a program that answers it, and [holds it after some rounds](starts.md#runs-in-a-row):

```yaml
    circle: { of: [{ conversation: conversation }], by: [send-mail, answer-mail] }
```

In `of`, the first name is that of a field in the input or the output of an action, and the second one that of the field in the output of the start. So for a comment of an issue it is `{ issue: issue }`, and for a row `{ file: file, table: table }`. Up to four things can stand there, such as the message itself and the one that it answers. `by` names the actions whose work brings an entry, when others name the same field too: to put a label on a mail brings no mail. Every start has a `circle`. Where no action of the system names what the start is about, the test `packages/agent-connectors/src/__tests__/circle.test.ts` says why there is none. A start whose system knows that a program has written an entry says so in `isAutomatic`.

**`about`** says what somebody has to know before they choose the start, in English and German, such as that only the account of an administrator gets the list (Zendesk). It stands in the Console and in Studio, and in the message when the system says no.

**Its tests** are the common ones, from the example in `examples.yaml`: the list has an entry, an event brings the same one with the same name, and a wrong signature or token, an old time, another account and something else start nothing. For a function, `ask.before` has the requests that come first, `ask.then` its further ones, and `ask.nothing` the first answer while nothing is new. With `remembers`, `remembered` and `remember` say what was kept before it and after it, and `ask.nothing` has to leave that as it is. `renew` has the request for the events, or those of the function, where `${run.address}` and `${run.secret}` stand for what it was given. Where the event brings the secret, the tests try it without one, with another one, and with one good event beside a bad one.

## Change an action or a start

A release names the version of the action or the start that it was tested with, and keeps it. So whoever changes the input, the output or the meaning of one:

1. moves it as it is into `older`, or `older_starts`,
2. changes the one in `actions` or `starts` and gives it the next `version`,
3. runs `bun run catalogue`.

`bun run catalogue` stops when an action was changed and its version was not. For a repair that changes nothing for a package, such as a word in a title, it says nothing: the checksum holds only what a call depends on.

## Rules that a description cannot turn off

- An action that changes something goes through the [gateway](gateway.md), with its limits, approvals and the record. A description says how, never whether.
- The secret is not in the description, not in the package, and not in what a function in `code` gets.
- A connection asks only for the rights of the actions that the area allows.
