# Backup, and what happens after a restore

A backup brings the database back to an older moment. The business systems do not go back with it: a refund that was booked after the backup is still booked, and the Runtime no longer knows. This page says what to keep a copy of, how to bring it back, and why no action leaves the Runtime until an operator has compared the two.

It is about a Runtime of your own. Of [one that Nexgile hosts](hosted-runtime.md#backups-and-restore), Nexgile keeps the copies and brings one back when you ask for it. What an operator does afterwards is the same.

- [What to keep](#what-to-keep)
  - [A copy with pg_dump](#a-copy-with-pg_dump)
- [Bring it back](#bring-it-back)
  - [The list of what was done since](#the-list-of-what-was-done-since)
  - [When something is missing](#when-something-is-missing)
  - [The object store is another one](#the-object-store-is-another-one)
- [What the Runtime does](#what-the-runtime-does)
- [What an operator does](#what-an-operator-does)
- [What else is older now](#what-else-is-older-now)
- [What it does not notice](#what-it-does-not-notice)
- [Try it before you need it](#try-it-before-you-need-it)

## What to keep

These belong together. One without the others is not enough:

| What | How | Without it |
| --- | --- | --- |
| The database | The copies of your database service, best with a way back to any moment (point in time). With `pg_dump`, [as below](#a-copy-with-pg_dump) | Nothing comes back |
| The object store (`objects`) | Keep every version of an object, for as long as you keep copies of the database. Do not take the bucket back when you bring the database back | Large values, files and what agents read are gone (`value_lost`) |
| `encryptionKeys`, all of them | In the place where your company keeps its keys, **apart from the copies of the database** | Nobody can read secrets, hidden values and personal data, and the Runtime does not start when it knows actions of [forgotten cases](record.md#delete-the-personal-data-of-one-case) with one of them. Whoever has both can read everything |
| The settings file and the Secrets of the cluster | With your other configuration | The Runtime does not start |
| The place of `record.copies` | It is a copy already. Never take it back | The lists signed after the backup are lost, and with them the proof of what happened since |

Make the copy of the object store after that of the database, so that no row names bytes which the copy lacks. With versions of objects this is always so.

Keep an old key of `encryptionKeys` as long as there is a copy of the database from its time, also when [nothing in the database needs it any more](change-secrets.md#the-encryption-key).

### A copy with pg_dump

Take the login of the owner, and the whole database: the schemas `agent_engine` and `agent_engine_dbos` hold where each run is.

```sh
PGOPTIONS='-c agent_runtime.area_id=*' pg_dump --enable-row-security --format custom --file agents.dump "$OWNER_URL"
```

PostgreSQL shows a login only the rows of the area that it names ([Areas](database.md#areas)), and `*` names all. Without `--enable-row-security`, `pg_dump` stops with an error. **Without `PGOPTIONS`, it ends well, and the copy lacks every case.** Only a superuser, or a login that may `bypassrls`, needs neither of the two. The administrator of Amazon RDS is no such login, and cannot make one.

Take both programs in the version of the **new** server, which may be newer than the old one, and never older. `pg_dump --version` and `pg_restore --version` say which you have. An older `pg_dump` refuses a newer server. The other way round, `pg_restore` of PostgreSQL 17 or later stops at a server with 16: `unrecognized configuration parameter "transaction_timeout"`.

It is brought back into a new, empty database that belongs to the same login:

```sh
pg_restore --no-owner --no-comments --exit-on-error --dbname "$NEW_OWNER_URL" agents.dump
```

The roles `nexgile_agents` and that of the owner are there already, with the names of before: [step 2 of the installation](install.md#2-make-two-logins-for-the-database) makes them on another server. Has the old database the extension [`vector`](search.md), an administrator makes it in the new one first: `create extension vector`.

Does the new database belong to a login of another name? Then leave out the few rules that name the one of before. The next `migrate`, which step 4 below does too, makes them again with the new name:

```sh
pg_restore --list agents.dump | grep -v ' POLICY .* found_by_words ' > agents.list
pg_restore --use-list agents.list --no-owner --no-comments --exit-on-error --dbname "$NEW_OWNER_URL" agents.dump
```

The file holds everything that is in the database. Delete it when nobody needs it any more.

## Bring it back

The commands are those of [the guide for a cluster](install.md), with the installation `agents` and its files `my-values.yaml` and `runtime.yaml`.

1. **Stop the Runtime.** Two of them on two copies would do the same work twice.

   ```sh
   kubectl scale deployment/agents --replicas 0
   ```

2. **Bring back the database**, under a new name beside the old one when your service can do that. Leave the object store and `record.copies` as they are.
3. **Name the new database** in the two Secrets with its address, `agents-env` and `agents-owner`. Everything else stays.
4. **Look at it before anything works on it.** With `maintenance`, the tables are brought up to date, PostgreSQL looks at those of which it knows nothing after `pg_restore`, and one pod waits for commands:

   ```sh
   helm upgrade agents ./nexgile-agents --values my-values.yaml --set-file settings=runtime.yaml --set maintenance=true --wait
   kubectl exec deployment/agents -- nexgile-agent-runtime recovery check
   ```

   Take the version of the Runtime that worked at the time of the copy, or a newer one. The command reads the whole record and every object that the database names, so it can take some minutes. It says for each area what is open, and names [what is missing](#when-something-is-missing).
5. When **the database of before is still there**: let it say [what was done outside since the copy](#the-list-of-what-was-done-since). It is the best help for the operators in step 8.
6. Only when **the object store came back too**, or is a new one: say so, because the Runtime may not see it by itself.

   ```sh
   kubectl exec deployment/agents -- nexgile-agent-runtime recovery restored --back-to 2027-01-31T08:00:00Z
   ```

7. **Start the Runtime.** The log says `database_came_back` with the time of the copy.

   ```sh
   helm upgrade agents ./nexgile-agents --values my-values.yaml --set-file settings=runtime.yaml --wait
   ```

8. From now on it is the operators' turn: [What an operator does](#what-an-operator-does).

Beside the time that your database service needs, this takes about a minute: steps 1 to 7, without 5, took 23 seconds with a small database in a cluster of three machines, where [a test](../../infra/tests/agent-runtime-chart.test.ts) does them in this order. The check of a large record takes longer. The area can be opened half a minute after step 7 at the earliest.

Without a cluster, the commands are `bun run apps/agent-runtime/src/main.ts recovery …`, or `docker run … nexgile/agent-runtime:<version> recovery …` with the settings of the Runtime, as for [`migrate`](runtime.md#the-image).

### The list of what was done since

The restored database does not know what the Runtime did after the copy. The one of before does. As long as it lies beside the new one, give its address to the command in a variable of the environment, with a login that may read all of it, such as its owner:

```sh
kubectl exec -i deployment/agents -- sh -c 'read -r DATABASE_BEFORE; export DATABASE_BEFORE; nexgile-agent-runtime recovery since --before DATABASE_BEFORE' <<< "$OLD_OWNER_URL"
```

It only reads there. The Runtime of before has to be stopped for half a minute, so that nothing comes after the list. The answer says how many actions each area did outside after the moment of the copy, and of how many nobody knows whether they happened. The operators find the list in the Console, above the pages of their area: each action with what it was for, such as the number of an invoice, the key that the business system got with the call, its time, and whether it is sure. It has the oldest 1,000 of each area, and when there are more than 50, a field above it finds one by its action, its number or its key. With `--list`, the command writes all of them as CSV, to compare them with the lists of the business systems: put `> since.csv` behind it, and treat the file as the record itself, because it can name people.

The command can also come later, while an area still waits. The list lies encrypted in the object store, and goes a week after the last area was opened. When the database comes back once more, it is not shown any more: ask again, the database of before that restore.

| The command says | What to do |
| --- | --- |
| "That database belongs to another Runtime" | The address is that of another installation |
| "That database knows nothing that this one does not know" | It is the restored one itself, or an older copy. Name the one that worked before the restore |
| "The Runtime of that database still works" | Stop it, and ask again after half a minute |

### When something is missing

| `recovery check` says | What it means, and what to do |
| --- | --- |
| "the object store has no bytes, or other ones, for …" | An object that a row names is gone or was changed. Bring back its version from before. Without it, the run that needs the value fails with `value_lost`, and everything else goes on. For `…/observations/…` it is no fault when the `observationDays` of the area have passed since the copy: the Runtime has deleted these bytes in time. For `…/files/…` a second line names the file and its case. It is no fault either when somebody has deleted the file since: delete it once more on the page [Files](files.md) |
| "… encrypted with the key …, which is not in `encryptionKeys`" | Put the old key back into the settings, behind the new one. Without it, secrets have to be stored again, people have to connect their accounts again, and the personal data of old cases cannot be read. The Runtime does not start while actions of forgotten cases need it: without it, one of them could be done a second time |
| "the engine does not know … open runs" | The copy lacks the schemas of the engine. Take one of the whole database. Without them, these runs never go on: end them, and start the work again |
| "Run …, event …: …" and other faults of the record | The copy was changed, or is not of one moment. [What the check finds](record.md#check-it) explains each |
| "the signed lists … are only in the other place" | No fault: they were signed after the copy was made |

### The object store is another one

The program does not start, and says `objects.folder: is not the object store of this database` (or `objects.s3`, `objects.azure`). Its mark `installation/mark.json` is not there. Nothing was changed, and every case goes on as soon as the right one is back.

1. **Look at the setting first.** Most often a disk is not mounted, or `bucket`, `container`, `prefix` or `folder` has another value than before. Put it right, and start the program.
2. **Was the bucket moved?** Copy everything in it to the new place, the mark too, while no program works, and name the new place.
3. **Is it emptied, or lost?** Bring back its objects, with the earlier versions or from a copy. When the copy is older than the database, `recovery check` names what is missing.
4. **Are the bytes lost for good?** Say so, and start the program:

   ```sh
   kubectl exec deployment/agents -- nexgile-agent-runtime recovery restored --back-to <the time from which on you are not sure>
   ```

   The command runs in a pod with `maintenance`, as in step 4 above. Then it is as after a restore: no action leaves an area before an operator has [opened](#what-an-operator-does) it.

   - **The packages were there too.** Open cases whose release cannot be read any more stand still, and nothing new starts. The operators read it under **Problems**: "The package version that it uses cannot be opened". Install the file of each release again, exactly the one of before: it finds its place again, with its id and as the active one. The cases go on by themselves then, within some minutes, with the questions and approvals that they had.
   - A case that needs a large value fails with `value_lost`. The others go on.

## What the Runtime does

Every ten seconds the Runtime counts one further, in its database and in a small object `installation/mark.json` of the object store. When it starts, and every ten seconds, it compares the two before anything can act. Without the object it does not start, or waits: that is [another object store](#the-object-store-is-another-one), and no restore.

| It finds | Means | `why` |
| --- | --- | --- |
| The object is ahead of the database | The database is an older copy | `older` |
| The object is of another database | This one was replaced, or it is a copy beside the first | `other` |
| Somebody said so with `recovery restored` | | `by_hand` |

In each case **no action leaves any area** until an operator has opened the area. Runs go on, agents read and think, people can answer. Only actions wait:

- Before an action, the Runtime looks for it in its business system, with the `check` that the package names for it. **Is it there already, the Runtime writes it down as done** and the run goes on with it. Nothing is called a second time, and the amount counts in its limits.
- Is it not there, or can nobody tell, the run waits, and the operators find a question in their inbox.
- **Was it done after the copy, and taken back too?** Then the check does not show it either. When the read of the check shows a value that comes with the answer of the action and that its undo needs, such as the number of a canceled refund, the action waits for an answer of its own, also when the area is open. Without such a value the Runtime cannot tell, and the question says so.
- An action that waited for one of [your own workers](workers.md) when the copy was made goes to no worker any more. The Runtime looks for it as for the others. One that a worker had begun is not given to another worker, as always.
- What an [agent with a computer](computer.md#after-a-restore) sends or buys on a website cannot be looked for by the Runtime. So after the yes of a person it always waits for an operator, who looks on the site.
- What a command of an [agent with a workbench](workbench.md#after-a-restore) has sent to a site cannot be looked for either. So an operator is asked once for each step before such commands go on.
- **Nothing is deleted because its time is over**: no case, no file, no conversation, no memory. A longer time that somebody has set since the copy is gone: set it again first. A [hold for a legal case](files.md#hold-a-case-for-a-legal-case) that somebody has put since is [put again by the Runtime](#what-else-is-older-now). What was due goes within a day after the area was opened. What a person deletes goes at once, as always. In an area that is closed, where nobody could put a hold, the time goes on.
- Everybody has to sign in again, because the copy may know sessions that were ended since. For the same reason the pages of [people outside](outside-answers.md) are closed, and their links ask for a new code. A page that was open meanwhile shows after that what the copy has. In a conversation, a line then says that the newest messages are gone.

What was to be **sent** when the copy was made has most likely gone out since. So it is not sent again by itself:

| What waited in the copy | After the restore |
| --- | --- |
| Messages of agents in a [chat program](channels.md), and what people had written to it | They end. Whoever still needs an answer asks again |
| Approvals and questions on a card in a chat program | They are open again, because an answer since the copy is lost. Everybody who is asked gets a new card, and the old one says that there is a newer one. A yes to something that was done already does nothing a second time |
| Emails to [people outside](outside-answers.md) | They count as sent, and the record says that nobody knows it for sure (`unsure`). The reminder at half of the time brings the same words again. New ones leave when the area is open |
| Calls of [webhooks](programs.md) and messages of [alerts](alerts.md) | They wait until the area is open. A call has the same `webhook-id` as before, so that the other side can [leave out what it has](programs.md). A run that ends again after the restore is told again |
| A [check of a connection](check-a-connection.md#from-the-page-of-a-connection) that was at work | It waits until the area is open. Then it takes away what the copy knows that it had made, and begins anew |
| Entries for a [memory service](memory.md#a-memory-service-of-another-company) of another company | The service is asked for each one first, for up to two minutes. Only what is not there is sent |
| Copies of conversations [at Vertex AI Sessions](conversations.md#kept-at-vertex-ai-sessions-too) | The Runtime looks there first, and sends only what is not there. What was said since the copy was made stands there still: it comes back as something that was added there, and the next message takes it along. A conversation there that the copy does not know is deleted when the area is open |
| Vectors of a knowledge base in [a store of the company](company-index.md#an-index-that-the-runtime-writes) | All of them are written once more, and until then the database of the Runtime answers. A document that came after the copy leaves vectors behind there: numbers without a text and a name, which no search shows |
| Facts of a knowledge base in [a Neo4j of your own](knowledge-facts.md#in-a-neo4j-of-your-own) | The relations of the Runtime there are taken away and written once more, and its nodes are brought to what the copy says. Until then the database of the Runtime answers. A node of the Runtime that the copy does not know goes too, unless one of your own relations leads to it: then a person says whose it is. What somebody had changed there, and nobody had decided about, is written over. A graph that was only connected after the copy is not known any more: connect it again, and delete the nodes of before whose `id` begins with another key |
| Machines and browsers in [places outside](outside-places.md) that were open | Nobody uses them any more, so the Runtime ends them there within a minute or two. One that has ended since stays ended. One that began after the copy ends there by itself, at the time that the service was given |
| [Lists of starts](start-lists.md) whose lines had not all begun | They wait, also when the area is open. Lines that began since the copy stand there as not begun, and only a person can find out which ones. Then they let the list go on, or stop it |
| Emails to your own people about what waits for them | They get them again, because it waits for them again |

After the area was opened, each action is still looked for first, for 60 days: an approval from before the restore can come late.

**It can come back more than once**, for example because the first copy was the wrong one. While no area is open, the Runtime counts in an object of its own under `installation/waiting/`, so it notices that too. Each restore begins anew, also for an area that still waits:

- What operators answered for the restore before it does not count any more, because the business systems may have gone on since. Questions that are still open end, and the runs ask again.
- `backTo` stays the time of the oldest copy since the area was open: nobody has compared the time after it yet.

The look is as good as the `check` of the action. When the read of the check fails, nobody can tell, and the action waits for an answer of its own. When a check overlooks what was done, the action looks as if it had not happened: that is why an operator compares before anything leaves. This can be so for a system in which the work is found only by [the number of its attempt](gateway.md#the-same-work-is-done-once), because the numbers since the copy are gone.

## What an operator does

The Console says it over every page of the area. So does `GET /api/v1/areas/<area>/recovery`, or on the server:

```sh
kubectl exec deployment/agents -- nexgile-agent-runtime recovery status
```

1. **Look at the business systems** for the time from `backTo` until the restore. What was done then and by whom is in their own lists, and what the Runtime did in [the list of the database of before](#the-list-of-what-was-done-since), when somebody asked it. Runs that began after the copy are gone from the Runtime: the letters, orders or events that started them have to be sent again. The Runtime finds what they did already, when the action has the same key.
2. **Look at what else is older** ([below](#what-else-is-older-now)), before anything is done again: the Console lists what people changed since then, and what of it the Runtime did again by itself.
3. **Answer for single actions** where that is needed: the question of each says for what it is. *It did not happen, do it now*, *It happened, do not do it again*, or *Do not do it at all*. Each needs a sentence on where you looked, and it goes into the record of the run.
4. **Open the area** with the button in the Console, with `POST /api/v1/areas/<area>/recovery/open` and `{ "reason": "…" }`, or:

   ```sh
   kubectl exec deployment/agents -- nexgile-agent-runtime recovery open --area finance --reason "Compared with the list of refunds of 31 January."
   ```

Then every action that its business system does not show is done. Those of which nobody can tell go on to wait for an answer of their own, however long ago the area was opened.

Only a person with the role `operator` can open an area, or somebody who may use the server. An access key cannot.

The area cannot be opened while the Runtime from which the database was copied still works (`other_runs`), and for the first half minute, in which the new one watches whether it does (`not_known_yet`). Nor before the Runtime has tried once to take away again what people had taken away since (`not_done_yet`), which takes some seconds. Once an area was opened, the other one notices it within ten seconds, and then its own actions wait.

In the record of the area: `area.recovering` with the reason and the time of the copy, and `area.opened` with who, why, and how many actions waited.

## What else is older now

Everything that people changed after the copy was made is as it was before. But the Runtime knows what they changed: every ten seconds it writes that down beside the database too, in the object store, which the restore of the database does not take back. Each note is [encrypted](runtime.md#settings), and holds what the record of the area says: what was done, by whom, when and why. Never a secret, and never a text of a case.

**What somebody had taken away, the Runtime takes away again by itself**, before anything of the area acts and before it answers anybody. An operator does nothing for it:

| Since the copy | After the restore |
| --- | --- |
| An [access key](runtime.md#access-keys) was taken back, or a role taken away by hand | It is so again. The last administrator of an area keeps the role, and the list says so |
| A [stop](stops.md) was set | It holds again, with its words and its end. One of a plan is not set again by itself: look at the plan |
| A [hold for a legal case](files.md#hold-a-case-for-a-legal-case) was put | It is there again, before anything of the case can be deleted |
| Somebody [said no to agents](said-no.md) | It stands there again, with by what they are known |
| A case or a conversation was deleted | Its personal data is deleted again. While a run of the case is open, the Runtime waits for its end. What goes [because its time is over](record.md#how-long-it-stays) goes by itself |
| Something was deleted in the [memory of agents](memory.md#personal-data), or a person said that nothing more may be remembered about them | It is deleted again, and nothing more is remembered. What an agent has written there after that stays |
| A version of an agent was [retired](releases.md), or an [agent for people without an account](public-agents.md) closed | It is so again |
| An agent was [closed to agents of others](asked-by-others.md), or to one of them | It is closed again. Whom you let in since, you let in again yourself |
| [Who acts in the area](identities.md): an agent was ended | It is ended again |
| [An account](person-access.md) of a person or of the area was taken back | It is taken back again |
| A [webhook](programs.md) was deleted or switched off | It is so again, and is not called |
| A domain or a page for [people outside](outside-answers.md) was forbidden | It is forbidden again |
| A [page](knowledge.md) or a [knowledge base](knowledge-bases.md) was no longer to be used for decisions | It is not approved any more |
| Somebody's link to a [chat program](channels.md) was undone | It is undone again |
| The contents in [traces](telemetry.md) were switched off | They are off again, from the moment of then |

What was taken away and given again since, or the other way round, stays as the copy has it. In the record of the area each of them stands once more, done by the Runtime, with the reason of then.

**The rest stands in a list with its name**, because it gives something, or needs a value that stands nowhere else: a secret that somebody entered since, a role that was given, a setting. The Console shows both lists over every page of the area while it waits, `recovery status` prints them on the server, and `GET /api/v1/areas/<area>/recovery` has them as `changes`. An operator does again what should still hold.

**What these lists do not have:**

- What was changed in the last ten seconds or so before the database was lost.
- What was changed before the Runtime had the version with these notes, and what was changed when the object store came back to the older moment together with the database.
- A note whose [encryption key](runtime.md#settings) is not in the settings any more. The Console says how many there are. So leave an old key there for as long as you keep copies of the database from its time.
- What belongs to a single run, and to the whole Runtime. These stand here:

| Look at | Because |
| --- | --- |
| [Keys of releases](connect-studio.md#the-page-studio) that two people trusted on the page Studio | One that was taken back since counts again: take it back once more, or write it into the settings file with `state: revoked`, which always wins. One that was trusted since does not count, so its releases stand still until two people agree again |
| The secrets of [addresses for events](event-addresses.md#the-secret) | The one that you ended since counts again, and the newer one that the other system signs with is not known. Its events get 401, which the list of the address shows. Make or enter one more, end the old one at once, and let the other system send again what was refused |
| What a workflow [keeps for its next run](kept-values.md) | It is the value of the copy. A workflow that keeps how far it has come reads the time since then once more, and the Runtime finds the actions that it did already. A number that only counts lacks what came since |
| What is [asked outside](outside-answers.md#while-somebody-is-asked) | A link that somebody took back since is good again. Take it back once more |
| [Agents for people without an account](public-agents.md) | What a visitor has deleted since is there again |
| [Webhooks](programs.md) | One that was made since is gone |
| The [class of a case](classes-of-information.md#raising-and-lowering) | One that a person raised since is lower again, so more people and more models may see the case. Raise it once more **before** you open the area. One that two people lowered since is higher again |
| What administrators [set in the Console](area-settings.md) | Connections, limits, budgets, content checks and switches are those of the copy. The list names each that was changed since. A secret that you replaced since is the old one: enter the new one again |
| [Knowledge bases](knowledge-bases.md) | A document that was deleted since is found again, until its source is read the next time. One that was put in by hand has to be deleted again |
| [Releases](releases.md) | An older version may be active again. Install and activate the newer one |
| Actions that [a person took back](gateway.md#asked-again-after-it-was-taken-back) | One that was done before the copy counts as done again, although somebody took it back since. Take it back once more in the Console: the Runtime finds that it is taken back, calls nothing, and from then on a person is asked before it is done again. One that was done **and** taken back after the copy is unknown: answer *Do not do it at all* for it before you open the area |
| [Accounts of people](person-access.md), and [the one of the area](ready-connections.md#one-account-for-the-area) at a system | Their tokens may be used up. The gateway then asks the person to connect again. For the account of the area an administrator has to agree again |
| Personal data that the Runtime could not delete again | The list names it with the reason, such as a hold for a legal case. Do [`record find` and `record forget`](record.md#when-a-person-asks-for-their-data) for it |
| [Requests of people](requests-of-people.md) | They are as they were in the copy: what was deleted since is there again, and one that came since is gone. The report in Studio and the files that you saved name each with its number and its days. Press **Look again** in those that are open, and note those that were over since once more |
| The [memory of agents](memory.md#a-memory-service-of-another-company) at a service of another company | The page Memory says what the two places do not both have |
| [Messages to one person](messages-to-one.md) | What went out since the copy is not counted, so on the first day somebody can get more than the rule says |
| The [rules of the whole organization](content-rules.md) | A newer version comes from Studio again by itself. One that came from a file has to be taken again |
| [Studio](connect-studio.md) | The key of the connection may be older than the one that Studio knows. The log says `studio_refused`; pair again |

The [record](record.md) keeps its proof. Lists signed after the copy are still in `record.copies`. The new ones take the numbers after them, and `record check` names the gap with the day of the restore instead of calling it a loss.

## What it does not notice

- **The database and the object store came back together, to the same moment.** Then the two agree. Say it with `recovery restored`. After a pause of more than 15 minutes the log reminds you at the start (`last_at_work`).
- **Less than ten seconds are missing**, such as after a switch to a standby database that was not quite up to date. For actions in that moment the key of the action protects only where the business system takes our key (`key_sent_as`). Run your standby in synchronous mode, or say `recovery restored`.
- **A copy with another object store**, for example for a test. It counts for itself and knows nothing of the first. But it has every key of the first one, and its open cases. So [set it apart](copies.md) before its first start.
- `runtime dev` and settings with `development` do not compare: there the database and the folder belong to one person.

## Try it before you need it

Do it once with a copy, before the first real case, and once a year after that: you learn whether your copies are whole, and how long it takes.

Give the copy a namespace of its own, a copy of the bucket, and the settings as they are. **Let its pods reach the database, the bucket and nothing else**, with a network policy of the cluster: the copy has the keys of the real systems, and its cases, schedules and bots go on where the first one works. Then do the steps of [Bring it back](#bring-it-back). `recovery check` says whether everything is there, `recovery status` which actions wait, and `recovery open` opens an area. Delete the copy afterwards: it is the same personal data a second time.

Whoever wants to work with a copy, for example to try an update, [sets it apart](copies.md) first. That ends its open cases and takes every key out of it.
