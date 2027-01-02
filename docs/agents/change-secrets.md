# Change a key or a password of the Runtime

How to change the keys and passwords in the [settings](runtime.md) while cases are open, because their time is over or because one has leaked. The commands are those of [the guide for a cluster](install.md); elsewhere, `bun run src/main.ts` in place of `kubectl exec deploy/agents -- /app/nexgile-agent-runtime`.

One order holds for all of them: **make the new one beside the old one, give it to every program, and only then take the old one away.** Then nothing waits and nothing fails. When a system takes only one at a time, or when you have to take a leaked one away at once, this is what the Runtime does until it has the new one:

| What | Works from | While the old one is refused |
| --- | --- | --- |
| [Encryption key](#the-encryption-key) | the start of the program | The program does not start without a key that something needs |
| [Password of the database](#the-passwords-of-the-database) | the start | Runs wait and requests get 503. Everything goes on after the start with the new one |
| [Key of the object store](#the-key-of-the-object-store) | the start | The same |
| [Secret of the sign-in service](#the-secret-of-the-sign-in-service) | the start | Nobody can sign in. Whoever is signed in works on, and so do the runs |
| [Keys of the services beside the Runtime](#the-keys-of-the-services-beside-the-runtime) | the start of both | A program, a workbench or a computer waits for five minutes, and is refused then. An old Office file waits for as long as it takes |
| [Login of the mail server](#the-login-of-the-mail-server) | the start | Emails wait, and go out after the start. The inbox shows everything meanwhile |
| [Key of a business system](#the-key-of-a-business-system) | the next call | Steps that need it fail, and an agent goes on without what it wanted to read. Operators are told |
| [Key of a model](#the-key-of-a-model) | the next question | Agents wait and go on where they were. Operators are told |
| [Access keys](#access-keys-of-programs-workers-and-agents-of-another-kit) of your programs, of action workers and of agents of another kit | the next request | The program with the old key gets 401, and what waits for a worker waits |
| [Signed events, Studio, release keys, telemetry](#the-others) | see below | See below |

"The start" means: change the Secret, and start the programs one after the other (`kubectl rollout restart deployment/agents`). Open cases go on at the other programs meanwhile. What works from the next call needs no start when it lies in a file, in a key service (after a minute at the latest) or in the database. A variable of the environment always needs one.

## What ends by itself

Certificates, and many keys and passwords, end on a day that somebody else has chosen, and what needs them stands still from one moment to the next. Once an hour the Runtime looks at each of them that it can know of. The operators of the area read it before, on the page [Problems](console.md#problems), and once more when it is over. An [alert](alerts.md) of the kind `ends_soon` tells it by email, by a webhook or in a chat program.

| What ends | How the Runtime knows | Heard of |
| --- | --- | --- |
| The certificate of a [connection](sign-ins.md#a-certificate-on-the-line) to a system | It reads it | 14 days before |
| Any other secret of a connection | The day that is [given with it](connections.md#when-it-ends) | 14 days before |
| A [secret with a name of its own](named-secrets.md#before-the-day) | Its `renewBy` | 30, 7 and 1 days before |
| The certificate of the bot in [Microsoft Teams](teams-channel.md) | It reads it | 14 days before |
| The certificate of a [connection to models](models.md#settings) | It reads it | 14 days before |
| The secret of a bot, the key of a connection to models, and the password or key with which a system sends events | Keep it as a [secret with a name of its own](named-secrets.md), which has a day | 30, 7 and 1 days before |
| The certificate of whoever [sends events](event-addresses.md#a-client-certificate) | It reads it at the address. A new one of the same name beside it is enough | 14 days before |
| [Access keys](runtime.md#access-keys) and [release keys](releases.md#when-the-time-of-a-key-ends) | It made them, or their `validUntil` says it | 14 days before |
| [A model](models.md#when-a-model-ends), and [an agent](identities.md#when-somebody-leaves-and-when-the-time-is-over) | The page of the model, and that of the agent | 14 days before |
| A certificate that the settings file names: `grpc`, `telemetry`, `secrets.azure`, `objects.azure`, `record.copies.azure` and `network.certificates` | It reads it | 30 days before |
| Any other secret of the settings file | [A day that you write there](#a-day-for-a-secret-of-the-settings-file) | 30, 7 and 1 days before |

A certificate that holds only for a few days, because a program renews it, is told of when a third of its life is left. An entry goes away by itself within an hour after the new one is there. Nobody hears of the certificate of the Runtime's own address, because the proxy in front of it has it, and not of the certificate of a system that the Runtime calls: that one ends at the system.

### A day for a secret of the settings file

Only the system that made a secret knows when it ends. Microsoft Entra ID lets a client secret live for two years at most, and then **nobody can sign in** any more. So write the day into the settings file, beside nothing but the place where the secret stands in it:

```yaml
renewBy:
  signIn.clientSecret: 2028-06-30
  mail.smtp.url: 2027-12-31
  areas.finance.connections.ledger.secret: 2027-10-01
```

The operators of every area read it 30, 7 and 1 days before, and when it is over. What stands below the name of an area is for that area alone. They often cannot change the file themselves, so the log of the program says it too, once a day (`settings_end_soon`). When the new secret is in its place, write its day and start the program again.

The program does not start with a name that leads to nothing, and says which one. For a secret that an administrator has given on a page, its day is given there.

## The encryption key

`encryptionKeys` open what the database keeps encrypted: the keys of the cases, the keys of [files](files.md), hidden values, stored secrets, the accounts that people have connected, calls of action workers, messages of chat programs that wait, sessions and the key for Studio. What people decided on a page about settings, Studio and the [rules of the organization](content-rules.md) is sealed with them, so that nobody changes it in the database unseen. The first key encrypts what is new, the others open what is older. Each key has a name, and **a name never gets another value**: the program does not start then.

1. Make a key of 32 random bytes, and keep it where the others are, apart from the copies of the database:

   ```sh
   openssl rand -base64 32
   ```

2. Put it **in front** of the others under a name of its own, such as the month, and give the settings to every program, one after the other as in any other change:

   ```yaml
   encryptionKeys:
     - { id: key-2027-01, key: { env: ENCRYPTION_KEY_2027_01 } }
     - { id: key-1, key: { env: ENCRYPTION_KEY } }
   ```

   As long as a program with the older settings works, the new key encrypts nothing, because that program could not open it. The log says `first_key_waits` and names those programs. A few seconds after the last one is gone, it says `first_key_encrypts`, and you do nothing for that.
3. Encrypt everything anew with it. The programs work on meanwhile, and nobody has to do anything again:

   ```sh
   kubectl exec deploy/agents -- /app/nexgile-agent-runtime keys renew
   ```

   It goes through all areas, and says how far it is and what does not open because somebody changed it in the database. When it was stopped, start it again: it goes on where it was. Exit code 1 says why something is still encrypted with an old key, or which programs do not have the new one.
4. Look what still needs the old key:

   ```sh
   kubectl exec deploy/agents -- /app/nexgile-agent-runtime keys list
   ```

   | It says | What to do |
   | --- | --- |
   | nothing needs it any more | Take the key out of the settings, 30 days after step 3 at the earliest: so long a [name of a request](starts.md) from its time (`Idempotency-Key`) is known only with it, and without it the same request would begin a second run. Keep it in your key service for as long as you keep copies of the database from its time |
   | nothing is encrypted with it any more | Leave it in the settings, behind the others. The signatures of the older [lists of the record](record.md) can be checked only with it. Actions of [forgotten cases](record.md#delete-the-personal-data-of-one-case) are known only with it, so that none is done a second time. And a part of a document or a file with a [class](classes-of-information.md), such as PROTECTED, that somebody pastes elsewhere is known again only with it, for as long as that text is there |
   | opens what is older | Do step 3 again |
   | encrypts nothing yet | A program that works now does not have it. The log of the others names it |
   | is not in the settings, and something needs it | Put it back behind the others |

**To go back** to the settings of before is possible until the new key encrypts. After that, put the new key behind the old one and do not take it away: `keys renew` then encrypts everything with the old one again.

**During an update**, a program of an older version does not say which keys it has. A new key waits for it as for a program that lacks it.

**A program does not start without a key that something needs**, and says which key and what needs it. In a rollout, the first new program stops there, and those with the older settings go on.

### When a key has leaked

Do steps 1 to 4 at once. Whoever has the old key reads what is in a copy of the database from before step 3, so delete the copies that you do not need. In the database itself it opens nothing any more after that. It can stay in the settings: a key that is known does no harm there. Whoever has it could sign a list of the record from its time, so compare such a list with the copy at `record.copies`.

### When nobody has a key any more

The program does not start, because people would find out much later, in a case that cannot be read. When you are sure, write it into the settings:

```yaml
encryptionKeys:
  - { id: key-2027-01, key: { env: ENCRYPTION_KEY_2027_01 } }
  - { id: key-1, lost: true }
```

| What it has encrypted | What becomes of it |
| --- | --- |
| Files with which runs began | Nobody can open them again, and an agent hears that the file is lost. Send the file again, and start the case anew |
| Personal data of cases | Nobody can read it again: the Console shows such a case as one whose personal data was deleted, and [a copy](record.md) says `"personalData": "key lost"`. What happened, and when, stays in the record |
| Open cases | They go on, and what is written from now on can be read. A step that needs a value which stood in the personal data fails, and names the key. [End such a case](stops.md) and start it anew |
| Questions to action workers | The run asks again by itself. An answer that a worker gave and no run has read is lost, and the step fails with `key_lost` |
| Stored secrets | [Store them again](secrets.md#give-a-secret-to-the-runtime), and the keys of models [on their page](models.md#providers-on-the-page) |
| Accounts of people, sessions | People connect their accounts and sign in again |
| Studio | [Connect it again](connect-studio.md) |
| Signed lists of the record | Their signatures cannot be checked with the settings any more. Whoever has the [public key](record.md) of that time can still check them |

When somebody finds the key after all, put it back with its value: everything of before can be read again.

## The passwords of the database

There are [two logins](database.md#two-logins): the one of the program, and the owner of the tables. To change them without a pause, make a second login beside the first:

1. As an administrator of the server:

   ```sql
   create role agents_program_2 login password '…';
   grant nexgile_agents to agents_program_2;
   ```

   For the owner, set a new password at the same login instead, because the tables belong to it: `alter role agents_owner password '…'`. Only a start that migrates uses it, so nothing waits. Put the new one into `database.ownerUrl` before the next start.
2. Write the new login into `database.url`, and start the programs one after the other. The old and the new one work side by side.
3. Take the old login away, when no program has it any more. The first line shows whether one is left, and the second one ends its connections, because a connection that is open stays open without its password:

   ```sql
   select count(*) from pg_stat_activity where usename = 'agents_program';
   alter role agents_program nologin; select pg_terminate_backend(pid) from pg_stat_activity where usename = 'agents_program';
   drop role agents_program;
   ```

**With another password at the same login**, the programs work on with the connections that they have, and get no new ones: the log says `login_refused`, `/health/ready` answers 503, and runs wait. The start with the new password ends that, and no case is lost. The same holds for a client certificate of the database (`certificate_refused`).

**When it has leaked:** do step 3 first, also when the runs wait then. Whoever had the password of the program could read what is not encrypted, and write rows. They could not change or delete a row of the record, and could not open what is encrypted. Compare the [signed lists of the record](record.md), and look at the page [People and keys](console.md#people-and-keys) for a role or a key that nobody of you gave.

## The key of the object store

`objects` and `record.copies` can have a key of their own (`accessKeyId` and `secretAccessKey`, or a `secret` of Azure). Both S3 and Azure let two keys work at the same time: make the second one with the same rights, give it to the programs, and then take the first one away. With the identity of the machine or the pod there is no key to change.

While the key is refused, `/health/ready` answers 503 with `"objects": "down"`, the log names it (`InvalidAccessKeyId`), a request that needs the store gets 503, and runs wait. After the start with the right key they go on where they were.

**When it has leaked:** take it away at once. What agents read and the personal data in the record lie there encrypted. The other large values of runs, the files of your packages and the signed lists do not. Each value that is read is held to its digest, so a changed one is refused (`value_lost`), and one that was deleted comes from a copy: turn on the versions of the bucket.

## The secret of the sign-in service

Let the service have two secrets for this client, change `signIn.clientSecret`, start the programs, and then delete the first one at the service. A service that keeps only one: nobody can sign in between the change there and the start here (`sign_in_failed` in the log), and whoever is signed in notices nothing.

**Before it ends by itself,** the operators hear of it when its day stands in [`renewBy`](#a-day-for-a-secret-of-the-settings-file). When it has ended, the log says so in `sign_in_failed`: Microsoft Entra ID names the reason, and other services only say that they do not know the client and its secret.

**When it has leaked:** the secret alone lets nobody in, because the service sends people back only to the `address` of the Runtime. Change it all the same, in the same way.

## The login of the mail server

It stands in the address `mail.smtp.url`. Change it there and start the programs. With [`mail.microsoft365`](approvals.md#a-mailbox-of-microsoft-365) it is the secret of an application: make a second one in Microsoft Entra ID, put it in the place of the first, start the programs, and delete the first. Emails that did not go out in between, also those that were given up after 8 tries, go out within a minute after the start, when they are still needed. While the server refuses the login, the operators of each area with an email that waits have the entry `mail.not_sent`, with the code of the server.

**When it has leaked:** somebody can send emails in the name of your sender. Change it at once. The emails of the Runtime hold no data of a case, and no button that decides.

## The keys of the services beside the Runtime

The service that makes the [sealed boxes](sealed-box.md), the workbenches and the computers of agents, and the one that opens [old Office files](files.md#files-of-old-office-programs), each have a `key` in their own settings. The Runtime sends it, and has the same one as `boxes.key` or `office.key`. A service takes two at the same time:

1. Make the new one with `openssl rand -hex 32`. Give it to the service as `key`, and the one of before as `oldKey`, and start the service. What was open there begins anew and goes on, as after any new start.
2. Write the new one into `boxes.key` or `office.key` of the Runtime, and start the programs one after the other. The old and the new one work side by side.
3. Take `oldKey` out of the settings of the service, and start it.

With [the chart](install.md), both keys lie in one Secret, and `boxes.keySecret.oldKey` or `office.keySecret.oldKey` names the entry with the one of before. Empty it in step 3. When you have changed only what is in the Secret, the chart sees no change: start the service with `kubectl rollout restart`.

**While a service refuses the key,** the page [Sealed box](console.md#sealed-box) says "The service of the sealed boxes does not take the key of this Runtime". A program of an agent or a step waits for five minutes. After that, an agent goes on without it, and a step fails, which you can [let go on](console.md#trying-a-failed-step-again). A run that needs an old Office file waits until the service takes the key, and the operators have the entry `files.office_away` with the reason.

**When it has leaked:** leave step 1 out, and give the new one to the service and to the programs at once. Whoever has it and reaches the service can run programs in boxes there, and these reach what the service lets a box reach, such as its `sitesInside`. They come to no case and no secret of the Runtime, because the service knows none.

## The key of a business system

It is the `secret` of a [connection](secrets.md#where-a-secret-can-lie), also the secret of a client with which the Runtime signs itself or [people](person-access.md) in.

**A system that takes two keys at a time:** make the second one there. Put it where the first one lies: into the file, the key service or the Console. A key service is asked once a minute, so wait for two minutes before you take the first one away. When you are not sure that the system knows the new one everywhere, let the Runtime keep both for some days: [a new one, while the one before goes on](connections.md#a-new-one-while-the-one-before-goes-on).

**A system that takes one key at a time:** let the runs of the area wait meanwhile.

1. Stop the area, in the Console or with the command. Runs wait at the place where they are, and calls that are out come to their end.

   ```sh
   kubectl exec deploy/agents -- /app/nexgile-agent-runtime stops set --area finance --form pause --reason "The key of the ledger is changed."
   ```

   A stop of the connection alone is not the same: an agent reads it as a refusal and goes on without the system.
2. Change the key at the system and here. With a key service, wait a minute.
3. Take the stop away. The runs go on by themselves.

**When nobody thought of it in time**, the operators of the area have the entry `connection.refused` with the name of the connection. With the part `connections` in the area, the runs [wait, and go on by themselves](connections.md#runs-wait-until-it-is-repaired) when the connection has the right key. Without it, steps are tried again as their `retry` says and then fail. Give the connection the right key, and let the failed steps [go on](console.md#trying-a-failed-step-again): what was done is not done a second time. A step tried again by itself needs nothing.

**When it has leaked:** stop the area, take the key away at the system, and go on as above. The Runtime did not write it into a log, an answer or the record, so look for the leak elsewhere. What was done with it stands in the system's own log, and what the Runtime did in the [record](record.md): the difference is what somebody else did.

**Accounts of people.** When the secret of the client is changed, nobody connects their account again. When somebody could read the tokens too, because they had the encryption key and the database, end the accesses at the service that signs people in, for all people of this client. Each person is asked again then, when a run needs them.

**The access to a key service itself** (`secrets.vault`, `secrets.aws`, `secrets.azure`, `secrets.google`) is read when it is needed, so a new one works without a start. Give the Runtime the new one first: when the service refuses the Runtime, a value that was read before holds no more after a minute. An identity of the pod or the machine leaves nothing to change.

## The key of a model

It is the `key` of a [model connection](models.md#settings). Vendors let several keys work at the same time: make the second one, change the file or the variable, and take the first one away. From a file, the next question goes out with the new key. One that an administrator has typed on the page **Models** is changed there, with [New key](models.md#providers-on-the-page), and the next question has it too.

While the vendor refuses the key, agents [wait](agent-step.md#a-model-that-is-away): they ask again after 10 seconds, a minute, 5 minutes and then every 5 to 30 minutes, and go on where they were. Nothing of their work is lost, and a refused question costs nothing. Operators have an entry that names the connection. A step for which the package has an answer to a failure (`on_failure`) does not wait and takes that way at once.

**When it has leaked:** take it away at the vendor at once, because it costs your money. The agents wait until the new one is there.

## Access keys of programs, workers and agents of another kit

An [access key](runtime.md#access-keys) never gets another value, and it ends after a year at the latest. The operators [read it 14 days before](runtime.md#access-keys). Make a new one with the same role on the page [People and keys](console.md#people-and-keys), give it to the program, and take the old one back there.

- **A program that starts runs or sends events** sends a request again under the same `Idempotency-Key` when it got no answer. With another access key this counts as another request. So let the program hear its answers before its key is changed. A case has one run for each key of the workflow in any case.
- **An action worker:** start a worker with the new key first, and then end the ones with the old key. They work side by side. When a key is taken back while a function runs, its result is not taken: a read goes to another worker, and an action is looked at by its check or by a person.
- **An agent of another kit** goes on with the same case and the same run after the change, because these belong to the agent and not to its key.

**When it has leaked:** take it back at once. The next request with it gets 401. The page of a [run](console.md#runs) says which key started it: end the runs that nobody of you wanted.

## The others

| What | How to change it | When it has leaked |
| --- | --- | --- |
| Secret of [signed events](starts.md#with-a-signature) | Write the new one as `secret` and the old one as `oldSecret`, change it at the sender, and take `oldSecret` out. No start is needed when it lies in a file or a key service | Do not write it as `oldSecret`: whoever has it could go on sending. Events of the sender are refused with 401 until it has the new one, and a sender that follows the standard sends them again |
| The Runtime's key for [Studio](connect-studio.md) | Take it back in Studio, make a new code there, and `studio pair --code …`. Only what goes to Studio waits meanwhile. No run waits | The same, at once. The key lies only in the database, encrypted |
| [Release keys](releases.md#the-settings), also [when their time ends](releases.md#when-the-time-of-a-key-ends) | Put the new public key beside the old one, in the settings or on [the page **Studio**](connect-studio.md#the-page-studio), and sign new releases with the new one. What the old one has signed stays | Write `state: revoked` to it. The open runs of its releases stop. Then [sign the same files again](releases.md#sign-the-same-files-again) with the new key: the stop goes away by itself |
| A [secret with a name of its own](named-secrets.md#renew-one) | On its page, for every place that uses it at once. The old one stays beside it for as long as you choose | Let the old one stay "not at all" |
| A [key with which steps lock and sign](protect.md#renew-it) | **New key** on its page. What was locked with the one of before still opens | Take the new one, and let signatures of the old one count no longer. What was locked with it can be read by whoever has it and the text |
| The secrets of a [bot in a chat program](channels.md) | In the box of the channel, or in the file. The next message goes out with the new one. What the bot has to say waits while the chat program refuses the old one | Take it back in the chat program at once, and then give the new one here |
| The secret of an [address for events](event-addresses.md#the-secret) | **Renew** on its page. The one of before holds for 24 more hours | Choose **The old one ends at once** |
| The secret with which the Runtime signs its [calls to your programs](programs.md) and its [alerts](alerts.md) | **New secret**. For 24 hours each call is signed with both | Take the old one out of your program at once: it decides which one it believes |
| The `secret` or `token` of a [check server of yours](company-checks.md) | Let your server take both, change it in the settings, start the programs, and then let it take the new one alone | The same, at once. Whoever has it can ask your server and learn your rules |
| Keys for [your own systems](telemetry.md) (`telemetry`, a proxy) | Change it, and start the programs. What was not taken meanwhile is sent afterwards. Of the lines of the log, the last 5,000 are; the standard output has all of them | Whoever has it can write into your log server, and read nothing here |
| The test database of Studio's drafts (`studio.testDatabase`) | Change it, and start the programs. A test that runs in this moment has to be started again | It holds only made-up cases. Make it anew |

## How this was tried

`infra/load/agents/change-secrets.integration.ts` starts the real programs with a case at each of 15 places, such as an approval, a question, an agent in the middle of its work or an action whose answer is missing. Then it does what stands here, and looks that each case comes to its right end and nothing was done twice: a new encryption key and one that is lost, another login of the database, another key of a business system, of a model and of an agent of another kit, and a business system that takes its key no more. The sign-in, the mail server, action workers, accounts of people, events, Studio, release keys and the key of the service for sealed boxes have tests of their own.
