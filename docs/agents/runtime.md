# The Runtime as a program

The Runtime runs agent packages in the customer's own cloud. This page is for the people who install and run it: its settings, how it starts and stops, and how to see whether it works. Its database is described in [database.md](database.md), and the web page that people open at its address in [console.md](console.md).

It needs PostgreSQL 16 or later, a folder or a bucket for large values, and a sign-in service that speaks OpenID Connect. It does not need Nexgile Studio to be reachable. Who could misuse it, what holds them back and what you have to do yourself is in plain words in [security.md](security.md), and with every detail in the [threat model](../security/agents-threat-model.md).

## Commands

```sh
# in a clone of this repository
bun run apps/agent-runtime/src/main.ts <command> [--settings <file>]
# with the image ("run" when no command is named)
docker run --rm -v /etc/nexgile-agents:/etc/nexgile-agents:ro nexgile/agent-runtime:dev <command>
```

| Command | What it does |
| --- | --- |
| `run` | Starts the Runtime. It ends at SIGTERM or Ctrl+C |
| `check` | Reads the settings and says everything that is wrong with them, and [what is hardly meant](#what-can-be-read-and-is-hardly-meant). Changes nothing |
| `migrate` | Brings the tables up to date, with the login of the database's owner, and has PostgreSQL look at large ones of which it knows nothing, as after [a move to a newer version](install.md#a-newer-postgresql). `migrate --indexes` builds [the indexes for the search by meaning](search.md#an-index-over-many-parts) that take long, while the programs work |
| `record` | Checks and exports the record of the runs, finds the cases of a person, and deletes the personal data of a case: [record.md](record.md) |
| `stops` | Stops a run, an agent, a tool or everything, lists what is stopped, and lets it go on, also when the sign-in service or the Runtime is down: [stops.md](stops.md#how-to-stop-something) |
| `keys` | `keys list` says what still needs each key of `encryptionKeys`, and `keys renew` encrypts everything anew with the first one, while the programs work: [change-secrets.md](change-secrets.md#the-encryption-key) |
| `settings` | `settings list` says what administrators changed in the Console, and whether it holds. `settings write` writes the settings file with these changes in it: [area-settings.md](area-settings.md#back-into-the-file) |
| `recovery` | After the database came back from a backup: says what waits, and opens an area again, also without the Console: [restore.md](restore.md#what-an-operator-does). `recovery moved` and `recovery apart` say whether a Runtime has a new address or is a copy: [copies.md](copies.md). `recovery hand-over` is the last step before a copy goes to another company: [part-of-a-company.md](part-of-a-company.md) |
| `areas` | `areas list` says which areas there are and what a closed one still holds, here and in other systems. `areas delete` deletes everything of a closed one for good, with the login of the database's owner: [close-an-area.md](close-an-area.md) |
| `people` | `people addresses` takes a list of the addresses of before and of now, when everybody in the company gets another email address. It shows what would become of each line, and changes them with `--sure`: [change-sign-in.md](change-sign-in.md#everybody-has-another-email-address) |
| `rules` | Says which version of [the rules of the whole organization](content-rules.md) holds, takes one from its signed file, and ends it |
| `report` | Writes down how this installation is, without a name, a text or a secret of yours, for whoever helps you when something is wrong. It also works when a setting is wrong or the database does not answer: [report.md](report.md) |
| `studio` | Connects this Runtime with Nexgile Studio, says how the connection is, and ends it ([connect-studio.md](connect-studio.md#pair-a-runtime)) |
| `boxes` | `boxes serve` is the service that makes sealed boxes for code, a program of its own with [settings of its own](sealed-box.md#settings-of-the-service). `boxes template` puts the sealed box into [an account at E2B](outside-places.md#connect-e2b). `boxes state` says how it is, and `boxes try` runs a program in a box ([sealed-box.md](sealed-box.md#try-a-program)) |
| `office` | `office serve` is the service that opens files of old Office programs, a program of its own with [settings of its own](files.md#files-of-old-office-programs). `office state` says how it is, and `office try` prints the text of a file as an agent gets it |
| `draft-map` | Drafts the business map from a SQL database ([business-map.md](business-map.md#drafts-from-a-database)), from the OpenAPI file of a service ([drafts-from-openapi.md](drafts-from-openapi.md)), or from written procedures ([drafts-from-documents.md](drafts-from-documents.md)). It needs no settings and no running Runtime |
| `try-read` | [Tests a connection](connections.md#the-test), such as one to a database ([databases.md](databases.md#try-a-connection-and-a-read)) or to a system of the catalogue ([ready-connections.md](ready-connections.md#try-it)), names the tools, texts and prompts of an MCP server ([mcp.md](mcp.md#find-a-tool-and-its-digest)), and tries a read of a package with it, also from an HTTP service ([http.md](http.md#try-a-connection-and-a-read)), from ServiceNow ([servicenow.md](servicenow.md#try-it)) or from SharePoint ([sharepoint.md](sharepoint.md#try-it)). It needs no settings and no running Runtime |
| `check-map` | Holds the business map of a package in a folder against its databases, its systems and past cases ([map-checks.md](map-checks.md#reads-and-actions)): `nexgile-agents map check`, and with it the reads and the actions. It needs no settings and no running Runtime |
| `try-models` | Asks every model of the settings three short questions: does it answer, can it call a tool, answer in a shape, read a picture, what did it cost ([models.md](models.md#try-the-models)). It needs no running Runtime and no database |
| `test` | Runs the tests of a package, in a Runtime for development or in an area for tests. `nexgile-agents test` starts it: [tests.md](tests.md) |
| `simulate` | Lets simulated users talk with the agents of a package, within a limit of money, and says how each conversation went ([simulated-users.md](simulated-users.md#run-a-round-by-a-command)) |
| `improve` | Writes and tries a change of an agent with cases of the real work ([improve.md](improve.md#it-is-tried-before-anybody-reads-it)). A Runtime starts it for Studio |
| `version` | Prints the version |

Without `--settings` it takes the file that `NEXGILE_AGENTS_SETTINGS` names, else `/etc/nexgile-agents/runtime.yaml`. It ends with 2 when a setting is wrong, and with 1 when something else is. All wrong settings are named at once, each with its field and its line. No message holds a value.

`help` lists the commands, and `<command> --help` says how one of them is used, also without a settings file. A mistyped word does nothing: the command names it, and which one you probably meant.

**When a timer starts a command at night,** go by the number with which it ends. It is also 1 when the answer could not be written, as with `settings write > runtime.yaml` on a full disk. A file that a command writes itself (`--out`, `--to`) has its name only when everything is in it. After SIGTERM, Ctrl+C or on a full disk nothing of it is left. When the machine lost its power or the program was killed, a file such as `finance.jsonl.unfinished-3fa9c2d1` can lie there: delete it, and give the command again.

## Settings

```yaml
# Where people open the Runtime, with the path if there is one
address: https://tools.example.com/agents
# Where the program listens. Put a proxy with a certificate in front of it
listen: 0.0.0.0:4150

database:
  url: { env: AGENTS_DATABASE_URL }
  # The owner of the tables. With it, each start brings the tables up to date. Leave it out to run "migrate" yourself
  ownerUrl: { env: AGENTS_DATABASE_OWNER_URL }
  connections: 10

objects:
  folder: /var/lib/nexgile-agents

# 32 random bytes each: openssl rand -base64 32
encryptionKeys:
  - { id: key-1, key: { env: AGENTS_ENCRYPTION_KEY } }

signIn:
  issuer: https://sign-in.example.com
  clientId: nexgile-agents
  clientSecret: { env: AGENTS_CLIENT_SECRET }

mail:
  smtp:
    url: { env: AGENTS_MAIL_URL }
    from: Agents <agents@example.com>

# Another place than "objects", for the signed lists of the record
record:
  copies:
    s3: { bucket: audit, region: eu-central-1, accessKeyId: { env: AUDIT_KEY_ID }, secretAccessKey: { env: AUDIT_KEY } }

studio:
  address: https://app.example.com
  # what Studio may ask for: also drafts of people who build agents, for the area with "forTests"
  orders: [releases, try, tests, tables]
  # each run of the tests of a draft gets a new database here
  testDatabase: { url: { env: AGENTS_TEST_DATABASE_URL }, ownerUrl: { env: AGENTS_TEST_DATABASE_OWNER_URL } }

# Whose signature makes a package one that may run here
releases:
  keys:
    - { name: Finance, publicKey: { file: /etc/nexgile-agents/finance.pub } }

# What your own systems hear of
telemetry:
  record:
    url: https://logs.example.com/ingest
    headers: { Authorization: { env: LOGS_TOKEN } }

areas:
  finance:
    name: Finance
    timeZone: Europe/Berlin
    # ten years
    recordDays: 3650
    # what agents have read, to compare it before a change
    observationDays: 90
    # the business systems, by the names that packages use
    connections:
      ledger:
        kind: http
        settings: { url: https://ledger.example.com/api, sign_in: { header: X-Api-Key } }
        secret: { env: LEDGER_KEY }
        # only for a system that is there for tests: drafts reach it too
        # test: true
    roles:
      administrator: { groups: [it-agents], people: [owner@example.com] }
      operator: { groups: [it-agents] }
      approver: { groups: [finance-leads] }
      auditor: { groups: [internal-audit] }
      # a role that a package asks for: "approval by role:finance-lead"
      finance-lead: { groups: [finance-leads] }
```

A **secret** never stands in the file. Write `{ env: NAME }` for a variable of the environment, or `{ file: /path }` for a file, as containers mount them.

| Setting | Must | Meaning |
| --- | --- | --- |
| `address` | yes | The address in the browser. `http://` only for this machine. The proxy may cut the path off or leave it |
| `listen` | no | Address and port. Without it, the variable `NEXGILE_AGENTS_LISTEN`, which the image sets to `0.0.0.0:4150`, or else `127.0.0.1:4150` |
| `grpc` | no | The [gRPC interface](grpc.md) for programs: a port of its own with its certificate, and which certificate or program is which access key. Without it, no such port is open |
| `clientCertificateHeader` | no | The header in which your proxy hands on the certificate of a client, such as `client-cert`, for [events of systems that show one](event-addresses.md#a-client-certificate). The proxy has to set it itself for every request, or take it away: the program believes it |
| `database.url` | yes, secret | The program's login. It is refused when it is a superuser or owns the tables, because then nothing protects the record. Take the address of the server itself, not of [a pooler that shares connections](database.md#when-something-is-wrong) |
| `database.ownerUrl` | no, secret | The owner's login. It also gives the program's login the role `nexgile_agents`. The Runtime then also builds [missing indexes](search.md#an-index-over-many-parts) by itself. Without it, the variable `NEXGILE_AGENTS_DATABASE_OWNER_URL`: a task that runs `migrate` can then have the same file as the program, which never gets this login |
| `database.connections` | no | At most this many at once (10) for the program, the same number for its [durable engine](engine.md), and one to hear signals. How many programs and processors you need is on [How large](sizing.md) |
| `objects.folder` | one of the three | A folder. With several programs it has to be one that all of them see |
| `objects.s3` | one of the three | A bucket: `bucket`, `region`, `prefix` for a folder in it, and `endpoint` for a service other than Amazon's. `access: machine` takes the role of the machine, the container or the pod; or give a key with the secrets `accessKeyId` and `secretAccessKey` ([what it may do](#the-object-store)) |
| `objects.azure` | one of the three | A container of Azure Blob Storage: `address` of the storage account, `container`, `prefix`, and `access` in the same forms as for a [key service](secrets.md#how-the-runtime-gets-into-a-key-service). `signInAddress` and `audience` only for another cloud of Azure |
| `encryptionKeys` | yes, each `key` is a secret | What the database keeps encrypted can only be read with them. The first one encrypts as soon as every program has it, the others open what is older. [How to change one](change-secrets.md#the-encryption-key). The program does not start without a key that something in the database still needs, nor with another value under the same name. `{ id: …, lost: true }` in place of `key` says that nobody has it any more ([what happens then](change-secrets.md#when-nobody-has-a-key-any-more)). Keep a copy apart from the copies of the database |
| `record.copies` | no | Another place for the signed lists of the [record](record.md): `folder`, `s3` or `azure`, as in `objects`. Take one that the administrators of the database cannot change. Without it, somebody who takes the newest lists away is not found |
| `signIn.issuer`, `signIn.clientId` | yes | From your sign-in service |
| `signIn.clientSecret` | no, secret | Left out for a client that proves itself by PKCE alone |
| `signIn.scopes` | no | `[openid, profile, email, offline_access]` |
| `signIn.groupsClaim` | no | The claim with the groups (`groups`) |
| `signIn.trustAddresses` | no | `true`: an email address counts although the service does not say that it is verified. Only for a service in which nobody can choose their own address |
| `signIn.sessionHours` | no | How long a session lasts, up to a week (12) |
| `signIn.idleMinutes` | no | After so many minutes in which somebody pressed no key and no button they sign in again, from 5 to 10080. Without it, only `sessionHours` ends a session. The pages say in each request how long nobody has done anything (`x-runtime-idle`, in seconds), because they ask for news by themselves, and that is no use of a session. The sign-in service may let the person in again without a question. With `parameters: { prompt: login }` it asks for the password, if it knows that word |
| `signIn.parameters` | no | More parameters for the address of the sign-in page, such as `access_type: offline` for Google |
| `signIn.formerly` | no | The sign-in services of before, and how their people are found again: `issuer`, `people` (`number` or `address`) and, with `address`, `until`. The program does not start with another `signIn.issuer` than before until it is there ([another sign-in service](change-sign-in.md)) |
| `signIn.programs.audience` | no | Programs of your company, and programs in the name of a person, can [ask agents with a token](asked-by-others.md#switch-one-on) of the sign-in service that was made for this audience (`aud`). Without `signIn.programs` no route takes a token. With Microsoft Entra ID, the app registration of the audience needs `requestedAccessTokenVersion: 2` |
| `signIn.programs.scopes` | no | What the card of an agent tells such a program to ask the service for (`[]`) |
| `development` | no | For one person on their own machine, in place of `signIn` ([below](#development)). Never for an installation in which people work |
| `mail.smtp.url` | no, secret | The mail server with its login: `smtps://name:password@mail.example.com`. In the password, `#`, `/` and `@` are written `%23`, `%2F` and `%40`. Without `mail` nobody gets an email, and the inbox shows everything all the same |
| `mail.smtp.from` | with a server | The sender: `agents@example.com` or `Agents <agents@example.com>` |
| `mail.smtp.requireTls` | no | `true`: a server that cannot encrypt gets nothing. `false` only for a server on the same machine or in the same closed network |
| `mail.microsoft365` | in place of `smtp` | A mailbox of Microsoft 365, which takes no password ([its steps](approvals.md#a-mailbox-of-microsoft-365)): `mailbox`, `access` in the same forms as for a [key service](secrets.md#how-the-runtime-gets-into-a-key-service), and `from` when the sender is not the mailbox alone. The connection is always encrypted. `server`, `signInAddress` and `audience` only for another cloud of Microsoft |
| `mail.folder` | no | In place of the two: each email becomes a file in this folder, for trying the Runtime out |
| `mail.replyTo` | no | One address at which your people read answers, such as `service@example.com`. Some people press Reply and write "Yes, that is fine". Every email says what becomes of that: with this setting, that the answer goes there and decides nothing. Without it, that nobody reads it, and the address line says so too while they write ([approvals.md](approvals.md#when-somebody-answers-an-email)) |
| `network` | no | The company's proxy and its own certificate authorities, for every call that leaves the program ([models.md](models.md#proxy-and-certificates)). `insideHosts` names the hosts of your own network that a [webhook](programs.md#hosts-inside-your-network) may call. `otherProxies` names hosts that have a proxy of their own, as a list of `hosts` with a `proxy` without a login. `only` names the only hosts that the Runtime calls at all, written in the same way: it refuses every other one, before anything is sent. That holds for the databases and the servers for files of an area too. It does not hold for `database` and `mail.smtp` of this file |
| `proxies` | with a proxy and [visitors](public-agents.md) | How many proxies stand in front of the Runtime, each of which writes behind the header `X-Forwarded-For` who has come to it: `1` for one reverse proxy, `2` with a load balancer before it, `0` for none. An address with its port behind it, as the Application Gateway of Azure writes it, is read too. The limits for a network need it. Without it, all visitors behind a proxy count as one network, and the answer about the opened agents says so |
| `models` | no | The connections to models, and which model each area has for `main`, `reserve` and `judge` ([models.md](models.md#settings)). Without it, steps that ask an agent fail |
| `renewBy` | no | Days by which secrets of this file should be renewed, such as `signIn.clientSecret: 2028-06-30`, where only the system that made them knows their end. The operators read it 30, 7 and 1 days before ([change-secrets.md](change-secrets.md#a-day-for-a-secret-of-the-settings-file)) |
| `secrets` | no | The company's key services, where secrets of connections can lie: `vault`, `aws`, `azure` and `google` ([secrets.md](secrets.md#how-the-runtime-gets-into-a-key-service)) |
| `studio.address` | no | Nexgile Studio, which this Runtime can be [connected with](connect-studio.md). Without it the program calls no Studio, and packages are installed as files |
| `studio.orders` | no | What Studio may ask for: `releases` (hear which releases there are), `try` ([run a draft once](try-a-draft.md)), `tests` ([run the tests of a draft](connect-studio.md#the-tests-of-a-draft)), `tables` ([look at the tables of a database for tests](connect-studio.md#the-tables-of-a-database)), `fields` ([say which fields the company has in its systems](connect-studio.md#the-fields-of-the-company)) and `rules` ([hold the rules and budgets of units](units.md#in-a-runtime)). `[releases]` without it, `[]` for nothing. Drafts run only in areas with `forTests` |
| `studio.onPages` | no | `true`: administrators of every area connect the Runtime with Studio and trust a key of releases on [a page of the Console](connect-studio.md#the-page-studio). Without it, that needs somebody at the server |
| `studio.contentRules` | no | `true` or `false`: whether new versions of [the rules of the whole organization](content-rules.md) come in from Studio by themselves. Without it, an administrator of every area decides it on a page |
| `studio.testDatabase` | with `tests` in `studio.orders` | A PostgreSQL server with the two logins as in `database`, for the [tests of a draft](connect-studio.md#the-tests-of-a-draft): `url` for the program, `ownerUrl` for a login that may make databases there. It is not the database of this Runtime |
| `boxes` | no | The service that runs code in [sealed boxes](sealed-box.md#install-it): its `address` and the `key` (secret) that both have. `requireTls: false` lets the address begin with `http://`, only for a machine in the same closed network. Without it, code is refused everywhere, and no page is opened in a [browser](web.md#install-the-browser) |
| `office` | no | The service that opens [files of old Office programs](files.md#files-of-old-office-programs) such as `.doc`: its `address` and the `key` (secret) that both have, and `requireTls` as for `boxes`. Without it, an agent hears that such a file cannot be opened here |
| `releases.keys` | no | The public keys whose [releases](releases.md) may be installed. Without one, none can, unless two administrators trust one on [the page **Studio**](connect-studio.md#the-page-studio) |
| `checks.<id>` | no | A server of your company that is asked before a text or an action goes on, over HTTP or an Open Policy Agent ([company-checks.md](company-checks.md#switch-it-on)). It is asked only for the areas that name it. The [filter of a cloud](cloud-checks.md) that looks at texts stands here, too: `azure-content-safety`, `azure-ai-language`, `bedrock-guardrail`, `model-armor` or `nemo-guardrails` |
| `telemetry.record` | no | Every new event of the record as a line of JSON to your own system: to `url`, or into `file` ([telemetry.md](telemetry.md#the-record-as-a-stream)) |
| `telemetry.openTelemetry` | no | Traces, numbers and the log to a collector ([telemetry.md](telemetry.md#traces)) |
| `areas.<id>` | at least one | A part of the company with its own agents, people, connections and limits. The id never changes; it has small letters, digits and `-` |
| `areas.<id>.timeZone` | yes | Limits "per day" and schedules follow it |
| `areas.<id>.fileDays` | no | How many days after the end of a case [its files are deleted](files.md#how-long-files-stay), from 1 to 36500. The record stays. Without it, a file stays as long as the record of its run. A shorter time than before holds a week later |
| `areas.<id>.filePasswords` | no | [Who is asked for the password of a file](locked-files.md#when-a-run-waits-for-it) when none that is written down in the area fits: `ask`, a role, and `hours`, how long the run waits, 1 to 720, and 24 without it. Without the setting nobody is asked, and the run goes on without the file. An administrator can change it on the page Files |
| `areas.<id>.fileSizes` | no | [How large files can be](files.md#how-large-files-can-be), in MB: `{ file: 100, start: 500 }`. `file` is the largest file, 1 to 100, and 50 without it. `start` is the most that all files of one start have together, up to 500; without it nobody counts them, or 500 where `file` is more than 50. What stands here is the most that a person can choose on the page Files |
| `areas.<id>.linkPlaces.<name>` | no | From where [links to larger files](files.md#a-link-to-a-larger-file) are taken: `{ title, connection, below, looksItself }`. An administrator can add others on the page Files |
| `areas.<id>.recordDays` | no | How many days after the end of a run its record is deleted. Without it, records stay for ever. A shorter time than before holds [a week later](record.md#how-long-it-stays) |
| `areas.<id>.tellsSources` | no | `true`: Studio hears which [databases the area has](connect-studio.md#the-databases-of-an-area), whether they answer, and the names of their tables and columns. Without it, nothing of them. `false` in the file: no page can allow it |
| `areas.<id>.tellsUse` | no | What Studio gets to know of the use, for its [reports over all Runtimes](all-runtimes.md#what-a-runtime-tells-for-it): `no`, as without it: runs, failed runs, cost and scores alone. `numbers`: every number, and nobody by name. `people`: also for whom it was. What stands here is the most that a page can allow. Only with the feature `usage` |
| `areas.<id>.tellsWhoChanged` | no | `true`: Studio hears the name of whoever changed a setting of the area last, for its page [Laws and standards](rules-for-laws.md#see-what-is-missing-and-repair-it). Without it, only the day. `false` in the file: no page can allow it |
| `areas.<id>.observationDays` | no | How many days the Runtime keeps [what agents have read](observations.md), to compare it before something is changed. 90 without it |
| `areas.<id>.conversations` | no | For [conversations with agents](conversations.md): `textsFor` names the roles that may read what other people say in theirs (`administrator`, `builder`, `operator`, `approver`, `auditor`), and each look stands in the record. Without it, nobody. `releaseDays` (1 to 365, 30 without it) says for how long a conversation keeps the version of the agent with which it began. `messageDays` (1 to 36500) deletes a message so many days after it was sent, [also while its conversation goes on](conversations.md#how-long-it-is-kept), with its answer and the files that came with it. Without it, messages stay as long as their conversation. `summaryDays` (not shorter than `messageDays`, and the same without it) says how long the summary of a long conversation may still say what was in them |
| `areas.<id>.content` | no | What happens with card numbers, email addresses, keys and hidden orders in texts ([content-checks.md](content-checks.md#what-an-area-chooses)), with names, addresses and the numbers of a person ([personal-data.md](personal-data.md#switch-it-on)), and with texts that hurt people ([harmful-content.md](harmful-content.md#switch-it-on)). Without it, the careful values hold |
| `areas.<id>.callMakers` | no | The roles that may make a schedule which [calls a web address](schedules.md#who-may-make-one) with a method that can change something. `[administrator]` without it, `[]` for nobody. Only with the part `schedules` |
| `areas.<id>.checks.<id>` | no | Which of these servers this area asks, where (`places`), and what follows while it is away (`away`): `stop`, which holds without a word about it, `ask` or `go_on` |
| `areas.<id>.connections.<name>` | no | A business system that agents and workflows of this area may call. A package names it in its `connections.yaml` with the same name, at most 63 small letters, digits and `-`. No other area reaches it. With `sign_in: { person: … }` each person uses [their own account](person-access.md) there |
| `….kind` | yes | `app`, for a system of [the catalogue](ready-connections.md#set-one-up) (with the switch `connections`), `http` ([http.md](http.md)), `a2a` for [an agent of another platform](other-agents.md) (with the switch `a2a`), `document_system`, for [SharePoint, Google Drive, Confluence or Notion as the source of a knowledge base](document-systems.md) (with the switch `knowledge`), `git`, for [the repositories in which agents work](repositories.md) (with the switch `connections`), `index`, for [an index of your company](company-index.md) (with the switch `knowledge`), `graph`, for [a Neo4j of your company with the facts of a knowledge base](knowledge-facts.md#in-a-neo4j-of-your-own) (with the switch `knowledge_facts`), `mcp` ([mcp.md](mcp.md)), `servicenow` ([servicenow.md](servicenow.md)), `sharepoint` ([sharepoint.md](sharepoint.md)), `sftp` for [a server for files](file-places.md#sftp) (with the switch `files`), `sql` ([databases.md](databases.md)), `web`, for [a search and pages on allowed sites](web.md) (with the switch `web`), or `worker`, for [your own functions](workers.md#let-it-in) |
| `….settings` | yes | Where the system is and how the Runtime signs in, as the page of the kind says |
| `….secret` | when it signs in, secret | Where the key, the token or the password lies: a file, a variable, a key service, or `stored` in the Runtime ([secrets.md](secrets.md#where-a-secret-can-lie)). A changed secret works without a restart |
| `….test` | no | For the tests of a package alone: `true` for a system that is there for tests, or where one is made for each test ([tests.md](tests.md#business-systems-for-tests)). Without it no test calls this connection. Not for a `worker` |
| `….secrets` | only for a `worker`, secret | Where the secrets of its functions lie. `….settings.functions` says which function gets which ([workers.md](workers.md#secrets-for-a-function)) |
| `areas.<id>.connectionHosts` | no | Hosts inside your network to which a [connection that a page saves](connections.md#what-a-page-may-not-do) may lead, such as `[erp.internal.example.com]`, at most 200. Without it, a page leads only outside. It is also the list of hosts at which a page may let the Runtime sign in to a database [as its own machine](databases.md#connect-a-database-on-a-page), such as `bigquery.googleapis.com`, or in a [memory service](memory.md#connect-one) of a cloud. For the connections of this file it says nothing |
| `areas.<id>.outside.places` | no | The [companies in whose accounts](outside-places.md) code and browsers of the area may run, when an administrator connects one: `[e2b, browserbase]`, one of them, or `[]` for none, so that everything runs in your own network. Without it, the administrator decides |
| `areas.<id>.mcpServers` | no | Which [MCP servers](mcp.md#a-connection-that-a-page-saves) an administrator may add on a page (with the switches `mcp` and `settings`): `offered` names some of [the list](mcp.md#well-known-servers), such as `[github, linear]`; `others: false` allows no address that is not on it; `hosts` names hosts inside your network that a page may lead to. Without it: the whole list, any address on the internet, and nothing inside |
| `areas.<id>.events.<start>` | no | With which secret another system signs the events that [start a workflow](starts.md#with-a-signature). `<start>` is the package, the workflow and the id of the start, such as `refunds.refund.order-returned` |
| `areas.<id>.eventAddresses.<name>` | no | How another system signs its events, which of them are taken, and which value of a message becomes which value of the run ([event-addresses.md](event-addresses.md#for-whoever-runs-the-runtime)). With the switch `event_addresses`. A secret never stands here |
| `areas.<id>.hashKeys.<name>` | no, secret | Where a key lies with which steps [sign a text for a partner](reshape-data.md#sign-a-text-for-a-partner): a file, a variable or a key service, as for every [secret](secrets.md#where-a-secret-can-lie), but not `stored`. At least 24 bytes. `<name>` is what packages call it: small letters, digits and `-`, at most 64, and at most 100 keys. A changed key works without a restart |
| `areas.<id>.secrets.<name>` | no | [A secret with a name of its own](named-secrets.md#in-the-settings-file), which several places of the area share as `{ named: <name> }`: `title`, `about`, `owner`, `place` and `renewBy`, never its value. With the switch `connections` |
| `areas.<id>.secretPlaces` | no | Where a page may let such a secret lie, beside the Runtime itself: `vault`, `aws`, `azure`, `google`, `env` and `file`, each with names or the beginning of names, such as `["finance-*"]` ([named-secrets.md](named-secrets.md#where-a-secret-can-lie)). Without it, only in the Runtime |
| `areas.<id>.releasesFolder` | no | A folder whose releases are [installed by themselves](releases.md#four-ways-to-install) |
| `areas.<id>.documentsFolder` | no | Where the texts of the documents lie that rules quote ([map-watch.md](map-watch.md#the-folder-for-documents)). Without it, nobody notices when a quoted sentence is not there any more, and the owners hear of that after three days |
| `areas.<id>.pageOwners` | no | The roles that may say which documents agents may decide with, such as `[support-lead]` ([knowledge.md](knowledge.md#who-approves-a-page)). Without it, nobody may |
| `areas.<id>.nightRest` | no | [Not at night](night-rest.md): when agents may make a telephone ring. `hours`: from and until, such as `"08:00-20:00"`, by the clock where the telephone is. `freeDays`: days on which nothing goes out, `mon` to `sun` and `holidays`; without it Sundays and public holidays. `emails: true`: the same counts for emails to people outside of the company. `always`: packages and actions that go out at any hour. `counts`: actions that reach a telephone without having its number. `numbers`: telephones that may ring at any hour. Without `hours` everything goes out as soon as it is ready. Only with the feature `flows` |
| `areas.<id>.telephones` | no | [Which telephones agents reach](telephone-numbers.md). `home`: the country of a number that says none, such as `DE`; agents are told it. `countries`: the only ones that are reached, `home` always among them; without it all. `beyond`: what happens with a number of another one, `ask` (a person decides, the usual) or `refuse` (nothing goes out). `costly`: the same for a number that costs more than an ordinary call. `numbers`: telephones that may be reached all the same. Countries by ISO 3166, in two capital letters. Only with the feature `flows` |
| `areas.<id>.workingTime` | no | When [people of the area work](approvals.md#only-while-people-work), for answers whose time runs only on working days or in working hours. `week`: from and until for each day that is no free day, such as `{ mon: "08:00-16:30", fri: "08:00-14:00" }`. `holidays`: the place whose public holidays are free, such as `de-be`, as for a [schedule](schedules.md). `closed`: days on which the company is closed, such as `["2027-12-24"]`. Without it: Monday to Friday, 09:00 to 17:00, no holidays. Only with the feature `flows` |
| `areas.<id>.writing` | no | How people [write days and numbers](approvals.md#a-day-or-a-number-that-can-be-read-in-two-ways) to this area. `days`: `day_first` (03/04/2027 is 3 April), `month_first` (4 March) or `ask` (a person decides where nothing in the text says it). `numbers`: `comma` (1.234,50), `point` (1,234.50) or `ask`. Without it nobody is asked where nothing says it, and a person is asked only when the text itself speaks for the other one |
| `areas.<id>.testsFromCases` | no | `false`: no [test of a real case](case-tests.md) of this area goes to Studio, and no page can allow it. Without it, two people of the area can agree to one |
| `areas.<id>.improvesIn` | no | The id of an area with `forTests` in which Studio may [try a change of an agent](improve.md) with what went wrong in this area. Without it, or with `false`, what went wrong here is for nobody else. It needs the switch `quality` and `studio`. A page of the Console can change it too |
| `areas.<id>.qualityRounds.money` | no | What [rounds of judging that somebody asks for](quality.md#judge-the-runs-that-you-choose) may cost on a day in this area, all together, in US dollars as text: `"5.00"` without it. A page of the Console can change it too |
| `areas.<id>.takeBackSeconds` | no | So many seconds after a yes or a no [whoever decided can take it back](approvals.md#i-have-pressed-the-wrong-one), and nothing happens before: 0 to 600, 5 without it. 0: a decision counts at once |
| `areas.<id>.confirmWithinDays` | no | For so many days an entry of the business map stays in use while its owner is asked whether it is still right: 1 to 365, 14 without it ([map-watch.md](map-watch.md#what-a-change-means)) |
| `areas.<id>.work` | no | The name, the colour and the sign of the company on the [pages for employees](work.md#name-colour-and-sign), a text about the data, and whom to ask. A page of the Console can change it too |
| `areas.<id>.locked` | no | Settings of the area that no page of the Console changes, such as `[content, models.main]` ([area-settings.md](area-settings.md)) |
| `areas.<id>.twoPeople` | no | Settings for which a change in the Console always needs a second administrator, with the same names |
| `areas.<id>.doorRequestsPerMinute` | no | So many requests may one access key of an [agent of another kit](open-door.md#too-many-requests) send through the open door in a minute: 1 to 100000, 300 without it. Each process of the Runtime counts for itself |
| `areas.<id>.forTests` | no | `true`: an area for trying things out. Its pages and emails [say so](#an-area-for-tests-says-so). It also takes a release without a test report, and [drafts from Studio](try-a-draft.md) when `studio.orders` has them. Agents there use its connections [without an identity](identities.md#where-nothing-is-real). Give it no connection to a system with real work |
| `areas.<id>.testsReach` | no | Only with `forTests`. Before something goes [from a test to somebody outside of the company](only-a-test.md), a person decides. `people`: domains, email addresses and telephone numbers of those who know that it is a test. `connections`: those through which nobody gets anything for real. Administrators can change both [in the Console](area-settings.md) |
| `areas.<id>.replyTo` | no | Another address than `mail.replyTo` for the answers to the emails of this area |
| `areas.<id>.connectionsLeftOut` | no | Names of connections that an area with `forTests` goes without, such as `[erp]`. A release that names one can become active there all the same. A step that calls it does not reach a system, and says so. A [Runtime for a trial](trial-runtime.md) uses it |
| `areas.<id>.connections.<name>.test` | no | `true`: the system behind it is there for tests. Only then does a [draft that somebody tries](try-a-draft.md) reach it, and only in an area with `forTests` |
| `areas.<id>.features` | no | The [new parts](#new-parts-of-an-area) that are on in this area, such as `[files, sealed_box]`. What is not named is off |
| `areas.<id>.memory.people` | no | Which fields of an input name somebody who signs in here, such as `employeeEmail: email`, so that they find [what agents remember about them](memory.md#what-is-kept-about-me). It counts when `memory` is among the features |
| `areas.<id>.memory.services` | no | Which [memory services of other companies](memory.md#a-memory-service-of-another-company) an administrator of this area may connect: `mem0`, `agentcore`, `azurefoundry`, `vertex`, `supermemory`, `own` for [one of your company](own-memory-service.md), and `mcp` for [the tools of an MCP server](memory.md#the-tools-of-an-mcp-server). `[]`: none. Without it, each of them |
| `areas.<id>.memory.owners` | no | Which fields of an input name the same customer, supplier or other owner for [programs that write into the memory](memory.md#the-rules-for-programs), such as `customer: [customerId, client]`. Without it, the usual names of a customer's number do |
| `areas.<id>.memory.kinds` | no | Kinds of entries that only this area has, such as `[warranty]`, up to 20. Or [each kind with what holds for it](memory.md#what-an-entry-is-and-how-much-it-weighs): `words`, `importance`, `fades`, and who may have its entries: `agents`, `programs`, `roles` |
| `areas.<id>.memory.usualKinds` | no | Which of the nine usual kinds this area has, such as `[preference, date]`. `[]` leaves only its own ones. Without it, all nine |
| `areas.<id>.memory.weight` | no | `importance` (`low`, `usual`, `high`) and `fades` (`never`, `year`, `quarter`, `month`) of each entry of whose kind nothing else is said, and whether reading an entry keeps it alive (`readingKeeps`). Without it: `usual`, `never` and `false` |
| `areas.<id>.memory.health` | no | The [nightly look](memory.md#what-is-wrong-in-the-memory) for entries that say the same, contradict each other or are old: `at`, the time of day (`"02:00"`), `days` after which an entry that nobody has read is old (180, from 1 to 3,650), and `usd`, what a model may cost in one night (0: none is asked). `false`: nobody looks |
| `areas.<id>.memory.programs` | no | For what programs send: `ask: true` lets each entry wait until a person says yes, `days` is how long an entry is kept at the most, 1 to 3,650. Usually 365 and without a yes |
| `areas.<id>.memory.waitSeconds` | no | So long a step waits for such a service before it goes on with the database, 0.2 to 30. Usually 2 |
| `areas.<id>.files` | no | Which program looks for viruses in [files that come in](files.md#look-for-viruses), how long one stays that no run begins with (24 hours), and [how much room](files.md#how-much-room-they-take) all files of the area may take (`spaceGb`, without a limit when nothing is written). It counts when `files` is among the features |
| `areas.<id>.roles` | yes | Who has which role, by group or by email address. At least an administrator |

### An area for tests says so

Somebody who tries an agent out and somebody who does real work see the same pages and get the same emails. So whatever comes from an area with `forTests: true` says it:

| Where | What it says |
| --- | --- |
| Every page of the Console, and the pages for employees | **Test area** beside the name of the area, also where somebody chooses one. The title of the window begins with "Test:", and with it the head of a printed page |
| Beside a button that decides, answers or starts something | "This area is for tests, not for real work." |
| Beside "Yes", when the action goes to a connection without `test: true` | That nothing says that this system is one for tests, and that it can happen for real. On the card in a conversation, beside several of them at once, on a card in a chat program, and where [another program](asked-by-others.md) asks the person (`realSystem`) too. Nothing keeps an area for tests from using the account of the real bank, and whoever reads "test" presses lightly |
| In place of both, when somebody outside of the company would get it | "After a yes this goes out for real", and [who gets it](only-a-test.md). A person is asked there also where the package asks nobody |
| Beside "Start" and "Start now", when a run can change something through a connection without `test: true`: with an action of its steps, its agents or a workflow that it starts | The same, with the names of these connections. A program reads them as `realSystems` at the form of a start and at a schedule |
| Emails to people of the area | The subject begins with "Test:", also with the words of a package, and the email begins with that sentence. Only an email about a [text that can hurt somebody](harmful-content.md) keeps its subject: whoever wrote it may mean it |
| Cards in Slack, Teams and the other chat programs | The title begins with "Test:" |
| [Alerts](alerts.md), [planned reports](usage.md), the files for an auditor | The name of the area, as `Finance (test area)` |
| People [outside the company](approvals.md), and visitors of a [public agent](public-agents.md) | "This is a test. It is about nothing real", in each email, on the page behind the link and in the window |
| The card of an agent for [other programs](asked-by-others.md), which shows the same agent of the real work beside it | The name begins with "Test:", and the description with "This agent is there for tests, not for real work." |

**An area for real work has no word of it anywhere**, so what says nothing is real. A program reads it too: `GET /api/v1/me` and `GET /api/v1/areas/<id>` have `"isForTests": true`.
`packages/agent-runtime/src/for-tests` has the words, and a test holds each part that writes to people to them (`scripts/__tests__/said-for-tests.test.ts`).

### Addresses that somebody types

A person types an address on a page, a package names one, or another program sends one. The Runtime stands in your network, so such an address could lead it to a system that nobody outside may reach. One rule holds for all of them: calls to [your own programs](programs.md#hosts-inside-your-network), [alerts](alerts.md), [websites of a knowledge base](knowledge-bases.md), [pages of the web](web.md), what a page saves as a [connection](connections.md#what-a-page-may-not-do), a model, an MCP server or an agent of another platform, and the sites that a program in a [sealed box](sealed-box.md) may call. What the settings file names itself is not held to it, because whoever writes that file runs the machine.

| Where the address leads | What happens |
| --- | --- |
| To the internet | It is called, over `https` |
| Into your network, to this machine (`localhost`, `127.0.0.1`), or to an address that is given to nobody. Also by name: a name without a dot, and one that ends in `.internal`, `.intranet`, `.local`, `.private`, `.corp`, `.home` or `.lan` | Refused, unless the settings name the host: `network.insideHosts`, `connectionHosts` of the area, or `sitesInside` of the sealed boxes |
| To the place where a cloud gives a machine its keys (`169.254.169.254` and the like, also by its name), to an address that holds only on one cable, or to many receivers at once | Never called, whatever the settings say |

- **What counts is the number.** The name is looked up when somebody saves the address, and one number that may not be called is enough to refuse it, also when others are fine. Calls to a program, an alert, a website and a page of the web look again before each call, and go to the very number that was looked at. A saved connection is looked at when it is saved: later, its host has to show the certificate for its name.
- **However the number is written:** `0x7f.1`, `2130706433`, `[::ffff:10.0.0.7]` and `[2002:a00:7::]` are what they stand for.
- **No answer leads on.** The readers of websites and pages follow an answer to another address, and each new address is held to the same rule. Nothing else follows one.
- **Through a [proxy](models.md#proxy-and-certificates),** the proxy looks the name up. The Runtime refuses the names of the second and third row, and the numbers that it knows itself. A name that only the proxy knows goes through, so tell the proxy too where the Runtime may go.
- **`network.only` and the hosts of `otherProxies`** are held against the name that was typed, not against its number.

### What can be read, and is hardly meant

A mistake in the file stops the start, and each one is told with its field and its line: also which name you may have meant, such as `timeZone` for `timezone`. Some things can be read and do not do what you want. The program starts with them, because each can be right. `check` names them below its answer, and the log at the start (`setting_hardly_meant`):

- **A sign that came along when somebody copied:** a space or a line break at the end of a name, quotation marks inside the quotation marks, a sign that nobody sees. A group of the sign-in service called `finance-leads ` has nobody in it.
- **A letter that cannot be read,** because the file was not saved as UTF-8: `Entwürfe` is shown as `Entw�rfe`. A file in UTF-16 is refused.
- **A secret that is not what you gave:** its variable is not set, its file is not there, it has quotation marks around it, or it still says what stood in the example. One line break at its end, as `echo` makes it, is no part of a secret.
- **A role that is nearly one of the Runtime,** such as `aprover`. A package can ask for roles of its own, so the program takes it, and nobody is an approver.

No line says what a secret is.

### When the settings change while cases are open

The program reads the file at its start. Change it, look at it with `check`, and start each program again. Until then nothing of the change holds, and the log says so within a few seconds (`settings_file_changed`). Cases that wait for a person, a system or a time go on with the new settings. Six lines hold them up, or the start:

| You change | What happens to the cases that are open |
| --- | --- |
| The object store, or its `folder`, `bucket`, `container` or `prefix` | The program does not start, and says so: their values and the packages lie in the one of before. The same words come when a disk is not mounted. [What to do](restore.md#the-object-store-is-another-one) |
| The `address`, to another name, port or path | The program does not start before somebody has said whether this is the same Runtime at a new address or a copy of it: [copies.md](copies.md) |
| The `signIn.issuer` | The program does not start before the settings say whether the people are the same ones: [another sign-in service](change-sign-in.md) |
| An area is gone, or has another id | The program does not start while it has open cases, and says how many: nobody could see them any more. Put the area back. To close it for good, first end its cases with a [stop](stops.md) of the area that ends them. An area without open cases is closed at the start (`areas_closed` in the log): nothing new starts in it, and what it has goes after its days or at once: [close-an-area.md](close-an-area.md) |
| A connection is gone, has another name or another `kind` | It is gone at the next start, with where its secret is (`connections_removed`). A case that comes to it waits there, before anybody is asked and before anything is sent, and goes on when it is back |
| An area has no model for a role, or a model with a wrong name, key or no price, or `exchangeRates` lacks the currency of a budget | An agent that comes to it [waits](agent-step.md#a-model-that-is-away) and goes on by itself when it is right |

For the last two, the program looks at its start at each release that is active or has open runs. When the settings do not have a connection, a model or a currency that it needs, the log has `release_lacks` with the names, and the operators read it under **Problems**. Other roles, another time zone, other numbers of days or `forTests` end no case. With `https` in place of `http`, people sign in again.

A secret that cannot be read stops the calls of its connection and not the program; the log says so at the start (`connection_secret_missing`). Several programs on one database must have the same settings: each one works with the connections of its own file, whatever the database says. A row of the database that says something else about a connection or the place of its secret stands in the log as `connection_is_not_as_set`, with the area, the name and when the row was changed. While you start several programs with changed settings one after the other, this is normal for a moment. At any other time somebody has written into the database: find out who.

Your own certificate authority: set `NODE_EXTRA_CA_CERTS` to its PEM file.

**A database that the program cannot reach** is no reason to end at once: it waits a minute for it, and the log says every second where it looks and what it finds there (`database_does_not_answer` with `host`, `port` and `says`): no machine of this name, nothing that listens at the port, or no answer at all, as from a firewall. A wrong login, an address that is none, and two addresses that lead to two databases end the start with the field and what to change.

**A database that wants encryption** gets `?sslmode=verify-full` at the end of its address. The program then checks the certificate and the name in it. It knows the public authorities. Name another one in `NODE_EXTRA_CA_CERTS`, or for the database alone in its address: `?sslmode=verify-full&sslrootcert=/etc/nexgile-agents/database-ca.pem`. The weaker words `require`, `prefer` and `verify-ca` mean `verify-full` here too, because a certificate that nobody checks keeps nobody out.

### New parts of an area

A new part of the Runtime is off until somebody turns it on for an area. There are two ways, and both hold for this area alone:

- **On the page.** An administrator of the area opens **New parts** in the Console and presses **Turn on** beside the part. It holds in every running copy of the program within five seconds, without a restart, and [can be turned off again there](new-parts.md#turn-a-part-on-and-off).
- **In the settings file.** Then the page shows the part as on and cannot turn it off:

```yaml
areas:
  finance:
    features: [files, sealed_box]
```

A part that is on has its pages in the Console of this area, and its routes answer. In every other area the page is not there, and the routes answer 404. `GET /api/v1/areas/<area>` and `GET /api/v1/me` say in `features` which parts are on, to whoever has a role there; without one, the field is not there. A change of the settings file holds from the next start of the program.

To say in the file what the page may do, use the same words as for [every setting of an area](area-settings.md): `locked: [parts]` keeps every part from the page and `locked: [parts.web]` this one, and with `twoPeople: [parts]` a second administrator has to agree.

This table comes out of the list in the code that the page shows too (`packages/agent-spec/src/parts`). **Real account**: tried with the service of a vendor. **Real program**: tried with the real program at the other end, on our own machine. **Made-up service**: tried with a service of ours that answers and refuses as the documents of the vendor say.

<!-- parts -->
| Name | What it is | What it needs | What can leave your network | How it was tried | On from the start |
| --- | --- | --- | --- | --- | --- |
| `a2a` | **[Other agents](other-agents.md)**. Agents of other systems may give work to the agents here, and take work from them. | Nothing | What an agent asks goes to the other agents that an administrator connects, and a result to those who have asked. | Real program, 2026-12-29. With agents that were made with the kits of the protocol for JavaScript and Python, and with the test tool of the protocol. No agent of another company was asked yet. | After a decision: With which agents outside the agents here may work |
| `across` | **[Questions across sources](questions-across.md)**. An agent asks several sources in one question, such as the customers of one system with the invoices of another. Each source gives its part, and a closed process on this machine puts the parts together and forgets them. Documents of a knowledge base know the same customers and orders. | `connections`. `questions`. A [closed process](questions-across.md#in-a-runtime), which comes with the Runtime, to put the parts together | Keys that one source gives, such as the numbers of customers, go to the other sources that an administrator connects. The rows of an answer go to the model of the agent. | Real program, 2027-01-01. With real databases on our own machine. No real model has written such a question yet. | After a decision: Which sources agents may ask together, so that keys of one go to another |
| `alerts` | **[Alerts](alerts.md)**. Somebody is told by email, in a chat or by a call when agents fail, cost too much, get worse or wait. | Better with a mail server for alerts by email | Names of agents and numbers go to the addresses that an administrator names. No text of a case is in them. | Made-up service, 2026-12-28. With a made-up mail server, Teams, Slack and program. Nobody was told by a real one yet. | After a decision: Who is told, and at which addresses |
| `answer_sources` | **[Every sentence with a source](sources-of-answers.md)**. The sentences of an answer are held against what the agent has read. When too few have a source, a person decides, or the agent answers again. | Nothing | A sentence and the places it could come from go to the model that the agent has for it. | Real account, 2026-12-29. With two models of a vendor, over a real account. | Prepared, step 2 |
| `app_sources` | **[Business systems as tables](app-sources.md)**. Salesforce, SAP, ServiceNow and Dynamics 365 are asked like a database: each object is a table, and nothing in them is changed. Each question says before how many calls it needs, and one that needs too many is refused. | `connections` | The conditions of a question go to the system that an administrator connects. | Made-up service, 2027-01-01. With strict made-up copies of the four systems that refuse what the documents of their makers refuse. Not with a real account yet. | After a try: A real account at one of the four systems, with the check of a connection |
| `budgets` | **[Limits](budgets.md)**. What the area, an agent, a person or a key may use in an hour, a day, a week or a month. At the limit, runs wait, go one at a time or are refused. | Nothing | Nothing | Real program, 2026-12-31. It asks nobody outside. It was tried with the real Runtime and its database. | Prepared, step 1 |
| `changes_overview` | **[Overview of the changes](audit-overview.md)**. Above the list of the changes stand their numbers, what is worth a look, such as many refusals or a key that rested for months, and whether the record is whole. | `settings` | Nothing | Real program, 2026-12-31. It asks nobody outside. It was tried with the real Runtime and its database. | Prepared, step 1 |
| `channels` | **[Channels](channels.md)**. People talk with agents where they write already: in Teams, Slack and Telegram. | `chat` | What people and agents write there goes through Microsoft, Slack or Telegram. | Made-up service, 2026-12-29. With made-up copies of Teams, Slack and Telegram that refuse what their documents refuse. Not with a real one yet. | After a decision: That conversations go through Microsoft, Slack or Telegram |
| `chat` | **[Chat](conversations.md)**. People write to an agent and read its answer, beside the cases. An agent may put a chart, a table or a document beside its answer, and employees have pages of their own for it. | Nothing | What people write goes to the model of the agent, as the texts of a case do. | Real account, 2026-12-28. With 20 whole conversations with real models of a vendor. | Prepared, step 2 |
| `computers` | **[Computers for agents](computer.md)**. An agent works in a browser of its own, on named sites only. People watch it, stop it and say yes before it sends anything. | A [sealed box](computer.md) that stays open for the browser of the agent, unless an account at Browserbase takes its place | What the agent types goes to the sites that the area allows. The model of the agent sees the pages. Everything on them goes to Browserbase too, but only after an administrator has connected an account there. | Real account, 2026-12-29. With a real model of a vendor, a real browser and real boxes, on made-up sites of ours. | After it is set up: The service of the sealed boxes, with computers |
| `connections` | **[Connections](ready-connections.md)**. An administrator connects business systems on a page, without a file. Many stand ready to choose, and each one can be checked with an account of yours before an agent uses it. The page “Secrets” has the secrets that several places share, and renews one for all of them. | Nothing | What agents ask and change goes to the systems that an administrator connects. | Made-up service, 2026-12-31. Databases with the real servers in containers. The ready connections with made-up services that refuse what the documents of the vendors refuse, not with a real account yet. | After a decision: Which systems agents may read and change |
| `event_addresses` | **[Addresses for events on a page](event-addresses.md)**. An administrator says on a page how another system signs its events, renews its secret, and chooses which value of the run stands where in the message. An operator sees what arrived and has a message taken again. | Nothing | Nothing | Made-up service, 2026-12-29. With made-up events, signed as the documents of the known systems say. No real system sent one yet. | After a decision: Which systems may start an agent from outside |
| `files` | **[Files](files.md)**. A run can begin with a file, and agents can write files. Scans are read with their handwriting, formulas, charts and stamps, and a person can put a word right. | Better with a [service for old Office files](files.md#files-of-old-office-programs) for Office files of before 2007 | What an agent opens goes to its model: the text of a file, and a picture where the model can see. Pages of a scan go to a service of another company only after two administrators have said yes. | Real program, 2026-12-31. With real files, a real SFTP server, and small models on our own machine that read scans. The virus scanner, and the drives and services in the cloud, were made up. | Prepared, step 2 |
| `flows` | **[People outside and repeated runs](outside-answers.md)**. People outside answer by email, without an account, and emails have the design of your organisation. An operator repeats a run from one of its steps. A package works with flows and agents of another one. An agent gets long lists in a short form. Steps encrypt and sign. | Better with a mail server for questions to people outside | Emails go to people outside at the domains that an administrator allows, with the values that may stand in them. | Made-up service, 2026-12-29. The emails with a made-up mail server, all else with the real Runtime and its database. | After a decision: Whether agents may ask people outside by email, and at which domains |
| `hosted` | **[Hosted Runtime](trial-runtime.md)**. This area is for trials on a Runtime that somebody else runs for you. | Nothing | Nothing | Real program, 2026-12-29. With the real program and its image on one computer. No trial has run at a provider yet. | After a decision: Only for a trial that somebody else runs for you |
| `knowledge` | **[Knowledge bases](knowledge-bases.md)**. Collections of documents that agents search, with the place each answer comes from. One search can go over several of them. | Better with a [model](models.md) for `embedding` to find what has the same meaning in other words. Better with a [sealed box](sealed-box.md) with a browser for websites that show their text only after their scripts have run | The parts of the documents and the questions go to the model for the search by meaning, when the area has one. | Made-up service, 2026-12-31. The search with a real model on our own machine. Models of vendors and document systems with made-up services, not with a real account yet. | After a try: A real document system and a model for the search by meaning over a real account |
| `knowledge_facts` | **[Questions over several documents](knowledge-facts.md)**. A knowledge base keeps what its documents say about the things of the company, and answers questions that go from one to the next. | `knowledge`. A [model](models.md) for `search-draft` or `main` to read the facts out of the documents | The documents that somebody chooses, and the questions, go to the model that reads them. The facts also go to a Neo4j of yours, when an administrator connects one for them. | Real account, 2026-12-30. Two models of a vendor read 20 documents with 40 facts and answered 40 questions about them, over a real account. The facts in a real Neo4j on our own machine, not in a hosted one yet. | After a try: The same as the knowledge bases, on which it stands |
| `mcp` | **[More of MCP](mcp.md)**. Tools of an MCP server may ask back, send files and work for a long time. | Nothing | What an agent gives a tool goes to the servers that an administrator connects. | Made-up service, 2026-12-28. With made-up servers for each way to sign in. How 20 real servers want a sign-in was read without an account. None was used with an account yet. | After a decision: Which servers get what an agent gives a tool |
| `memory` | **[More for the memory](memory.md)**. Workflows keep a number, a text or a list from one run for the next one. The page Memory shows this and what agents remember, who used it and what is not in order, and a person can take out what is about them. Other programs may write into it too. | Better with a [model](models.md) for `embedding` so that an agent finds what it remembers by its meaning | Nothing, until an administrator says yes to a memory service outside. Then it holds what agents remember. | Real program, 2026-12-31. With the real Runtime and its database. The six memory services outside were made up. | After a decision: What agents may remember about people, and for how long |
| `model_choice` | **[Models for new agents](models.md)**. Studio proposes which model of this area fits a new agent, with what it costs. For an area for tests. | A [connection with Studio](connect-studio.md) because the proposal is made there | Of each model of the area: its price, how much it reads and writes, what it can do, the labels of its connection, and how soon it begins. Also the exchange rates of the area. No address, no key and no text. | Real program, 2026-12-31. With the real Studio and the real Runtime on one machine, and made-up models. | After a decision: Studio hears what the models of this area cost and what they can do |
| `models` | **[Several models for each role](models.md)**. A list of tested models that step in when one is away, and temperature and top-p for each role. Eleven makers of models stand ready to choose, each with what it can and where your data goes. A time line says for each run what took how long, down to the first word of a model. | Nothing | The texts of a case can go to each model of the list, also at another vendor. | Made-up service, 2026-12-31. With made-up vendors that fail in each way that the real ones document. Not with two real accounts yet. | After a decision: To which other vendors of models the texts of a case may go |
| `organization_rules` | **[Rules of the organization](content-rules.md)**. A page for the content rules that hold in every area: which version works here, and a way to bring one in from Studio or as a signed file. Where a rule says so, agents speak about their topics alone, texts without sense are stopped, and a model says which sentence is against a rule in words. Your other programs can have a text checked by the same rules. The page “Evidence” says what the record shows for whoever checks the rules of a standard. With the page “Requests of people”, somebody who wants to see, correct or delete their own data gets an answer in time, and agents keep to it when somebody says no to what they do. The page “Promises and deadlines” says what agents have promised by a day and what letters want by one, and nobody has in hand. The page “Mails that came back” says which mails of agents could not be delivered after their run was done. On the page “Danger in letters” stands each letter that may say that somebody was hurt, or can be: people of your company have it at once, and what an agent sends or pays because of it waits for them. | Better with a [connection with Studio](connect-studio.md) to hear of a new version by itself. Better with a [model](models.md) for `judge` for rules in words, and to know the topic of a message well | Studio hears which version works here. With a set of rules for a law or a standard it also hears numbers: what the record of each day holds, how the settings stand, and which requests of people about their data came and were answered. Nothing of a case and no name of a person is in them. A text that a rule in words is about goes to the model of the area that judges. | Real program, 2026-12-31. With the real Studio and the real Runtime on one machine. | After a decision: Studio gives rules to this area, and hears which ones work here |
| `outside_index` | **[Outside index](company-index.md)**. A knowledge base may be searched in an index outside this Runtime. | `knowledge` | The parts of the documents and the questions go to the index that an administrator connects. | Real program, 2026-12-31. With 12 stores in containers on our own machine. 5 that exist only in the cloud were made up. | After it is set up: An index outside for the documents |
| `programs` | **[For programs](programs.md)**. Other programs follow runs live, and are called when a run is over or waits for a person. A page has the code with which a program calls an agent, in the language that you choose. | Nothing | Which run is over, and how, goes to the addresses that an administrator allows. What a run brought out only where an administrator chooses it. | Made-up service, 2026-12-29. With made-up programs on one machine, also after the network was cut. No real finance system was called yet. | After a decision: Which addresses are told about runs |
| `public_agents` | **[Public agents](public-agents.md)**. People without an account talk with an agent: on a page with a link, in a window on your website, or over A2A. An administrator opens each one, with a reason. | `chat`. Better with a mail server for the code with which a visitor proves who they are | What the agent answers is read by whoever writes to it. A code goes to the email address that stands in your own system. | Real program, 2026-12-31. With a made-up shop on another host, a scripted model and a made-up mail server. No real visitor has written yet. | After a decision: Which agents people without an account may talk with, and on which websites |
| `quality` | **[Quality](quality.md)**. Judges and people rate what agents did, a single run, a whole conversation or many runs of before at once, and the marks are kept. A real run can become a test. | Better with a [model](models.md) for `judge` for judges that are models. People can rate without one | What an agent was given and what it wrote goes to the model that judges. Studio gets a test out of a case only where an administrator allows it, without the names of people. | Real account, 2026-12-29. The judges with two models of a vendor, over a real account. | Prepared, step 2 |
| `questions` | **[Questions](questions.md)**. Agents answer questions out of approved tables, also out of MongoDB and files of JSON. A program checks each query before a database gets it. | Nothing | A question, the names of the approved columns and the rows of an answer go to the model of the agent. | Real account, 2026-12-29. With 60 questions to two models of a vendor over a real account, and with real databases in containers. | Prepared, step 2 |
| `run_questions` | **[Questions about runs](run-questions.md)**. People ask about runs in plain language, and each number in the answer opens the runs behind it. | `runs`. A [model](models.md) for `main` to understand a question and to put the answer into words | The question and the numbers go to the model. The text of a case never does. | Made-up service, 2026-12-29. With made-up models that follow a script. How well a real one understands was not measured yet. | After a try: How well a real model understands the questions |
| `runs` | **[Finding runs](console.md)**. Runs are found by everything in them. A run stands on the picture of its workflow, and two runs stand beside each other. | Nothing | Nothing | Real program, 2026-12-31. It asks nobody outside. It was tried with the real Runtime and its database. | Prepared, step 1 |
| `schedules` | **[Schedules on a page](schedules.md)**. An administrator says on a page when something starts, on which days not and with what. A schedule can also call a web address by itself. An operator pauses it, lets it go on and starts it now. | Nothing | Nothing, until an administrator writes a schedule that calls a web address. Then this address gets what stands in the schedule. | Real program, 2026-12-31. With the real Runtime and its database. The web addresses that it called were those of a made-up service. | Prepared, step 1 |
| `sealed_box` | **[Sealed box](sealed-box.md)**. Code of an agent runs alone in a closed place, without the network and without secrets. | A [sealed box](sealed-box.md) for the code, unless an account at E2B takes its place | Nothing, until an administrator connects an account at E2B. Then the code runs there, with its files and what it writes. | Real program, 2026-12-28. With real boxes in containers and in a cluster, and with programs that try to get out. | After it is set up: The service of the sealed boxes |
| `settings` | **[Changing settings](area-settings.md)**. An administrator changes settings of the area in the Console. Each change has a reason, stands on the page “Changes” and can be taken back. | Nothing | Nothing | Real program, 2026-12-29. It asks nobody outside. It was tried with the real Runtime and its database. | Prepared, step 1 |
| `signs` | **[Signs of life](connect-studio.md)**. Agents are asked about once an hour whether they answer. That costs a cent a day for each agent at the most, and Studio shows it. | A [connection with Studio](connect-studio.md) because the list of agents there shows it | Studio hears that an agent has answered and how long it took, and not a word of the answer. | Real program, 2026-12-28. With the real Studio and the real Runtime on one machine, and a made-up model. | After a decision: Studio hears each hour whether agents answer, and each question to a model costs a little |
| `start_lists` | **[A run for each line of a table](start-lists.md)**. Somebody who may start a workflow by hand gives a table, from Excel for example, and a run begins for each of its lines. Before that they see which lines do not fit and why. Afterwards one page shows how each line stands, and the table comes back with what came of it. | Nothing | Nothing | Real program, 2027-01-02. With the real Runtime and its database, with tables of up to 2,000 lines. | Prepared, step 1 |
| `tours` | **[Short tours](tours.md)**. The first time somebody opens a larger part, a card offers to show it in a few steps. It stands under Help afterwards. | Nothing | Nothing | Real program, 2026-12-28. It asks nobody outside. It was tried with the real Runtime and its database. | Prepared, step 1 |
| `translations` | **[Reading in your own language](approvals.md)**. Whoever has to decide and cannot read the text has it translated by a model, beside the text itself. A program compares the numbers, days and addresses of both. | A [model](models.md) for `main` for the translation | The texts of an approval or a question go to the model of this area when somebody presses the button, by the same rules as the texts of an agent. | Made-up service, 2027-01-02. With made-up models that translate well, leave something out or follow an order in the text. How well a real one translates was not measured yet. | After a try: How well a real model translates |
| `usage` | **[Reports of the use of agents](usage.md)**. What any days cost, how fast agents were and how many runs failed, for each person, program or cost centre. Finance gets a file, or reads it with a key that can do nothing else. | Nothing | Nothing, until an administrator has a report sent by itself. Then it goes to the people or to the program that they name. | Real program, 2026-12-31. It asks nobody outside. It was tried with the real Runtime and its database. | Prepared, step 1 |
| `web` | **[The web](web.md)**. Agents search and read pages on the sites that you allow, and on no other one. | Better with a [sealed box](sealed-box.md) with a browser for pages that only a browser can show | What an agent searches for goes to the search service that an administrator names, and which page it reads to that site. | Made-up service, 2026-12-29. With made-up search services that refuse what the documents of the real ones refuse, and a real browser on sites of ours. | After a decision: Which sites agents may read, and which search service hears what they look for |
| `workbench` | **[Workbenches for agents](workbench.md)**. An agent works at a shell of its own, with files, named packages and your code repositories. People watch each command, stop it and take the workbench over. | `sealed_box`. A [sealed box](workbench.md#install-it) with a shell for the commands of the agent | Commands can send what the agent has to the sites that the area allows for them, and the names of packages go to the registry that an administrator names. The model of the agent reads what the commands print. | Real program, 2026-12-31. With real boxes in containers and in a cluster, with more than 50 written ways out of them, and with a scripted model. No real model has worked on one yet. | After it is set up: The service of the sealed boxes, with a shell |
<!-- end -->

The page **Overview** of the area shows in the Console what is on. How a new part is built behind its switch: [new parts](new-parts.md#the-switches-of-an-area).

### The object store

Values that are too big for a row, the files of releases, and the code of the last four versions of the Console (about 4 MB each, for pages that are open [during an update](install.md#updates)) lie in it. The program checks at its start and for `/health/ready` that it can write and read there. Every call goes through the company's proxy, as set in `network`. A bucket with a lock on its objects asks for the MD5 of what is written: from its first refusal on, every call to it carries that.

```yaml
objects:
  s3: { bucket: acme-agents, region: eu-central-1, access: machine }
```
```yaml
objects:
  azure:
    address: https://acmeagents.blob.core.windows.net
    container: agents
    access: { tenant: …, clientId: …, tokenFile: /var/run/secrets/azure/tokens/azure-identity-token }
```

| Service | What the identity needs |
| --- | --- |
| S3 | `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject` on the objects, and `s3:ListBucket` on the bucket. Without the last one S3 says `AccessDenied` for an object that is not there. With a key of KMS on the bucket also `kms:Decrypt` and `kms:GenerateDataKey` |
| Azure | The role "Storage Blob Data Contributor" on the container. The account has no hierarchical namespace |

The program does not start with an object store that is away or refuses, and says where it looked and why, in the word of the service, such as `AccessDenied`, `NoSuchBucket`, `AuthorizationPermissionMismatch` or `ContainerNotFound`. The place for `record.copies` needs no right to delete.

**It belongs to this database.** The program keeps a mark in it, `installation/mark.json`, and does not start with another one or an emptied one. The same holds while it works: when the disk is taken away or another bucket answers, the log says `object_store_is_another`, nothing is read from it, written into it or deleted, and every run waits as if it were away, until the right one is back ([restore.md](restore.md#the-object-store-is-another-one)).

While it is away, no run fails: its steps wait and go on at most half a minute after it is back ([engine.md](engine.md#what-it-promises)). `/health/ready` says that `objects` is down. A service that takes the connection and says nothing for 10 seconds, twice, counts as away. A service that refuses, for example because a right is missing, does too: the runs wait until somebody has put it right.

**While its disk is full**, for a `folder`, the program works on and also starts: people see everything, and whatever has to be written is refused with the reason `disk_full`, or waits. `/health/ready` answers 200 with `"objects": "full"`, so that no load balancer takes the programs away from the people who look. The log says `part_is_full`, and at the start `object_store_is_full`. Make room, and the runs go on by themselves within half a minute.

Meanwhile each line of the log about it has the field `objectStore` with the reason: `AccessDenied, asked to write`, `ECONNREFUSED`, `no answer for 10 seconds`, or which setting to look at when the program has no identity. Such lines are `engine_waits_for_the_object_store`, `part_is_down`, `request_failed` and `installation_not_compared`; `gateway_check_failed` has it in `problem`. A line without the field is about the database. The API says in its answer (503) which of the two cannot be reached.

**When an object is gone or was changed,** whoever needs it gets 500 with the reason `value_lost`, and the Console says that a second try does not help. Everything else goes on: the other events of the same run, the [export](record.md#export-it) of the area, the emails about what waits. A file, a sheet or a release that is lost says so itself. [What is missing, and how it comes back](restore.md#when-something-is-missing).

## Who may do what

Every right is a role in one area. Somebody can have several, and somebody without a role in an area is not told that it exists.

| Role | May |
| --- | --- |
| `builder` | Read agents and runs, [start runs](starts.md) |
| `approver` | Decide what is given to them |
| `operator` | Install, activate, start and stop |
| `auditor` | Read everything, change nothing |
| `administrator` | People, access keys, connections |

An access key has one of these roles, except `approver`, or the role `worker`: with it, an [action worker](workers.md#let-it-in) asks for work and can do nothing else. A key of the role `agent` is for an agent that was built with another kit: with it, the agent uses its tools at the [open door](open-door.md) and can do nothing else.

A package can name roles of its own, such as `finance-lead`. They stand in the same list and are given in the same way. Alone, such a role opens the [inbox](console.md#inbox), the [changed tools](console.md#changed-tools), the starts that [name it](starts.md#for-people-who-are-no-operators) and the runs in the name of its person. It opens no other run, no agent, no release, no cost and no record of the area. Nobody can approve what they started, whatever their roles are.

There are two ways to a role:

- **Through the settings**, by a group of the sign-in service or an email address. It ends there too: when the person leaves the group while they are signed in, they lose the role within 15 minutes, and otherwise with their next sign-in.
- **By hand**, by an administrator, for somebody who has signed in once: on the page [People and keys](console.md#people-and-keys), or with `POST /api/v1/areas/<area>/people/<person>/roles`. Both ask for a reason. The last administrator of an area cannot lose the role.

**A role until a day.** Somebody who stands in for the holidays, or works here for a project, gets the role with its last day (`untilDay`). When that day is over by the time zone of the area, the role ends by itself, within 10 seconds, with a line in the record that says so. In the meantime it counts like any other. Giving the same role again with another day, or with none, changes only its end. An area always keeps an administrator whose role has no last day.

**Who is [away](approvals.md#when-somebody-is-away)** keeps every role.

Each role that is given and each that ends stands in the record of the area, also those of the settings, with the group that gave it. So the Console can say [who had which role on a past day](console.md#people-and-keys), and `GET /api/v1/areas/<area>/role-times` says it to a program of an auditor.

### When somebody leaves

Close their account at the sign-in service, or take them out of its groups. What the Runtime does then depends on what it hears:

| What it hears | What happens |
| --- | --- |
| The service says that the account is closed. Keycloak and Microsoft Entra ID do, when the person is signed in at that time | Within 15 minutes they count as gone, everywhere. With their next sign-in, everything is as before |
| The person is in no group any more, and signed in at that time | Within 15 minutes they lose these roles. Those that were given by hand stay |
| Only that the sign-in has ended (a deleted account at Keycloak, most other services), or nothing, because they were not signed in | They cannot sign in any more. Their roles stay for 90 days after they were here for the last time, because nobody can tell them from somebody on leave who wants to hear what waits. Whoever works in a [chat program](channels.md#when-somebody-leaves) alone hears it there before they end |

So say it here too: an administrator presses **Has left** on the page [People and keys](console.md#people-and-keys) of each area, or a program of theirs sends `DELETE /api/v1/areas/<area>/people/<person>`. It takes every role in the area away at once, also those of a group, and **nothing gives one back before an administrator does**: not the group in which they still are, and not a new sign-in. Say it first and close the account afterwards, or the other way round: both are right. Somebody who has no role in any other area is signed out at that moment, in every browser. The page then names the other areas that you look after and in which the person still has a role, with the way there. An area that you do not look after is not named: ask its administrator.

**Who has left** lists them on the same page, with who said it and when. When somebody was here again since then, it says so: their account at the sign-in service is still open. For somebody who comes back, or was named by mistake, an administrator presses **Is here again** there (`POST /api/v1/areas/<area>/people/<person>/back`). From the next sign-in on, their groups count as before. Roles that were given by hand are given anew. A role that an administrator gives by hand says the same. The record has `person.back`.

Somebody who only lost their roles can still read what is theirs, such as their [conversations](conversations.md), and take it along. Somebody of whom an administrator says that they have left cannot: for them the area is not there any more.

Whoever has no role any more, or a closed account:

- decides nothing and gets no email. When too few people are left for something that waits, the operators [hear it](approvals.md#time);
- answers for no agent any more. The operators are told, and the agent works on for [14 days](identities.md#when-somebody-leaves-and-when-the-time-is-over);
- has no [access of their own](person-access.md#when-it-ends) to business systems any more: a call for them is refused at once, and what was kept is deleted within an hour;
- gets no answer in a [chat program](channels.md#when-somebody-leaves) any more;
- looks after no [alert](alerts.md) any more: one that they took and that still lasts is told again at once, and the record says so (`alert.given_back` with `hasLeft`). An alert that goes to addresses leaves theirs out.

What was told to the owner of something, and still waits, is told once more to whoever follows them in this role: entries of the [business map](map-watch.md) and answers that were not right within a minute, [approved documents](knowledge.md) and [knowledge bases](knowledge-bases.md) within an hour, and a source of a knowledge base that cannot be read when it is tried the next time. While nobody has the role, the operators read it on the page [Problems](console.md#problems).

**When a new colleague gets the address of somebody who has left**, the Runtime tells the two apart by the number that the sign-in service gives each of them. So the new one has an account of their own, without the roles, the runs, the chats and the access of the one before. What goes by the address is the new one's from their first sign-in on:

- An email to the one before would reach the new one now, so none is sent to them any more. The page **People** says it beside them, because their roles may still be there.
- Somebody whom a package, an alert or a document names by this address is the new one.
- The settings give a role to an address too. When the one before has left (their account is closed, or an administrator has said it), the new one does not get that role, and the log says `address_of_who_left`. Take the address out of `roles`, or give the new one the role by hand if it is meant for them. While nobody has said that the one before has left, nobody can know it, and the new one gets the role: one more reason to say it.
- Where both have the same name, pages, emails and the record have the address behind it, and the day on which each of them was here first.

When both have been here since, they are two accounts with one mailbox, such as one for the work of an administrator. Then emails go to both as before.

What they have decided before counts, and the record names them. [Access keys](#access-keys) that they made go on, because programs use them: look at the list, and end those that only they used.

### Signing in

Register `<address>/sign-in/callback` at the sign-in service as the address to come back to, for a web application with the authorization code flow. The program uses PKCE as well, with a client secret or without one.

| Service | What to set there and here |
| --- | --- |
| Any | Give the client the groups as a claim of the ID token, and refresh tokens. `groupsClaim` can be a way into a claim, such as `company.teams` |
| Keycloak | Turn "Client authentication" on. In the client's own scope (`nexgile-agents-dedicated`), add the mapper "Group Membership" with the claim name `groups`, "Add to ID token" on and "Full group path" off. With the full path on, a group is called `/it-agents`, with the slash, and has to be written into `roles` like that. To give roles by the roles of the realm instead, turn "Add to ID token" on for the mapper "realm roles" of the client scope `roles`, and write `groupsClaim: realm_access.roles`: without that Keycloak does not tell this program about them |
| Microsoft Entra ID | Add the claim `groups` to the ID token, best with "groups assigned to the application" only: with more than 200 groups Entra ID leaves all of them out, and the log says `groups_left_out`. The groups are ids, so write the ids into `roles`. Entra ID does not say whether an address is verified, so give roles by group and not by address |
| Okta | Add a filter for the claim `groups` to the application, and `groups` to `scopes`. Turn the grant "Refresh Token" on |
| Google | `scopes: [openid, profile, email]` and `parameters: { access_type: offline, prompt: consent }`. Google's token has no groups, so give roles by address |

When people sign in and have no role, look at `groups` in the line `signed_in` of the log. It is the number of groups that the service has named for this person. `null` means that it named none at all: the claim is not in the ID token, or has another name than `groupsClaim`. A number means that the names are others than in `roles`.

A session is a random text in a cookie, which no script can read, which goes over https alone, only to the path of this Runtime, and not with a request that another site makes. The database keeps its hash. It ends after `sessionHours`, after `idleMinutes` without a press of a key or a button when the settings say so, when the person signs out (`POST /sign-out`), and when an administrator of the sign-in service ends the person's sign-in there. All windows of a browser have one session. When somebody else signs in in one of them, a page of the Console in another window is still that of the person before, so each of its requests names the person for whom it was drawn (`x-runtime-person`, the id written as in an address: `encodeURIComponent`). When that is not whose session it is, the Runtime answers 401 `not_signed_in` with the reason `other_person` and does nothing, and the page is loaded anew for the new person.

A person has 15 minutes for their sign-in at the service. The way there is remembered in an encrypted cookie of their browser, for each tab one, and what comes back counts once. The cookie stays for a day: whoever comes back too late, or was refused, reads why, and **Sign in again** leads to the page that they wanted. Of an address with more than 2,000 signs, such as a very long search, only the page is remembered. Such cookies have 3,500 signs together in a browser at most, about eight sign-ins, so that no proxy refuses its requests: the oldest go first.

While somebody is signed in, the program asks the sign-in service every ten minutes who they are, with the refresh token of their session. It keeps that token encrypted with the first of the `encryptionKeys`. So a group that somebody lost, or an account that was turned off, ends here within 15 minutes ([what stays](#when-somebody-leaves)). Without a refresh token nobody can be asked for again: a session then ends after 14 minutes, and the log says `"canBeAskedAgain": false` at each sign-in.

After a pause of the program, such as a machine that slept or a database that was away, nobody was asked for in the meantime. A request of a person then waits until the service has answered for them, and so does every other request that the person sends in that moment. A request waits five seconds at most. With several programs on one database there is one exception: while another program asks the service for a person, a request of that person to this program does not wait for the answer. That is the time of one answer of the service, once for each person after a pause of all programs.

When the sign-in service does not answer, whoever is signed in goes on with the roles of before, until their session ends. New people get a page that says so. Access keys do not need the service.

### Development

[`nexgile-agents dev`](dev.md) starts the Runtime on a laptop with `development` in its settings. It is the same program with the same checks. What is different:

```yaml
address: http://127.0.0.1:4170
listen: 127.0.0.1:4170
development:
  # 32 to 200 random letters, digits, "-" and "_"
  key: { env: DEVELOPMENT_KEY }
  # without it: developer@localhost, colleague@localhost and second-colleague@localhost
  people: { kim@localhost: Kim, lee@localhost: Lee }
  # true: it also stops when its standard input ends, so that it never outlives the program that started it
  endsWithInput: false
  # only for the tests of a package that uses functions of a worker: the key with which this worker comes, "nxr_" and 43 random letters, digits, "-" and "_"
  workerKey: { env: WORKER_KEY }
  # writes down what models and business systems answer, into tape.jsonl in this folder. With "play", a file of "dev --record" answers instead of them
  recording: { folder: ./recording, play: null }
```

- **It is reached from this machine alone.** With any other address in `listen` or `address` it does not start.
- **There is no sign-in service**, and `signIn` is refused. Who opens `<address>/sign-in/development?key=<key>` picks which of the `people` they are. The roles of an area name them by address, as everybody else. A program sends `person` and `key` as a form to the same address and gets the cookie of a session. Without the key, nobody is told who there is.
- **Everything is a test.** Every area takes a release without a test report, and lets an agent without an identity use its connections, as with `forTests`. Drafts reach every connection. Its pages and emails call an area a test only where its own settings have `forTests`. `GET /api/v1/me` says `"development": true`.
- **It stops within five seconds**, not 30. What is not done then goes on at the next start.
- **The rules for people hold.** Who starts a run may not approve what it does. That is why there are three people.
- **With `recording.play`, nothing outside is asked.** Every answer of a model, a business system or a function comes from the [recording](dev.md#show-a-colleague-what-you-saw). A question that is not in it fails its step. The clock begins one hour before the first recorded run.
- **It takes only a database of its own:** an empty one, or one that it made itself. The database of a Runtime in which people work, and one with the tables of another program, are refused before anything in them changes. `database.ownerUrl` is needed. A Runtime without `development` refuses the database of one with it.

In every other installation the address `/sign-in/development` does not exist.

### Behind a proxy

The program speaks http, so put a proxy with a certificate in front of it. `address` is what the browser shows, with the path if there is one. The proxy may cut that path off or leave it, and needs no special header: the program never believes a header about its own address. When `address` is not what the browser shows, a request that changes something is refused with "This request came from another site".

Many proxies have limits that are too low until somebody raises them:

| What the proxy has to let through | The most | With nginx |
| --- | --- | --- |
| A large request | 50 MB: a file in an answer to a question. A [release](releases.md) has 36 MB at most. Files for a start go in pieces of 1 MB. Only a program that sends a file or [a start with its files](files.md#a-start-with-its-files-in-one-request) in one request needs as much as [the area takes](files.md#how-large-files-can-be) | `client_max_body_size 50m;` Without it, nginx takes 1 MB |
| An answer that takes its time | 100 seconds: an undo asks the business system first, and then waits for it | `proxy_read_timeout 100s;` Without it, nginx waits 60 seconds |
| An answer that stays open and comes in pieces: a [conversation](conversations.md#the-stream-of-events) while the agent writes, or a program that [follows runs](programs.md) | 10 minutes, with something every 15 seconds | Nothing: the Runtime sends `X-Accel-Buffering: no`, and nginx then passes each piece on. A proxy of another kind may need a setting that turns buffering off for `text/event-stream`. One that counts the time of the whole answer, as Envoy and the load balancer of Google do, needs a longer time or none |

- **A proxy that does not let pieces through** still works: the Console notices, and asks once a second. Only the words then come in larger steps.
- **A connection that the proxy keeps for the next request** may stand still for 100 seconds at most. The Runtime closes it after 120. A proxy that keeps it for longer now and then sends a request into a connection that is just being closed, and answers 502. That fits nginx, Traefik and the load balancer of Amazon as they are.
- **In Kubernetes** each kind of gateway, ingress controller and load balancer has words of its own for them: [the table](install.md#the-way-into-your-cluster) has them.
- **A file is the whole body of its request**, and no part of a form. A firewall for web applications that has one limit for bodies and a higher one for files in forms counts it as a body.
- **What a proxy refuses never reaches the Runtime.** The Console and the [command line](command-line.md) then say that something in front of the Runtime takes no request as large as this (HTTP 413). The log of the Runtime has no line about it.
- **What a proxy answers by itself is no word of the Runtime.** While the Runtime is away, nginx answers 502 and HAProxy 503, and both answer 504 when they did not wait. The [command line](command-line.md#exit-codes) says which of these it met and what to do. An agent at the [open door](open-door.md#on-a-bad-day) sends the same call again.
- **A Runtime that is told to stop** (SIGTERM, as at an update) gives what runs 30 seconds. Within them a call that is out at a business system is brought to its end, and its answer is still sent, also to an agent at the open door. A request that comes after the program has ended gets the 502 or 503 of the proxy until the next Runtime answers.
- **An answer that the proxy did not wait for** changes nothing about what was done: the work goes on, and the page of the Console shows how it ended.
- **The [open door](open-door.md) answers a call of a tool within 25 seconds**, however long the work behind it takes: it [says that it is not known yet](open-door.md#a-call-is-answered-within-25-seconds), and the agent asks again. So it gets along with the 60 seconds of a proxy as it comes.

### Access keys

A program calls the API with `Authorization: Bearer nxr_…`. An administrator makes the key [in the Console](console.md#people-and-keys) or with `POST /api/v1/areas/<area>/access-keys`, and it is shown once: the database keeps its hash. A key has one role in one area and ends after a year at the latest. It cannot have the role `approver`, because a person decides, and it cannot make keys or give roles. Whoever made a key counts as the one who started what the key starts.

The key of an agent of another kit (`"role": "agent"`) names the agent with `"agent": { "package", "agent", "workflow" }` and begins with `nxd_`. It opens `POST /api/v1/door/mcp` and no other route, and no other key opens that route. The [open door](open-door.md) says what the agent gets there.

A key of the role `costs` begins with `nxc_`. It reads [what agents cost](usage.md#for-finance-programs), by person too, and nothing else.

A key of the role `memory` begins with `nxm_` and names about which kinds of owners its program writes and reads [what agents remember](memory.md#what-programs-know): `"memory": { "read": ["customer"], "write": ["customer"] }`. It does nothing else, and it can only be made in an area with the part `memory`.

A key of the role `guard` begins with `nxg_`. A program with a model of its own [has a text or a call of a tool looked at](checks-for-programs.md) with it, and does nothing else: `"guard": { "policies": ["shop"], "perMinute": 600 }`. `null` in the place of the list means every policy of the area, also later ones. It can only be made in an area with the part `organization_rules`.

A key of the role `program` begins with `nxp_`. It is made [for one example](ready-code.md#a-key-for-one-example): `"program": { "package", "kind", "name", "may" }` names one workflow or one agent and what a program does with it. It can only be made in an area with the part `programs`.

`GET /api/v1/areas/<area>/access-keys/choices` says what a new key can be for: the connections for action workers with the functions that the active packages call and the settings name, the agents of the active packages with their workflows, and the kinds of owners that the memory of the area knows. `DELETE …/access-keys/<key>` ends a key at once.

**A key that rested.** In an area with the part `changes_overview`, the use of a key that nobody has used for 60 days or more stands in the [record](record.md) of the area once (`key.used_again`, with the time of the use before), and under [Worth a look](audit-overview.md#in-the-runtime). It may be a key that people have forgotten.

**Before a key ends,** the operators read it on the page [Problems](console.md#problems) (`key.ends_soon`), because its program would stand still from one moment to the next. The entry comes 14 days before and says which key it is, what it is for, who made it, when it was in use, and how it is replaced. When something still came with the key in its last 7 days, they read once more that it is over, and that entry stays for 14 days. Each is said once, also when several programs run, and goes away when the key is taken back. These are no news: a key that nothing came with for 100 days, and the coming end of a key that was made for 14 days or less.

The routes are described in [runtime-openapi.json](runtime-openapi.json), which each Runtime also answers at `/api/v1/openapi.json`, there also in older versions of OpenAPI and with some groups of routes only ([a program made from it](programs-from-the-api.md)). An error is `{ "error": { "code", "message", "requestId" } }`, for some routes with a `reason` that says more than the code, and for a wrong request with `fields`, which names each field that is wrong. The one route that answers in another form is the open door, because its clients speak a protocol of their own: there the same words stand in [an error of that protocol](open-door.md#when-the-door-sends-a-request-back). No request can have a text with the sign 0 or with half of a character in it, because the database cannot hold one: that is a wrong field too. The input of a run, an event and the result of a worker can, and go into the run as they came.

Whoever opens an address below the Runtime in a browser and may not see what is there, such as a page to print after the session has ended, reads a page in English or German in place of the JSON: what is wrong, the way to the sign-in and back to this address, or to the first page. The status is the same. The Runtime knows a browser by `text/html` in the header `Accept`, so a program should not send that (`src/http/error-page.ts`).

## Reading runs

Everybody with a role of the Runtime in an area reads its runs. Whoever has only roles that packages name reads the ones in their own name, and every other one is not there for them. The routes below `/api/v1/areas/<area>/runs`:

| Route | Gives |
| --- | --- |
| `GET /runs` | The list, the newest first, with whom each run waits for. `search` finds the beginning of the key of a case or of [what a run is about](interpreter.md#a-run-for-each-of-many) (in any letters), [a number that another system shows](console.md#from-a-number-in-another-system), or the id of a run, an action or a stop: of a stop, the runs that it has ended or holds. `state`, `package` and `workflow` narrow it. `before` takes `next` of the page before. `workflowTitle` is the title of the workflow as the active release has it, or an older one with an open run. It is null when none of these has the workflow, and while the packages cannot be read |
| `GET /actions?number=<number>` | Beside `/runs`, not below it: the actions that have to do with this number of another system, the newest 20 first, and with `hasMore` whether there are others. Each has its name and title, its state and time, its run with who started it, the agent if one asked for it, for whom it was done, `approvedBy` with the people and times, and whether it was taken back. `number` has up to 200 signs. It gives no values of the case |
| `GET /runs/<run>` | One run with its release, its own runs, and the number of its events |
| `GET /runs/<run>/events` | What happened, in its order. To follow a run, ask with `Accept: text/event-stream` where the area has [`programs`](programs.md#follow-one-run), or ask again with the last number as `after`. When `state` is `done`, `failed` or `canceled` and no event comes, it is over. An event of the type `newer` is one that a newer version of the Runtime wrote, before somebody went back to this one: `wrote` says what it is called there |
| `GET /runs/<run>/came-again` | What [came for its case](came-again.md) after it had begun, the newest first, what each one says otherwise, and who has read them |
| `POST /runs/<run>/came-again/read` | An operator has read it: `{ "upTo": 2 }`. A run that waited for it goes on |
| `GET /runs/<run>/left` | What it has done in other systems and who has taken it back, and, of a run that ended in the middle, what it has not done any more ([stops.md](stops.md#a-run-that-ends-in-the-middle)) |
| `POST /runs/settled` | An operator says of up to 100 runs that ended in the middle that nothing is left to do there |
| `GET /runs/<run>/agents` | Who asked whom, also in the runs inside, with how often, how that ended, and what it cost ([teams](teams.md#who-asked-whom)). Each entry names in `askedBy` the one that asked it and stands behind it |
| `POST /runs/<run>/plan/words`, `POST /runs/<run>/plan/stop-worker` | Of a step that [plans its own work](plans.md#a-person-and-the-plan): a person says something to the planner, or stops one of its workers. For operators |
| `GET /runs/<run>/check` | Reads the whole record and says the first event that somebody changed, added or took away. It looks at the signed list with the run on it, and at the copy of that list when `record.copies` is set |
| `GET /runs/<run>/export` | The record as one JSON file with the result of the check and the digest of each event |
| `GET /runs/<run>/decision` and `…/decision/page` | For a workflow that decides about a person: the decision with its reasons, as data and as a page to print ([The decision record](telemetry.md#the-decision-record)) |

**Who sees the values of a case.** What came in, what went out, and what people wrote goes to `operator` and `auditor` only, and what was read with the own access of a person to this person and to auditors (`"values": "other_person"` for an operator; [the rule](database.md#who-reads-what-was-read)). For all others the server leaves these fields empty and says `"values": "hidden"`. They still see who did what, when, and by which rule. `"values": "deleted"` means that the personal data of the case was deleted: nobody can see it any more, and the check of the record still holds. `"values": "lost"` means that the [object store](#the-object-store) does not have them any more, or that somebody changed them there: [bring them back](restore.md#when-something-is-missing). An event of which nothing else is left has the type `newer` then, without fields.

**How much comes at once.** A page has up to 500 events, and ends earlier when their values are 5 MB together. `more` says whether there are others behind it, so never take a short page for the last one. An event with more than 250 KB of values comes without them, with `"values": "too_large"` and their size in `bytes`. To read it whole, ask for it alone: `?after=<its number - 1>&limit=1`. The export has everything.

## Starting runs

Who starts a run, what is checked before, and what happens above a limit is in [starts.md](starts.md). The part `starts` brings each run to the engine.

## What an operator has to repair

A run that hangs or failed is with the runs ([engine.md](engine.md)). What is wrong beside them, such as a model that its vendor has taken away or that has not answered for five minutes, a key that is refused, or a service for old Office files that is away, is an entry of its area:

| Route, below `/api/v1/areas/<area>` | What it does |
| --- | --- |
| `GET /troubles` | The entries that nobody has seen yet, the newest first, each with what it is about and how often it happened. `withNoted=true` shows the others too |
| `POST /troubles/<id>/note` | An operator has seen it. `times` is the number that the list showed: when it happened again meanwhile, the entry stays. When it happens later, it is new again |

## Is it working?

| Address | Answers |
| --- | --- |
| `/health/live` | 200 as long as the program lives. Start it anew when it does not answer |
| `/health/ready` | 200 when the database, the object store and the engine answer; else 503, with the name of the part that is `down`. 503 too while the program stops. An object store whose disk is `full` stays at 200: everything can be read |

Both can be asked without a sign-in, and name nothing but the parts. The parts are asked at most every two seconds. When Studio cannot be reached, the program is ready all the same: agents run without it.

### The log

The log is one JSON object a line on the standard output. It has ids, routes, times and codes, and never the text of a request, an answer or an error. An answer with an error has a `requestId`, which the log has too ([from a number to the line](log.md#from-a-number-to-the-line)). The Runtime also works when nobody can write its log, such as on a full disk ([what is missing then](log.md#when-the-log-itself-cannot-be-written)). **[What each warning and each error means, and what you do](log.md)** stands on a page of its own.

A download can also break in its middle, when the database or the object store goes away while it is on its way. The connection ends then, so that nobody takes half a file for the whole one. The browser says that the download failed, and the log says why with `answer_broke_off`, under the number of the request (`x-request-id` of the answer).

At the start the log says `mail_server_does_not_take_emails` when the mail server does not answer or refuses the login, with its [code](approvals.md#when-an-email-does-not-go-out). Emails that wait go out when it is there again. What the emails say is in [approvals.md](approvals.md#emails).

The part `watch` looks once an hour at the tools of the MCP servers ([mcp.md](mcp.md)) at who answers for each agent ([identities.md](identities.md)), at which [access keys](#access-keys) and [what else](change-secrets.md#what-ends-by-itself) ends soon, and at the last days of [approved documents](knowledge.md#who-approves-a-page). It also deletes the [access of people](person-access.md) who were turned off or have no role in the area any more. Once a day it looks at each database, service and document that entries of the business map rest on ([map-watch.md](map-watch.md)). In the log, `tools_changed` says how many entries of packages are not used any more, `entry_confirmed` who said that an entry is still right, and `identities_not_looked_at`, `access_keys_not_looked_at`, `pages_not_looked_at`, `tools_not_looked_at` and `sources_not_looked_at` that a look failed. The next one comes an hour later, for the sources a minute later.

The part `stops` carries out what an operator has stopped: [stops.md](stops.md). It begins and ends the [planned pauses](stops.md#a-pause-that-is-planned) too. In the log, `stops.run_not_ended` and `stops.run_not_told` name a run that could not be ended or told, and `stops.round_failed` says that the database was away. Each is tried again after two seconds. Nothing new begins in the meantime, because each step asks by itself.

The part `recovery` compares the database with the object store every ten seconds, and holds the actions of all areas when the database came back from a backup: [restore.md](restore.md). In the log, `database_came_back` says why and since when, `actions_wait_after_restore` at each start that an area still waits, `area_opened` who opened one, `installation_not_compared` that the database or the object store was away and `installation_compared_again` that it is back, `object_store_is_another` that the object store is not the one of this database any more, and `runtime_is_a_copy` that this Runtime was [set apart](copies.md) from another one.

## What it deletes by itself

Once a day: sessions 30 days after their end, the names that senders gave to their events and requests after 30 days, roles that the settings gave to people who were not here for 90 days (they come back with the next sign-in), problems 90 days after an operator took note of them, and [what agents have read](observations.md) after the `observationDays` of its area. The records of runs have rules of their own.

Once an hour: [conversations](conversations.md#how-long-it-is-kept) after the time that the file of their agent says (`conversations_deleted` in the log), and the messages of those that go on, with what their summaries say of them, after the `messageDays` and `summaryDays` of the area (`messages_deleted`). Also the [files of cases](files.md#how-long-files-stay) after the `fileDays` of the area or the `keep_files` of their package (`old_files_deleted`). What [has to stay for a legal case](files.md#hold-a-case-for-a-legal-case) stays.

## One time for all Runtimes

Deadlines, reminders, schedules, limits for a day and the times of the record follow one time, however many Runtimes work on the database and whatever their machines say. When one of them had a wrong clock of its own, it would end the open cases of all.

- **It is that of the database.** Each Runtime compares the clock of its machine with it at the start, every minute, and at once when the clock of its machine jumps. In between it counts by itself. After a machine slept, both clocks say how late it is, and what is due then goes on in the same second.
- **A difference of 2 seconds or more** is in the log as `clock_differs_from_database`, with the seconds that the machine is behind (or, below 0, ahead), and `clock_is_right_again` when it is over.
- **More than 15 minutes at the start:** the program does not start, says both times and changes nothing. It cannot know which clock is right.
- **More than 15 minutes while it works:** one of the two has jumped. The program goes on in the time that it had, and the log says `clock_is_wrong` every time that this begins, with the one that jumped (`of`: `machine` or `database`). Set it right before the next start.
- `clock_not_compared` says that the database did not answer. Nothing changes.

The clock of the machine still counts for what others check: certificates, the tokens of people who sign in, signatures for S3 and other services, and the time at each line of the log. So people cannot sign in on a machine whose clock is far off, and the cases go on.

**What this cannot see.** When the database is on the same machine, both have the same clock. A clock that is wrong at the start is believed then, and so is one that jumps, because both say so: after a night in standby this is how it has to be. Let a time service set the clock (`timedatectl` says whether one does), and look at it before you start a machine that was restored or moved.

In [development](#development) and with a recording the clock of the machine, or of the recording, counts alone.

## The stop

At SIGTERM the program takes no new work, says so at `/health/ready`, and gives running steps 30 seconds to come to their end. What is not done then goes on in another program on the same database, or at the next start. It answers for at least one more second, and each answer says `Connection: close`: so a proxy that keeps its connections sends the next request to a program that stays, and no request is lost when one program after the other is replaced. Give it 40 seconds before you kill it (`stop_grace_period: 40s` in Docker Compose, `terminationGracePeriodSeconds: 40` in Kubernetes). A second SIGTERM ends it at once.

It waits up to 60 seconds for a database that does not answer yet, so everything may start at the same time. The same holds when the database goes away in the middle of the start: after 60 seconds the program ends and says why.

## The image

[install.md](install.md) is the guide for administrators, with the Helm chart and a trial on one machine. `infra/Dockerfile.agent-runtime` makes one image with the program, the migrations and the Console, for `linux/amd64` and `linux/arm64`.

```sh
docker build -f infra/Dockerfile.agent-runtime -t nexgile/agent-runtime:dev .
```

- It runs as the user 10001, or as any other one that is no root, as [OpenShift](install.md#red-hat-openshift) gives it. It needs no right of the system, and writes nothing but the values in `objects.folder` and, in `/tmp`, what one piece of work needs for the moment: a document while it is read, a package while it is opened, the files of the [tests of a draft](connect-studio.md#the-tests-of-a-draft) while they run. A program that is killed takes nothing away. The next one deletes its folders in `/tmp` ten minutes after nobody works in them any more (those of the tests of a draft after a day), and a value that was half written after a day. Start it with `--read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges`. For a folder of its own it has `/var/lib/nexgile-agents`: a named volume there belongs to the right user.
- The settings lie at `/etc/nexgile-agents/runtime.yaml`. Its user has to be able to read them.
- It listens at port 4150, and `HEALTHCHECK` asks `/health/live` there. For another port of the machine, publish it (`-p 8080:4150`). When the program itself has to listen somewhere else, name it with `NEXGILE_AGENTS_LISTEN`, which the check reads, and not with `listen` in the settings, which it does not see.
- `docker run … migrate` brings the tables up to date, and the program does not start before that. Or give it `database.ownerUrl`, and it does so itself. With many documents to search, run `docker run … migrate --indexes` too: [an index over many parts](search.md#an-index-over-many-parts) takes minutes, and no program waits for it.
- The licences of everything in it are in `/usr/share/doc/nexgile`.

`infra/tests/agent-runtime-image.test.ts` starts it that way with a database that forces encryption:

```sh
NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=agent-runtime bun test ./infra/tests/
```

One of its tests turns every new part on in a network without a way out. The program has to become ready there, and a name service that writes down what it is asked for has to hear nothing for 75 seconds.

`docker build -f infra/Dockerfile.agent-runtime --build-arg OFFICE=libreoffice -t nexgile/agent-office:dev .` makes the image `agent-office`, the same with LibreOffice in it, and `infra/tests/agent-office-image.test.ts` gives it real files.

`infra/tests/agent-runtime-compose.test.ts` starts the trial of `infra/agent-runtime/compose.yaml` in the same way. `infra/tests/agent-runtime-chart.test.ts` checks what Helm makes of `infra/agent-runtime/chart`, and with a cluster of [kind](https://kind.sigs.k8s.io) installs it beside a made-up company, kills replicas under load, and takes it away again:

```sh
kind create cluster --name agents --config infra/agent-runtime/kind/cluster.yaml
NEXGILE_KIND_TESTS=agents bun test ./infra/tests/agent-runtime-chart.test.ts
```

On 29 December 2026 all 28 tests passed with Helm 3.22 on Kubernetes 1.34, with Helm 4.3 on Kubernetes 1.34, and with Helm 4.3 on Kubernetes 1.37, each time with sealed boxes in gVisor.

### A new version for customers

The workflow [`agents-release.yml`](../../.github/workflows/agents-release.yml) is started by hand on `main` with the number of the version. For each processor it builds the images on a machine of that kind, tests and scans them, and only then pushes them. Then it gives both of a kind one name, signs them, adds the lists of their parts (SBOM), and packs the chart, in which the images stand by their digests. A version that is published already is refused.

The [libraries and the kits](publish-libraries.md#make-a-release) go out with the same number, from the tag `agents-v<version>` on the same commit. The page **For programs** of the new Runtime names them, so do not leave it out.

After the release, add the version to [`upgrades.json`](../../packages/agent-runtime/upgrades.json), so that CI upgrades from it: its tag, the number of its newest migration, `"back": true`, `"everyKind": true`, `"readsNewer": true`, `"comparesTeams": true`, and as `image` the name with the digest that the workflow has written into its summary. [`upgrade.test.ts`](../../infra/agent-runtime/__tests__/upgrade.test.ts) runs both images side by side while 100 cases are open, steps back, does the same while a case stands at every place at which one can wait, and brings a database back from a copy. An entry goes away only when nobody may upgrade from that version in one step any more.

In GitHub, the packages `agent-runtime`, `agent-box`, `agent-office` and `charts/nexgile-agents` are private at first. An owner of the organisation makes them public once, in the settings of each package.
