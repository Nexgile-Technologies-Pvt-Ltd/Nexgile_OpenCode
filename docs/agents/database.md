# The Runtime's database

The Runtime runs agent packages in the customer's own cloud. It has a PostgreSQL database of its own (version 16 or later), apart from the database of Nexgile Cloud, and an object store for what is too big for a row. This page says what is in them, who writes it, how long it stays, and how to set it up.

The tables are made by `packages/agent-runtime/migrations`. Every query stands in `packages/agent-runtime/src/store`, one file for each group of tables.

## Two logins

| Login | May | Used by |
| --- | --- | --- |
| The owner of the database | Make and change tables | The migrations, once for each new version |
| The program's login, a member of the role `nexgile_agents` | Read and write rows, as the table below says. Not make, change or drop a table. Not change or delete a row of the record | The Runtime |

```sql
-- as an administrator of the server
create role nexgile_agents nologin;
create role agents_owner login password '…' ;
create role agents_program login password '…';
grant nexgile_agents to agents_program;
grant nexgile_agents to agents_owner with admin option;
-- only when you are no superuser, as in Amazon RDS and Azure
grant agents_owner to current_user;
create database nexgile_agents owner agents_owner;
```

- The program works in every transaction as `nexgile_agents`, whatever else its login may do. It refuses to start with a login that is a superuser or that owns the tables, because then nothing would protect the record.
- The first migration makes the role when it is missing. For that the owner needs `createrole`.
- Two programs may start at the same moment, also on an empty database: one migrates, the other waits.

## Versions

The table `schema_migrations` holds the migrations that ran, and `program_versions` the version of the Runtime that brought each. At the start, the program compares them with its own:

| The database | What happens |
| --- | --- |
| Lacks a migration | The program does not start, and names the file. Run the migrations with the owner's login |
| Has a migration that the program does not know (somebody went back to an older version) | The program works with it, and writes `database_is_newer` into its log |
| Has one that needs a newer program | The program does not start, and names the version it needs. Start that version, or go back to a copy of the database from before the update |
| Has another form of a migration | The program does not start |

**A migration only adds.** So programs of two versions can work side by side while a new one is put in place, and to step back is to start the older program: the tables stay. When a migration takes something away or gives it another meaning, it has the line `-- needs: 0030`: only a program that knows migration 0030 can work with the tables after it. Such a migration comes one version later than the program that needs the old form no more, and what changed says so.

An upgrade may skip versions: the migrations run in their order. Both are tested with the images of the versions in [`upgrades.json`](../../packages/agent-runtime/upgrades.json), while 100 cases are open and 30 of them wait for a person ([`upgrade.test.ts`](../../infra/agent-runtime/__tests__/upgrade.test.ts)). From the versions with `everyKind`, the same is done with [a package](../../infra/agent-runtime/every-kind/package.ts) whose cases stand at every place at which one can wait: a time, an event, a form, two people, another run, an item of a list, a worker, an agent of another kit, and so on. There, the disk of the database is also full in the middle of an upgrade: the new version says so and ends, the old one works on, and with room again the upgrade goes on.

## Areas

An area is a part of the company with its own agents, people, connections and limits, such as Finance. Every table except `people`, `sign_ins`, `person_tours`, `receivers`, `studio_link`, `organization_rules`, `installation`, `encryption_keys`, `program_versions` and `schema_migrations` has the area in each row, and two walls keep the areas apart:

1. Every function of the store works in a transaction of one area and names the area in its query. The functions over all areas are in one file, `admin.ts`.
2. PostgreSQL shows a transaction only the rows of its area (row-level security on the setting `agent_runtime.area_id`). A query that forgets the area finds nothing. A row cannot point to a row of another area, because each foreign key holds the area too.

## Tables

"Program" is the Runtime itself. "Only added" means that PostgreSQL refuses the program every change and every deletion.

| Table | Holds | Written by | How long rows stay |
| --- | --- | --- | --- |
| `areas` | Name, time zone, settings, and the end of the area's record | Program, from its settings file | Always. An area that left the settings is closed, not deleted |
| `people` | Who signed in: the id at the sign-in service, name, email address, and the number in the directory of the company, when the service is Microsoft Entra | Sign-in | Always, because the record names them. Whose account the sign-in service has closed is deactivated until their next sign-in (`closed_by_service`) |
| `sign_ins` | Sessions: the hash of the token, the groups | Sign-in | Until 30 days after their end |
| `person_tours` | Which [short tours](tours.md) of the Console a person was offered, the step at which they left one with the address of its page, and whether they want none to come by itself. For all areas | The person | Always, one row for each tour |
| `area_roles` | Who has which role in an area, through a group or by hand: since when, who gave it and why, or which group. Who had one before stands in `area_events` (`role.given`, `role.taken`) | Sign-in, administrators | Until the role ends |
| `access_keys` | Keys of programs: hash, role, end date (at most a year), for an [action worker](workers.md) which functions it may offer, and for an agent of another kit which agent of which package it is ([open door](open-door.md)). Never the key | Administrators | Always, to say later who a key belonged to |
| `area_settings` | Each [change of a setting](area-settings.md) in the Console: number, name, value, who agreed to it, when and why, and which change it replaces. No secret. Sealed with an `encryptionKeys` | Administrators, **only added** | Always |
| `model_states` | The [models that do not answer now](models.md#models-in-their-order): why, since when, how often in a row, and when somebody may ask again. No word of a case | Program | Until the model answers again |
| `model_tests` | The last [test of each model](models.md#the-test-of-a-model) that may step in, with its values: whether it was good, what each question brought, the time, the version, what it does not take, the cost | Program, administrators | 90 days after the last test |
| `area_setting_proposals` | Changes that wait for a second administrator, and what became of each | Administrators | Always |
| `releases` | Installed packages: version, digest, who signed it, state, and when it was active the last time | Operators, the watched folder | Until an operator deletes one that no run used |
| `package_uses` | Which release of another package each active release uses now, and what it asks for (`^3.2`). See [other packages](other-packages.md) | Program, in the transaction that changes a release | Until a release of the area is activated or retired: then it is written anew |
| `active_releases` | Which release new runs take | Operators | One row for each package |
| `connections` | The business systems of the area: what the settings say about them, for people to see and for other tables to name, and whether one is paused. A program works with its settings and not with these addresses ([secrets](secrets.md)) | The start of a program | Until the settings no longer name it |
| `secrets` | Encrypted access, also the keys of models that a page has taken (`model:<name>`) and the secrets of the events of ready connections (`events:<name>`) and the key of a memory service (`memory:<service>`), or where the settings say that it lies, and when it ends. The key to decrypt it is never in this database | The start of a program, administrators | Until deleted. A new version replaces the old one, or keeps it beside itself for as long as an administrator says, at most 90 days |
| `identities`, `identity_connections` | Who [acts in the area](identities.md), who answers for them and until when, and which connection of the area stands behind each one that their package names | Administrators, watch | Until an administrator deletes them. The record of the area keeps each change |
| `person_access` | The access of a person to a business system with [their own account](person-access.md): the tokens, encrypted, and whether they still hold | The person, the gateway | The tokens until the service ends the access or the person takes it back. The row until the person has no role in the area any more, or the connection is gone |
| `area_access` | The account of the area at a system of the catalogue, [to which an administrator agreed](ready-connections.md#one-account-for-the-area): the tokens, encrypted, who agreed, and whether they still hold | An administrator, the gateway | The tokens until the service ends the access or an administrator takes it back. The row until the connection is gone |
| `connection_looks` | What the last look at a [ready connection](ready-connections.md#what-is-missing-before-the-first-run) has found: whose account it is, what it may do, or why it could not be asked | The test of a connection, once a day the watch | Until the next look. It says nothing any more when the settings or the account are others |
| `connection_uses` | When an agent or a workflow worked with a connection the last time, for [its page](ready-connections.md#the-pages-in-the-console). It is not in the record | The gateway, at most once a minute for each program | With the connection |
| `connection_tests` | What the last [test of a connection](connections.md#the-test) said, who asked for it, when the last good one was, since when the system refuses it, and when the Runtime looks again by itself. It holds a digest of the settings and the secret, made with a key that is not in the database, to see that somebody has changed them | The test of a person, the Runtime when a call was refused | With the connection |
| `connection_waits` | Which runs [wait until a connection is repaired](connections.md#runs-wait-until-it-is-repaired), and since when | The gateway | Until the run was told, or has ended |
| `access_questions` | Which open questions wait until a person has connected an account | The gateway | With the question |
| `asked_back` | What a business system [asked before it did the work](mcp.md#a-server-that-asks-back): its questions, with signs in place of what the area hides, the text that goes back to it, and which read came of the answers. The answers of people are in `questions` | The gateway | With the values of the case |
| `triggers` | What [starts runs](starts.md): the starts of the active releases with their limits, and the next time of a schedule. Also what [the area says about a schedule](schedules.md) (`by_area`), the schedules that it has made, and who has paused one | Program, from the active release and the settings of the area | Always, because runs name them. One that the active release no longer has says since when |
| `schedule_starts` | What became of each time of [a schedule](schedules.md): the run, or why there is none, and who pressed **Start now**. No content | Program | 400 days |
| `event_secrets` | The secrets of [the addresses for events](event-addresses.md#the-secret), encrypted: who made or entered each, when it was used last, and until when it holds | Pages of the Console | Until it holds no longer: 24 hours after the next one, or when somebody ends it, and then up to an hour more |
| `event_messages` | The [messages of events](event-addresses.md#what-arrived), encrypted, without headers that hold a key | Program | 14 days, or fewer when the address says so. One that began a run goes with the personal data of its case |
| `event_arrivals` | What became of each event: its name and id, the answer, the reason, the run, and who took it again or sent it as an example. Of a name in which the area hides something, nothing | Program | 30 days |
| `app_starts` | How far the Runtime has asked a [ready connection](starts.md#something-that-happens-in-a-ready-connection) for what starts a workflow, when it asks again, and why it cannot | Program | As long as the active release has the start |
| `trigger_events` | The names that senders gave to their events and requests, with the run of each. Of a name in which the area hides something, a digest | Program | 30 days |
| `starts` | What a run needs to begin: which start (none for a message of a conversation), in whose name, with which access key, since when it waits in line, and whether the engine has it | Program | Always, with the row of the run |
| `cases` | One piece of business work: its key, its newest run, the key of its personal data, and for a try the case of the one that it went on from | Program | Always. The key of its personal data goes with the record of its last run, and its name in the business when it holds back no second start any more |
| `runs` | A run: release, start, state, input, output, cost of the models. For a run that an agent of another kit works on through the [open door](open-door.md): which agent, and whether it named its case. For one that another run has started: what it is about, such as the number of an invoice, the step that started it, and the agents of another package that asked it. For one that [repeats another one](repeat.md): which, from which step, and which run was the first | Program | Its values as long as the area says. When it was, on which release and how it ended stay |
| `run_releases` | Which releases of other packages a run has chosen when it began, for itself and everything below it. Or why there was none | Program, in the transaction that writes the run | With the row of the run |
| `run_facts` | One short row for each run, by which people [find runs](console.md): state, release, who or what started it, the code of its error, cost and [cost centre](usage.md#cost-centres), how long it has worked, and which tools, models and agents it used. Nothing of what the run was about | Triggers, in the transaction that changes the run | With their run |
| `run_uses` | How often a run used each tool and each model, how long, with how many errors and at what cost. The numbers by tool and by model are its sums | Triggers, in the transaction that adds the event | With their run |
| `run_facts_left` | Up to which run the ones from before migration 0071 are counted | Program, beside its work | Until all are |
| `run_tags` | The words that people put on a run to find it again, and who did. As they were written, without encryption | People with a role in the area | Until somebody takes it off, or until the personal data of the case is deleted |
| `run_views` | Filters that people keep: name, what is asked, and whether the area sees it | People | Until its owner or an administrator deletes it |
| `run_steps` | Each step of a run with its attempts, input, output, state and times, and of a step that waits, when it goes on at the latest. Of a step that a [repeat](repeat.md) has taken over: which run has done it | Program | With their run |
| `event_waits` | The steps that wait for an event from outside, with the key that it has to bring and the schema of what they take from it. Of a key that the area hides, or that is longer than 500 characters, it has the digest | Program | Until the step or its run is over |
| `write_rights` | Which agent may change an object in a case, since which step of the workflow, and the helper to which it is given for one call ([teams](teams.md#one-writer)) | The gateway, agents that ask helpers | With the records of the run. A row counts until its step is over |
| `budgets`, `budget_calls` | What the calls of models have taken from a budget that several agents share, and the calls at work, each with the most that it can cost ([teams](teams.md#one-budget)) | Agents of a case with such a budget | With the records of the run |
| `budget_areas` | Since when an area with [budgets](budgets.md) is counted, and the price of its dearest model | Program | Always |
| `budget_days` | What the runs of a day have used: money, tokens and runs, for the area, each package, each agent, each person and each access key, and what a package has used because others called it. No content | Program and a trigger, in the transaction that adds the call of a model | 62 days |
| `budget_runs` | For whom a run counts, which packages have called it, the most that it may use, whether it has begun, and for which budget it waits | Program, in the transaction that writes the run | With the row of the run |
| `budget_extras` | What administrators gave on top of a budget for a day, a week or a month: how much, who, why | Administrators | 62 days. The record of the area has it always |
| `budget_marks` | When a budget reached 50, 80 and 100 %, and when it held a run back first | Program | 62 days |
| `usage_areas` | Since when an area with [reports of what agents cost](usage.md) is counted, up to where the record of before is, and the rules for cost centres | Program | Always |
| `usage_lines`, `usage_days` | What was used on a day: runs, calls, tokens, tools and cost, for each person or access key, workflow, release, agent, model and cost centre, and which other packages have called this one. Of a person only the id, and of somebody who has left a number. No content | A trigger, in the transaction that adds the event to the record | 24 months, or as the area says |
| `usage_runs` | With which day, agent and model a run is counted already | The same trigger | Until the month is over |
| `usage_gone` | The number that stands for somebody who has left, for the runs that still work in their name | Program, when somebody has left | Until the month is over |
| `asked_tests` | The [tests that somebody wants again](models.md#whose-tests-have-to-run-again), because the models of the area are other ones now: the package and its release, who asked, where they run, how far they are, with which models they ran, and how each model and each agent did: right answers, cost and time. No content | Program | 90 days, and the last ones of each package always |
| `model_levels` | What the models for [easy and hard requests](models.md#easy-requests-go-to-a-cheaper-model) of a role did in each quarter of an hour: steps, calls, their cost, and what the same work costs with the model of the role. No content | A trigger, in the transaction that adds the event | 62 days |
| `quality_agents` | Up to which day the runs of an agent are chosen that [judges look at](quality.md) | Program | Always |
| `quality_runs`, `quality_scores` | The runs that judges look at after their end, and what each judge said. Why it said so is encrypted with the key of the case | Program | With the records of the run, or until the personal data of the case is deleted |
| `quality_days`, `quality_day_scores` | How many runs of a day were judged, their scores and the marks of people, for each agent, release and judge. No content | Program, in the transaction that ends a judgement | Always |
| `quality_costs` | What the judges of an agent cost on a day | Program | Always |
| `run_marks` | Whether a person found a run good, and one line why, encrypted with the key of the case | People who see the run | As `quality_runs`, or until the person takes it back |
| `case_tests` | Tests that people [make of real cases](case-tests.md): how far each one is, who made it and who agreed. What it says is encrypted with the key of the case | Operators | With the records of the run. When the personal data of the case is deleted, a draft goes, and of one that is in Studio stays who gave it out |
| `wrong_groups`, `wrong_cases` | [What went wrong in the real work](improve.md), in groups with a name: which run or which test of the package, why it counts, and the group. What people and judges wrote about it is not here, and the name of a group holds nothing of a case | Program, when somebody in Studio looks at what goes wrong | With the records of the run. A group in which nothing is left goes too |
| `run_events` | The [record](record.md) of a run: what happened, in order, each with the digest of the event before it | Program, **only added** | With their run |
| `area_events` | The record of the area: activations, roles, keys, stops | Program, **only added** | Always |
| `receivers`, `unsent_events` | The customer's systems that hear of events ([telemetry](telemetry.md)), and which event each of them has not had yet. Only numbers, never a content | Program, a trigger with each event | Until the receiver has the event |
| `studio_link` | The connection with Nexgile Studio ([connect-studio](connect-studio.md)): the name that the Runtime has there, its key (encrypted), when Studio answered last, the list of the organisation's releases, [the rules of its units](units.md#in-a-runtime) (`rules`, `rules_digest`), and the newest version of the [content rules](content-rules.md) of which it has told (`content_rules`), and which numbers its settings [keep back](connect-studio.md) (`keeps_back`) | `studio pair`, program | Until `studio leave` |
| `organization_rules` | The versions of the [rules of the whole organization](content-rules.md) as signed files, and who decided whether new ones come in from Studio. Sealed with an `encryptionKeys` | Program, `rules take`, **only added** | Always |
| `encryption_keys` | The names of the `encryptionKeys` that programs have had, each with its public mark, and since when it encrypts (`in_use_since`). No key. A program that starts without one of them, or with another one under its name, sees it here ([change a key](change-secrets.md#the-encryption-key)) | Program at its start | Until a program starts without the key and nothing needs it |
| `studio_days` | The numbers for Studio: how many runs each package had in an area on a day, how they ended, what the models cost, how many of them judges scored and the sum of what they said, and whether Studio has them. No content | Program | 400 days |
| `studio_agent_days` | The same for each agent: in how many runs it worked, how many of them failed, and what its calls of models cost. No content | Program | 400 days |
| `studio_agents` | For each agent when it worked last and, if its package has a [question that shows whether it answers](connect-studio.md#whether-an-agent-answers), what came of the last one, why it did not answer, and what the questions of the last 24 hours cost. The answer is not kept | Program | Always |
| `event_counts` | The numbers for the customer's collector ([telemetry](telemetry.md#numbers)): how many of what there were. Names of the package and codes, never a content | Program | Always |
| `record_lists`, `record_list_runs` | Once an hour a signed list of the last event of each run that changed, and of the area's record. The key that signs is never in this database | Program, **only added** | Always |
| `action_attempts` | The ledger: each action in a business system, its key, its state, its proof | Gateway | Its values with their run. The key stays, so that no action is ever done a second time |
| `limit_counters`, `limit_reservations` | What each limit has reserved and spent in each window | Gateway | With the attempts |
| `approvals`, `questions` | What waits for a person, and until when; how it ended; whether the run has heard it. An answer holds signs in place of what the area hides | Gateway, interpreter, inbox | With their run |
| `question_files` | Files in an answer: name, type, digest, who gave them, also somebody outside, whether it is only the text of a made-up one (`told`), and the kinds of personal data that were found in it (`personal`). The bytes lie in the object store | Inbox | With their run, or for the [`fileDays`](files.md#how-long-files-stay) of the area |
| `files` | [Files with which runs begin](files.md): name, kind, size, digest, who handed them in, how much is here, what a look into them found, whether it is only the text of a made-up one (`told`), and the key of the file, encrypted. Of one that [a step has written](written-files.md): the version of its name in the case, the template, the file from which a PDF was made, and how much is in it (`holds`), such as 1 sheet and 14 rows. The kinds of personal data that the content checks found in it when an agent read it (`personal`), and its name in small letters for the search (`search_name`). Those of a [knowledge base](knowledge-bases.md) too (`base_id`). The bytes lie in the object store, encrypted with that key | Whoever hands them in, the look into them | Until 24 hours after their last byte, when no run begins with them. Then with the records of the case, or for the shorter [`fileDays`](files.md#how-long-files-stay) of the area. One of a base with its document |
| `read_pages` | What was read from [scans and photos](files.md#scans-and-photos), one row for each page: how many words, how many of them are not sure, or why it was not read. The words with their places in the picture are encrypted with the key of the case | Whoever needs the page first | With their run |
| `notices` | Who still has to hear by email that something waits (`in_chat`: they have the card in their chat program instead), that a stop still holds, that a text [can hurt somebody](harmful-content.md), that entries of the business map need them, or that a new version of a knowledge base waits. No text and no amount | Inbox | 30 days after the email |
| `outside_people` | The [people outside the company](outside-answers.md) who are asked: for which question or approval, how far each of them is, until when their link is good, how many wrong codes were typed. The secret of the link is encrypted, of the code and of the open page there are digests. No name and no address: both stand in the request | Program, the person outside, operators | With the question or the approval |
| `outside_mails` | The emails to them that have to go out or went out: which kind, for which link, how many tries. No text | Program | With the person outside |
| `outside_domains`, `outside_rules` | At which domains people may be asked and by which packages, and which kinds of values an email may say; who allowed it, when and why | Administrators | Until somebody forbids it. What was before stands in the record of the area |
| `run_news_areas`, `run_news_unnumbered`, `run_news` | The events of all runs of an area in one order, for [programs that follow them](programs.md#follow-all-your-runs): run, number, type and time of each. No content: that is read from the record | Program | 30 days. How far the numbers are: always |
| `webhooks`, `run_webhooks` | Which [addresses are called](programs.md#a-call-when-something-happens) for what, who added them, and how they do; the address that the start of a run named | Administrators; whoever starts the run | Until the area is gone. One that was removed keeps its row without a secret. That of a run goes 30 days after the end of the run |
| `webhook_secrets` | The secret of an address, encrypted, or its place in a key service | Administrators | Until the address is removed, and one of before for a day |
| `webhook_calls` | What was sent and what waits: for which event of which run, how often it was tried, what came back. No content | Program | 30 days after its end |
| `alert_times` | When there was a cause for an [alert](alerts.md), what it was about with its numbers, who has taken it, and when it was over. No content | Program; whoever takes it | 90 days after its end |
| `alert_messages` | Whom each of them told, by which way, how often it was tried, and what came back | Program | With its alert |
| `alert_secrets` | What signs the calls of an alert, or the address that a chat has given, encrypted | Administrators | Until no way of an alert needs it, and one of before for a day |
| `alert_rounds`, `alert_looks` | When somebody looked at the alerts of an area for the last time, and when a connection is asked again. So several programs do not do the same | Program | Always |
| `run_questions` | What somebody has [asked about the runs](run-questions.md), what was looked up for it, and the answer: encrypted, beside when, whether it is over, how many calls of a model it took and what it cost | Whoever asks | Until midnight in the area, or until they delete it |
| `run_question_costs` | What the answers of a day have cost together, with what is set aside for calls that are on their way | Program | 400 days |
| `decisions` | What a person answered, in which role, in which chat program (none: in the Console), and the text that they saw | Inbox, **only added** | With their run |
| `observations` | [What an agent read](observations.md): the question, the digest of the answer, where the encrypted answer lies. Of a search for documents also the pages with their versions, and the step that [held them to approved sources](knowledge.md#before-something-is-done) | Gateway | The row with its run, the answer after the `observationDays` of the area |
| `case_signs` | The letters and the last numbers of the signs that stand in place of hidden values in a case ([content checks](content-checks.md)) | Content checks | Always, so that no value gets the sign of an older one |
| `hidden_values` | What these signs stand for, encrypted. The key is never in this database | Content checks | Until the personal data of the case is deleted. Rows are only added, deleted, and encrypted anew with another key (`keys renew`) |
| `entry_states` | The state of each entry of the business map: approved, outdated, and why | Watch, owners of entries | One row for each entry |
| `tool_versions` | What a server said about each of its tools that a package uses, once for each digest | Watch, gateway | Always, so that the old and the new text can be compared |
| `tool_changes` | The entries whose tool has changed, and who confirmed the new one | Watch, owners of entries | An open one until the tool is right again. A confirmed one stays |
| `tool_looks` | When the tools of a connection were looked at, and how often in a row that failed | Watch | One row for each connection |
| `source_looks` | When each database, service and document that entries rest on [was looked at](map-watch.md), and why a look failed | Watch | As long as an entry rests on it |
| `entry_facts` | What an entry needs of its source, as it was when the entry was right: columns, fields, sentences. No value of a row | Watch, owners of entries | One row for each entry and source |
| `entry_findings` | The entries whose source has changed or whose last day is over, and who uses them | Watch, owners of entries | Until the source is right again or the owner confirms |
| `approved_pages` | The [pages that may be used for decisions](knowledge.md): number, version, address, owner, first and last day, for which cases, whether somebody has seen another version since, and what its owner was told last. No text of the page | Owners of pages; the gateway notes other versions | Until somebody withdraws the page |
| `try_worlds` | Which [business systems for tests](try-a-draft.md#a-system-for-each-try) were made for a try, and where. Names and addresses, and nothing that somebody typed | Program | With the row of the case. The systems themselves are taken away a day after the last try in them |
| `source_answers` | What people said when two [approved sources](knowledge.md#two-that-disagree) disagreed: for which field of which agent, about which two versions, who, when and why, with both passages as they saw them. A passage of a document, and no value of a case | The step that asked | The newest one for each field and each two sources, always |
| `search_shelves`, `search_documents`, `search_parts` | The documents that agents [search](search.md): a shelf for each release and for each [knowledge base](knowledge-bases.md), its documents with title and address, and their parts with their text and words. Only what stands in a package that is installed or was brought into a base, and no value of a case. `readers` says who may read a document of a base today, and `fields` what is known about it beside its text, such as its country | Program, after a release was installed or somebody has brought documents | With their release or their base. A document of a base also when its last version is too old (`keep_days`), or when somebody erases it. Of a release that nobody uses any more and that is not one of the three newest of its package, until the program looks the next time |
| `search_models`, `search_vectors` | Which model has read a shelf and whether it is ready, and the vector of each part | Program, `search` | With their part, or until another model has taken the place |
| `search_work` | Which documents a model still has to read, and which program does it until when | Program, `search` | Until the document is read. One of which the model refuses parts stays, with a mark |
| `outside_indexes`, `outside_documents` | Which knowledge base keeps its vectors [in a store of the company](company-index.md#an-index-that-the-runtime-writes), too: the store and its address, the name that the Runtime gave the index there, how far it is and what did not work. And of each document in it the numbers of its parts, its versions, and a digest of who may read it. No text and no secret | Program, `knowledge` | Until the index over there is deleted. One that the Runtime cannot reach any more 30 days |
| `knowledge_bases` | The [knowledge bases](knowledge-bases.md) of an area: name, title, who owns it, the roles that change it and search in it, the packages that may, its rules, [how it is searched](knowledge-bases.md#how-it-is-searched) and which version answers | Administrators, builders, owners | Until somebody deletes the base |
| `knowledge_versions` | The versions of a base: what each changed, in numbers, who made it, and who approved it until when, or refused it and why. The titles of a few of its documents (`named`) | Program, its owner | With their base. Their documents go after `keep_days` |
| `knowledge_changes`, `knowledge_items` | What somebody has brought into a base and taken out, in numbers, and each document of it until it is read: its name, its title and the number of its file. Of one that nobody could read, why | Whoever changes documents, the reading of them | A change with its base. A document of it until the change has made its version, and an unreadable one until it comes again or is taken out |
| `knowledge_rebuilds`, `knowledge_rereads` | Settings of a base that need another index, who wanted them, and which documents are read once more for it by which program | Whoever changes the settings, the reading of the documents | Until the new index answers, or somebody gives it up |
| `knowledge_questions`, `knowledge_marks` | The [known questions](knowledge-bases.md#questions-whose-answer-is-known) of a base: what somebody asked, the parts of the documents that somebody has marked as right or wrong for it, with their text, and what a model has made up to search with. Drafts of a model until a person has said that they are good | Whoever changes documents, the drafting of questions | Until somebody deletes the question or the base. The marks of a document that is deleted for ever go with it |
| `knowledge_drafting` | How many questions somebody wants a model to draft, how many there are, and why it ended | Whoever changes documents, the drafting of questions | The last one of each base |
| `knowledge_measurements`, `knowledge_measured` | [How well a base finds them](knowledge-bases.md#measure-a-base): in which version and with which settings, how many got worse, and for each question the place of its right part, the time, and the numbers of the first five parts. No text and no name of a document | Whoever changes documents, the measuring | The last 30 of each base. The rows of a question with the question |
| `knowledge_sources` | The [websites](knowledge-bases.md#websites-as-a-source) that a base reads again by itself: the first pages, what is taken of them, how often, and whether somebody has paused it. The name of a connection and never its secret | Owners, administrators, the reading of the sites | Until somebody deletes the source or the base |
| `knowledge_readings` | Each time that a source was read: who asked for it, how it ended and why, how many pages came, changed and went, and the change of the base with them | The reading of the sites | The last 30 of each source |
| `knowledge_source_pages` | Each page that a source knows: its address, its title, what the site has answered, digests of its text, the anchors of its headings, the pages to which it leads, what became of it, and who has taken it out. The text stands in the documents of the base | The reading of the sites, whoever takes a document out | Until the site no longer has it and the base has no document of it, and with its source. Of a page that somebody has taken out, only its address and who did it |
| `knowledge_draft_costs` | What the drafted answers for the search cost, for each base and day: a sum and a number | The search | With their base |
| `agent_memories` | Whose [memory](memory.md) an agent has: the field of the input and its value, or a digest of a value that the area hides | Agent steps, operators | With its last entry |
| `agent_memory_entries` | What stands in it, each version by itself, with the run or the person who wrote it. As it was written, without encryption | Agent steps, operators, **only added** and deleted | For the time that the package says (`keep`), until an operator deletes it, or until the personal data of its case is deleted |
| `agent_memory_state` | Of each entry of a memory: its newest version, when it was written first and last, until when it is kept, on which day an agent has read it last, and whether it is being deleted. No text. Triggers of the two tables above keep it. The memory of a try has no row | Triggers, agent steps that read an entry | With its entry |
| `agent_memory_search` | By what an entry of a memory is [found](memory.md#found-by-its-meaning): the words of its newest version, and its vector by the model of the area | Agent steps, operators, the part that reads entries for the search | With its entry |
| `agent_memory_proposals` | What a model has [found worth keeping in a case](memory.md#what-is-worth-keeping-proposed-after-a-case): the fact, the sentence of the case that says it, whose memory it is for, until when it waits, and after the answer who said yes or no. Without encryption, as an entry | Agent steps, operators, whoever it is about | Without an answer 30 days. After the answer the words are gone, and the row stays for as long as the entry would have, so that the same sentence is not proposed again. With the personal data of its case |
| `agent_memory_deletions` | What people [delete together](memory.md#how-it-grows-and-what-nobody-uses): who, why, how many entries, and when the last row was gone | Operators, whoever the entries are about, the part that goes on with it | 90 days after the last row was gone |
| `memory_services` | The [memory service of another company](memory.md#a-memory-service-of-another-company) that the area uses, moves to or has left: which one, the name of the area there, since when, how many entries it has deleted, and since when it does not answer. No key | Administrators, the part that brings entries there and back | Always |
| `memory_outside` | Each entry that is in such a service, or on its way there or back: its id there, which version was seen there and when, and the subject. No text | Triggers of `agent_memory_state`, the part that brings entries there and back | Until the service has deleted the entry and does not show it any more |
| `legal_holds` | What [has to stay for a legal case](memory.md#what-has-to-stay-for-a-legal-case): a memory, or [a whole case with its files](files.md#hold-a-case-for-a-legal-case), with the person and the reason, and who ended it and why. Triggers keep the rows under it from every deletion | Operators | Stays |
| `kept_values` | What a workflow [keeps from one run for the next one](kept-values.md): its name, whose it is (or a digest of a key that the area hides), the value as it was written, without encryption, and until when it holds | Steps `remember`, operators | For the time that the package says (`keep`) after the last change, or until an operator deletes it. That of a [try](try-a-draft.md) goes with the try |
| `kept_entries` | The entries of the long lists, only as digests, with the step that put them in | Steps `remember`, operators | For the time that the package says after they came |
| `a2a_talks` | The tasks that [agents of other platforms](other-agents.md) have taken from runs: the run, the connection and the skill, the name of the agent, the numbers on both sides, where it is asked, how it stands and when to look next. Never what was said. Of the last question and of the word with which the other side may call, only a digest | The connector, the program that follows them, the address for calls | With its run |
| `a2a_waits` | Which run waits for which answer of such a task | Runs, the program that follows them | Until the run goes on, or with its run |
| `a2a_texts` | When a text left to such an agent, for the limit of a minute | The connector, **only added** and deleted | For a minute |
| `a2a_served`, `a2a_offers`, `a2a_offer_callers` | Which of our workflows and agents [others may ask](asked-by-others.md), whether the area lets them, which programs may, and who said so last. A row stays, because its address is a promise | Administrators | As long as the area |
| `a2a_tasks` | The runs that such a program sees as its tasks: which of our agents it asked, with which key, in whose name, the numbers that it gave its message and its context, and when the run was last in another state. Never what was said: that stands in the run | The address for others, a trigger on the events of a run | With the record of its run |
| `a2a_contexts` | Which conversation belongs to a context that such a program has named itself | The address for others | Until its conversation is deleted |
| `a2a_call_backs` | Where such a program wants to hear of a task: the address at a host that an administrator has allowed, and what it wants to see again in each call, encrypted | The address for others | With its task, or until the program takes it away |
| `a2a_refusals` | What was refused to such programs: which of our agents, the key, a word and a sentence of ours, how often. Never what came | The address for others | 30 days after the last time |
| `kept_changes` | The history of a value: what stood there before and after, by which run, or by which person and why | Steps `remember`, operators, **only added** and deleted | With the value, or with the record of its run |
| `code_switches` | Whether code may run in the [sealed boxes](sealed-box.md#allow-it-in-an-area) for an area, who allowed or forbade it last, when and why. Without a row it may not | Administrators | One row for each area, always. Who did it before stands in the record of the area |
| `workers` | The [action workers](workers.md) that ask for work: name, key, the names of the functions that they offer, and when they asked last. At most 200 for each key | Program | 7 days after they asked last, or when another one needs the place |
| `worker_offers` | What they offer, with the shapes: one row for each function, once for all workers of a key that offer the same | Program | With the last worker that offers it |
| `file_links` | The [links to a file](files.md#links-to-a-file) that a system got: the SHA-256 of each, never the link, with the file, the run, the connection, when it ends, and how often it was opened | Gateway, the route that opens them | A day after their end, or until the run goes |
| `worker_calls` | The calls of functions: who asked, which worker has it, since when, how many had it before, and how it ended. Input and result are encrypted, because they can hold what the record hides. So are the secrets that a function got: the Runtime takes them out of what comes back, also when somebody has changed them since. They go as soon as the worker has said how the call ended. `files` has the numbers of the files that the worker may open | Program | An hour after the end. One of an action until the ledger knows its end. One that waits goes with its run |
| `channels` | The chat programs in which people talk with the agents of an area: the name of the bot, whether its login holds, how many events came without a right proof, when somebody wrote last, whether people may answer approvals or questions there, and who agreed that texts go through a chat program of another company | Program, administrators | One row for each channel, always |
| `channel_people` | Who is who there: the number, the name and the language of a person in the chat program, and the person of the Runtime that they have shown to be | Program, the person, administrators | Always. The link ends when somebody undoes it, or when the person has no role in the area any more |
| `channel_offers` | The links with which somebody shows who they are. Only digests of the link and of the number that they write to the bot | Program | 30 days. A link works for ten minutes, and once |
| `channel_events` | What came in: the number of the event, so that the same one is not answered twice, and the text, encrypted | Program | The text until the question is answered, or ten minutes while it waits for a link; the number for 30 days |
| `channel_talks` | With which agent somebody talks in which place, and in which conversation | Program | Until the link of the person ends |
| `channel_messages` | What the bot says: for which event, where, and whether the chat program has it. The text is encrypted | Program | The text until it is sent or given up, the rest for 30 days |
| `channel_cards` | Who has a [card](channels.md#approvals-and-questions) for which approval or question, which message shows it, and when somebody has to look at it again. Of what stands on it only digests, made with a key of the Runtime | Program | 30 days after it is over |
| `channel_secrets` | What an administrator has given a bot to sign in with, encrypted, and who gave it when | Administrators | Until somebody gives another one or takes it away |
| `chat_agents` | The agents of the active releases with which people can [talk](conversations.md): name, sentence, and the roles that may | Program, from the active release | As long as the active release says so |
| `conversations` | Who talks with which agent since when, in which case, which version answers, and until when it is kept. The title is encrypted with the key of the case | Program, for the person | Until the person deletes it, or for the days that the package says (`chat.keep`) after its last message |
| `conversation_turns` | The messages of a conversation in their order: what the person said and what the agent answered, both encrypted with the key of the case, the run that answered, and the chat program over which a message came | Program, for the person | With the conversation: the text at once, the rows when none of its work is open. Before that, after the `messageDays` of the area |
| `conversation_events` | What happens in an answer [while it is written](conversations.md#the-stream-of-events): its words in pieces and what the agent has read, encrypted with the key of the case, and in the clear which tool it uses and what waits for an approval | Program | Until ten minutes after the answer is over, or with the conversation |
| `conversation_summaries` | What the agent hears of the older messages of a [long conversation](conversations.md#a-long-conversation), encrypted with the key of the case: one row for each summary, also for the ones before the newest. In the clear: up to which message it goes, whether a model or the person wrote it, and for which run | Program, for the person | With the conversation. What it says of a message goes after the `summaryDays` of the area |
| `stops` | [Stop switches](stops.md): what they cover, who set and who ended them. A stop of the whole Runtime has no area and is seen in all | Operators | Always |
| `stopped_runs` | The places at which runs wait while a stop holds, and whether they have heard that it is over | Program | Until the run goes on there, or is over |
| `installation` | Which life of the installation this database holds, and how far it has counted. The object store has the same count, and so a copy from a backup is [noticed](restore.md) | Program, every ten seconds | One row, always |
| `recoveries` | Each time that the database came back from a backup: why, of when it is, which signed lists only the other place has, and who opened the area again | Program, operators | Always |
| `recovery_questions` | Which open questions ask an operator whether an action was done before the restore | The gateway, **only added** | With the question |
| `troubles` | What an operator has to repair and no run says alone, such as a model that its vendor took away: one row for each, with how often it happened | Model client | Until 90 days after an operator took note |
| `schema_migrations`, `program_versions` | What ran, and which version brought it | Migrations | Always |

"As long as the area says" and "30 days": the program that deletes comes with the parts that own these tables. Until then rows stay.

"With their run" means: until the record of the run is deleted. An area says for how many days that is; without it, records stay for ever. The program has no right to delete an event. Two functions of the database do it, and check by themselves what may go: `delete_run_records` takes whole runs after the time that the record of the area says, by the clock of the database (`stored_at` of the events), and only when a signed list names their last event. It never looks at a column that the program may change. `forget_case` empties every value of a case and destroys the key of its personal data, and leaves the events.

The schemas `agent_engine` and `agent_engine_dbos` belong to the [durable engine](engine.md). They hold where each run is, and the results of its steps. They have no area, and only `packages/agent-runtime/src/engine` reads them.

## Large values and the object store

A value is an input, an output or an answer. Up to 64 KB it is `jsonb` in its row. A larger one lies in the object store, and the row keeps its SHA-256 and its size. So does a small one that `jsonb` cannot hold: a text with a null byte or with half a character, and lists that are nested more than 500 deep. When it is read, its digest is checked, and bytes that are gone or were changed are an error (`value_lost`), never a wrong value.

There are three forms of object store:

| Form | For |
| --- | --- |
| A folder | One machine, or several with a shared disk |
| A bucket of a service that speaks S3 | Several machines |
| A container of Azure Blob Storage | Several machines |

The names of the objects say with what they are deleted:

| Name | Holds | Goes |
| --- | --- | --- |
| `<area>/runs/<run>/…` | The values of a run, files in answers, and large personal data of its events | When the personal data of the case is deleted, or with the record |
| `<area>/runs/<run>/observations/…` | What was read, encrypted | As above, and at the latest after the `observationDays` of the area |
| `<area>/records/<run>/…` | Large details of events that are not personal | With the record |
| `installation/mark.json` | How far the database has counted ([restore.md](restore.md#what-the-runtime-does)) | Never. When it is gone, the actions of all areas wait |
| `installation/waiting/<life>.json` | The same for a database that came back from a backup, until its first area is opened ([restore.md](restore.md#what-the-runtime-does)) | Never. They are small, one for each restore |

Bytes are written before the row that names them. When the row then fails, they stay until their run is deleted. Copy the object store after the database, so that no row of the copy names bytes that the copy lacks.

## Who reads what was read

An [observation](observations.md) is an answer of a business system. It stands encrypted in the object store, and a copy of it in the record of the run. No route gives out the encrypted one. For the copy and for what rests on it, one rule holds everywhere: on the page and in the file of a run, in an approval, and in the decision record.

| Read with | Who sees it |
| --- | --- |
| The account of the application (`access: itself`) | Operators and auditors of the area, and whoever decides about an approval that rests on it |
| The [own access of a person](person-access.md) (`access: person`) | **This person, and auditors.** Nobody else, also no operator, because the business system may not show it to them. They read whose access it was |

- What rests on it follows it: the output of a step that names it, the values of a rule, what another read or a helper of an agent was asked with after it, and the output of the run. When a workflow starts another one, the values of all these runs follow it, because no step says which of them came from the other run.
- **Why something did not work** is said in the words of the system that refused, so the same rule holds for it. When a system refuses a read with the own access of a person, only this person and auditors read its words, and everybody else reads the code and who said it. A step that has failed repeats such words and names no reads. So after the first read of this kind, an operator reads only the code of a failed step. An agent has heard the words and can repeat them, so everything that comes after them follows the rule too. A system that refuses a read of the application can repeat what it was asked with. So its words follow the rule as well when what it was asked with does. When data has changed before an action, nobody else reads which record of this person it was, also not who had approved the action.
- **When nobody knows what became of an action**, the Runtime asks the system with the read that the package names as `check`. When this read uses the own access of a person, its words are for this person and for auditors, on the page of the action, in the record and in the file. An operator reads the code and whose access it was, and looks in the business system. After a restore, operators are asked with the code alone. When the read shows that the action happened, the fields that the action promises as its `output` are taken from there, because its own answer was lost. An operator reads these, as they would have read the answer. What else the read brought is not kept.
- **When two approved documents say different things**, the Runtime itself writes a question with a passage of both ([knowledge.md](knowledge.md#two-that-disagree)). It is for whoever is asked, for the person with whose access the documents were read, and for auditors. An operator reads what it is about, who is asked and until when, and none of the titles or words. The answer of the owner is kept, with why, and with the titles of both documents. The passages, and the draft of a rule that quotes one of them, are for the owners of one of the two and for auditors.
- A program that [an agent wrote](calculate.md) rests on everything that the agent has read before it. So the program, what it printed and the files that it made follow the same rule, and whoever may open a file may see the program that made it. A file that a step or an agent wrote follows it too. Whoever decides about an action of the run opens such a file only when the action is given this file: otherwise its page would show in a file what it hides beside it.
- What an action was called with stays to be seen by whoever approves it, and by operators, who have to find out what became of it. The text of a question stays to be seen by whoever is asked, and by operators. So the package decides, with `with` and with `question`, what of such an answer leaves this circle.
- **Who starts a run in their own name** needs no role for the values to read what is theirs. In this run they read what they gave it and answered in it, what was read with their own access, whatever rests on nothing else, and the sentence at its end (`message` of the step of the kind `end`), when it holds no value or only values of the input. What rests on the account of the application, on the answer of an action, on an event, or on what another person said, is not there for them, and nor is what came after the first of the last three, because no step names those. In a run that this run has started, they read what was read with their own access, and a sentence at its end without a value. That a step or the run has failed, they read with its code and without its words, because these can be the words of a system that did not answer to them.
- **The name of a run is for everybody with a role in the area.** Lists call a run by the key of its case, or by what `case.key` of its workflow gives when another run has started it. So write a number there, and no value that only some may read.
- Whoever has the role for the review of a decision about a person sees the values on which it rests. Without them nobody can look at it again.
- When the package of the run cannot be opened any more, all that was read in the name of a person counts as read with their own access.

The rule is in `apps/agent-runtime/src/runs/others-data.ts`. The test `whose-values.integration.ts` runs made-up workflows, with agents, documents, an action worker and actions whose answer is lost, asks for everything about them as each kind of person and access key, and says for each place who may read what. Whoever has the keys of the installation can read everything with the command `record export --with-personal-data`.

## When something is wrong

Errors of the store have a code. Their text holds no address, no password and no value of a row.

| Code | Means | What to do |
| --- | --- | --- |
| `busy` | No connection was free for 5 seconds, or the server has not enough memory, locks or connections. Nothing was written, and the program tries again by itself | Raise the number of connections, or look for work that holds one too long. The message says which one it is |
| `unreachable` | The database or the object store does not answer, or the disk under it gives errors | The program goes on by itself when it is back |
| `login_refused`, `certificate_refused` | The server does not take the password or the certificate of the program any more | Runs wait, and requests get 503. [Give every program the new one](change-secrets.md#the-passwords-of-the-database) and start it |
| `too_slow` | A statement ran longer than 15 seconds and was canceled | |
| `full` | A disk is full. The transaction left nothing behind | Make room. The step that could not end is still open, and ends then |
| `newer_database`, `older_database` | The database and the program do not fit | See "Versions" |
| `wrong_login` | The program's login may do too much or too little | See "Two logins" |
| `shared_connections` | The address leads to a pooler that gives each transaction another connection | Take the address of the server itself. See below |
| `refused` | A rule of a table refused a row | A fault of the program. The code names the rule |
| `value_lost` | Bytes of the object store are gone or were changed | Take them from a copy |

Work that holds a connection never asks for a second one: enough of it at the same moment would take all connections, and each would wait for the others until the 5 seconds are over. What it needs from elsewhere, such as a secret, it reads before. In tests the store refuses the second one with the names of both. The program does it, and writes `store_call_inside_another` with the names into its log: that is a fault of the program, so please report it.

The settings of your server, of the database and of the login may be your own. The program sets for its own connections what it depends on: the form of texts, bytes, dates and times, the time zone, that no statement is compiled first (`jit`), and that a transaction sees what others have finished (`read committed`). It also waits until what it writes is on the server's disk, where you have set `synchronous_commit = off`: otherwise a crash of the server in the wrong moment takes away the note that a payment has left, and the payment is made again. A stricter setting, such as `remote_apply`, stays. Your limits, such as the number of connections of a login, hold for it too.

**A connection that dies without a word.** A firewall or a load balancer forgets a connection, a machine loses its power, or the server has moved to its other machine: nobody closes the connection, and by itself Linux notices after about 15 minutes, PostgreSQL after two hours. You have nothing to set for it. The program does this for each of its connections, and `migrate` the first:

| What died | What happens by itself |
| --- | --- |
| A program, in the middle of a transaction | The server hears nothing from it for 20 seconds and ends its sessions, so its rows are free after 20 to 40 seconds. Where a pooler stands between them, after 30. The other programs take over its cases after 10 seconds. The settings are `tcp_keepalives_idle`, `tcp_keepalives_interval`, `tcp_keepalives_count`, `tcp_user_timeout`, `client_connection_check_interval` and `idle_in_transaction_session_timeout` |
| A connection on which the durable engine waits for an answer | After 10 seconds the engine asks the server, on a new connection, whether it still works on the question. If not, it ends the old connection on both sides and asks again. Where the server cannot be asked either, after 30 seconds. A question that is only slow is waited for |
| A connection on which other work waits for an answer | The work gives up 5 seconds after the time that a question may take, which is 15 seconds, and is done again |
| A connection that only listens | It gives a sign of life every 30 seconds, and is made again when 10 seconds bring no answer. What was said meanwhile is found by looking, every one to two seconds |

Where your server is stricter, for example with an `idle_in_transaction_session_timeout` of 10 seconds, your setting stays. Do not set it below 5 seconds, because then a program that is short of breath for a moment loses its transaction. While the program waits, `/health/ready` answers 503, and a start of a case is answered with 503 and can be sent again with the same key.

Tried on 26 December 2026 with the real program and 6 new cases a second, by letting the kernel throw the packets away. In each of the four, 540 of 540 cases had the right end, and each payment was made once:

| What happened | How it went on |
| --- | --- |
| One of two machines lost its power | The other one went on without a pause. No case was open for longer than 20 seconds |
| All 21 connections of a program were forgotten | The first cases ended after 25 seconds, and as many as before after 40 |
| The same behind PgBouncer in session mode | The same |
| The line was dead for a minute | The first cases ended 5 seconds after it was back, and all that had come meanwhile after half a minute |

**A pooler in front of the database**, such as PgBouncer, has to give the program connections of its own: that is its session mode. In transaction mode each transaction gets any connection that is free. The lock that keeps two programs from changing the tables at once, and the settings of the paragraph above, belong to a connection: there they would be lost without a word. So the program looks at the start, for each of its two logins, and ends with `shared_connections` before it changes anything. On Azure take port 5432: the pooler at port 6432 [works in transaction mode](https://learn.microsoft.com/azure/postgresql/connectivity/concepts-pgbouncer) until somebody sets it otherwise. The program has a pool of its own and needs no other one.

One setting no program can make good: with `fsync = off` the server promises nothing after a loss of power. Keep it `on`, as it is by default.

## Measured

On 25 December 2026, on a virtual machine with 4 processors, PostgreSQL 16.16 on the same machine with `fsync` off, by `src/store/__tests__/speed.integration.ts`:

- 1,000 runs with 20 steps each, written by ten at once with two transactions for each step: 6 to 7 seconds.
- The last 50 runs of an area with about 33,800 runs, 100,000 in the table: 2 to 5 milliseconds, from the index `runs_list_idx`.
- A search in an area with 100,000 runs, by `run-search.integration.ts`: 1 to 3 milliseconds for the key of a case, what a run is about, or a receipt, and as fast for a beginning that every key has. The indexes `cases_search_idx` and `runs_subject_idx` work only with `^@` on the columns `search_key` and `search_subject`: under row-level security PostgreSQL does not use an index for `like` or for `lower(key)`.
- Runs by everything, with the numbers above the list, over a million runs of 90 days, by `run-facts-speed.integration.ts` with `FIND_RUNS=1000000` on 28 December 2026: 0.4 seconds without a filter, by tool, model or error, 0.65 seconds by time or by the case, and 0.55 seconds when nothing fits. What all tools and models did in them: 0.9 seconds. To count costs a run 0.1 to 0.2 milliseconds at its end. PostgreSQL reads with two helpers there. Without a free one it takes about twice as long.
- An area after five years, with 400,000 runs that are over, 3,000 that wait, 4 million events, 1,000 releases and 5,000 people (7 GB, about 18 KB for each run): each page of the Console and each round of the clockwork takes as long as on the first day. A page of the list of runs or of a search, with any filter: 2 to 15 milliseconds. Costs of 30 days: 70 milliseconds. The check of one run: 80 milliseconds, because it counts the runs on all signed lists.

## The order of the rows

Two transactions that hold a row each, and then want the row of the other one, wait for each other. PostgreSQL ends one of them after a second. Nothing is written twice or lost: a step of a run is done again, and a person hears "Try again in a moment". So that it does not come to this, every transaction takes its rows in this order:

1. The action (`action_attempts`), the approval or the question. Several of them by their ids.
2. The run (`runs`), and then what belongs to it: its steps, its waits, its events.
3. The case (`cases`). A start is the exception: it takes the case first, and its run is new, so nobody else has it.
4. The counters of limits (`limit_counters`), by their ids. Everybody who uses the limit waits for this row, so nothing comes after it but the end of the transaction.
5. The area (`areas`), because each event of its record changes this row. Who has to decide alone about the people or the releases of an area takes it first instead, before every other row. So does who changes what [starts runs](starts.md) (`triggers`): a release that becomes active, a setting of a schedule or of an address for events, a pause, a new secret.

Who puts what went wrong into groups holds the groups first, by their names in small letters, and then the cases by their ids (`putInGroups`). Such a transaction takes none of the rows above either.

Who changes more than one approved page holds all pages of the area first, by their titles (`listApprovedPages` with `holds`). Such a transaction takes none of the rows above.

Who changes a knowledge base holds the base first, then the website that it reads (`getSource` with `holds`), then the open reading of it, and then the pages and their files. Whoever saves a page has only the reading, so the website is held with `for no key update`: PostgreSQL asks for its key with each new page.

On 25 December 2026 we compared this with what the program does: PostgreSQL wrote down all statements of the integration tests, and a script took from them which rows each kind of transaction holds, one after the other.

## For developers

- A new table or column is a new file in `packages/agent-runtime/migrations`. An applied file never changes. It only adds: no column goes away, gets another type or has to be filled by a program that does not know it, and an index on a table that is there is made `concurrently` ([migration-rules.ts](../../packages/db/src/migration-rules.ts)). A new table has `area_id` first in its key, row-level security with the policy `one_area`, and grants for `nexgile_agents` in the same file. `schema.integration.ts` says what is missing.
- A column with a value of a case is emptied by `forget_case`, and with the record of its run. `deletion.integration.ts` writes into every column that it does not know as harmless, and says which one was forgotten.
- A new function of the store gets a line in `areas.integration.ts`, where it is called with the ids of another area. The last test of that file calls it again in an area with 20,000 runs, and fails when it reads a whole table. What helps: a list in `= any(array(…))` in place of a query in an `in`, two queries with `union all` in place of an `or`, and an index. A function that has to read many rows, because it counts them or an operator asks once, is named in `READS_MANY` with the reason.
- What looks for a few rows among all of an area, such as the runs that failed or the notices of the last minutes, gets a line in `years.integration.ts`: there, 40,000 runs are over and a few are not. PostgreSQL does not know how few rows an index with a condition has. It takes a third of the table for a condition such as `ended_at > created_at`, and goes through all of it. What helps: ask for the ids alone first, and write a condition into the statement only when it is asked, in the words of the index.
- What one step of a run asks for gets a line in `long-run.integration.ts`: there, one run has 20,000 steps beside many short ones, and nothing may read more than 100 rows. PostgreSQL expects a short run, and then goes through all rows of the run to look for a few names among them. What helps: look up each name by itself, with `cross join lateral (… limit 1)` or `offset 0`.
- No index of `runs` names a column that each event changes, such as `event_count`, neither as a column nor in its condition. PostgreSQL writes no index anew as long as no column of any index changes, and each event writes its run. One index with such a condition made each event write all fourteen. `to_list` says the same and changes seldom, and `runs-to-list.integration.ts` counts it.
- A transaction takes the rows that others need too in the order of the next section. `createTestStore` counts how often PostgreSQL ended a transaction because two waited for each other, and its `drop` fails when that happened.
- Each time a transaction waits for an answer, the distance to the database is added: nothing on your machine, and 1 to 2 ms between two zones of a cloud. So statements that do not need each other's answer go together, with `Promise.all`: they travel as one, and the server does them in their order, each after the one before it has ended. A lock first and a read behind it is right that way. Nobody waits for the beginning of a transaction, nor for the end of one that only read; the store sees by the words of a statement whether it writes, and a new function in a migration that writes gets its name into `WRITES` in `store/open.ts` (`transactions.integration.ts` finds it when you forget). Three tests called `trips.integration.ts`, for the gateway, the runs and the engine, fail when a read, an action or a step waits more often than today.
- `createTestStore` of `@nexgile/agent-runtime/store/testing` makes a database for one test file with the areas `finance` and `sales`.

```sh
TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5433/postgres bun run test:platform agent-runtime
```
