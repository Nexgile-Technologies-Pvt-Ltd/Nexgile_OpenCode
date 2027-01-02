# A copy of a Runtime, and a Runtime at a new address

A copy of the database is the whole Runtime: every key of a business system, every bot, every schedule, every open case and everybody who works with it. Started beside the first one, it does the same work a second time, in the same systems and for the same people. This page says how to make a Runtime of its own out of a copy, for example to try an update with real packages, and what to do when the same Runtime gets another address.

- [It asks before it starts](#it-asks-before-it-starts)
- [A copy, to try something](#a-copy-to-try-something)
  - [What the copy keeps, and what it gives up](#what-the-copy-keeps-and-what-it-gives-up)
  - [Lead it to systems for tests](#lead-it-to-systems-for-tests)
- [The Runtime has another address now](#the-runtime-has-another-address-now)
- [What it does not notice](#what-it-does-not-notice)

After a loss, when the copy **takes the place** of the first one, it is the other page: [Backup, and what happens after a restore](restore.md). When the copy goes to another company, with only some of the areas: [A part of the company goes to somebody else](part-of-a-company.md).

## It asks before it starts

Each Runtime writes the `address` of its settings into its database. One that finds another address there does not start, and has changed nothing:

```
address: is not the address at which this Runtime has worked: that was https://agents.example.com, until 2027-01-31 08:00 UTC. …
```

Nobody can see from the database which of the two it is, so somebody says it, with one of two commands:

| What happened | The command |
| --- | --- |
| This is a copy, and the first one goes on at its address | [`recovery apart --from https://agents.example.com`](#a-copy-to-try-something) |
| It is the same Runtime, and the first one does not work any more | [`recovery moved`](#the-runtime-has-another-address-now) |

Whether the address begins with `http` or `https` makes no difference, and neither do capitals or a stroke at its end. Another port and another path are another address. [`dev`](dev.md) and settings with `development` are not asked. Of [a Runtime that Nexgile hosts](hosted-runtime.md), Nexgile gives the address and makes the copies, so you have nothing to do here.

## A copy, to try something

1. **Copy the database**, while the first one works: with the copies of your database service, or [with `pg_dump`](restore.md#a-copy-with-pg_dump). Then **copy the object store** into a bucket, a container or a folder of its own, the mark `installation/mark.json` too. In this order, no row names bytes that the copy lacks.
2. **Give it settings of its own:** another `address`, the two addresses of the new database, the new place under `objects`, and the same `encryptionKeys`, because without them nobody can read what stands in it. Give `record.copies` another place, or leave it out: the lists of the copy are not those of the first one. Leave out keys of business systems in the environment that the copy does not need, or put those of test systems in their place.
3. **Set it apart**, before its first start. In a cluster, install it with `--set maintenance=true`, so that one pod waits for commands ([step 4 there](restore.md#bring-it-back)):

   ```sh
   kubectl exec deployment/agents-test -- nexgile-agent-runtime recovery apart --from https://agents.example.com --by "Otto from IT"
   ```

   It looks for a quarter of a minute whether a Runtime works with this database or this object store. Then it says for each area what it has taken away. **That cannot be brought back in the copy.** The first one is not touched, and nobody there has to do anything.
4. **Start it.** The log says `runtime_is_a_copy`. Everybody signs in again, so register [`<address>/sign-in/callback`](install.md#4-register-the-runtime-at-your-sign-in-service) of the copy at your sign-in service.

| The command says | What to do |
| --- | --- |
| "is the address in these settings, so this is no copy of it" | The copy needs an address of its own in its settings |
| "This database is not from the Runtime at …" | Look which database the settings name. The answer says where it has worked |
| "These settings name the object store of the first Runtime" | Copy the objects to a place of their own, and name it. The copy would delete files in the other one as soon as their time is over |
| "A Runtime works with this database at this moment" | It is that of the first Runtime, or the copy was started already: stop it |
| "was set apart already" | Nothing is left to do |

### What the copy keeps, and what it gives up

It keeps the areas and their rules, the packages and releases, the people with their roles, the cases with their record, the conversations, the files, the memories and the knowledge bases. Use it only where the same people may read all of this: **it is the same personal data a second time**. When somebody asks you to [delete what you know about them](requests-of-people.md), the copy is one more place to do it, or to delete as a whole.

| | In the copy |
| --- | --- |
| Keys of business systems, models, bots, webhooks, alerts and event addresses | Deleted. Also the names of secrets that lie in [a key service](named-secrets.md) |
| Accounts that [people](person-access.md) and areas have connected | Forgotten. At the business system they stay, for the first one |
| Access keys of programs, workers and other agents | Revoked. Those of the first one go on there |
| Connections | [Stopped](stops.md), each one by itself, until somebody lifts its stop. Some need no key, and the key of others stands in the settings |
| Open cases and schedules | Every open case ends, as `canceled`. Nothing new begins, because [a stop](stops.md) over the whole Runtime holds everything. Schedules go on when it is lifted |
| Webhooks, [calls back](other-agents.md) and everything that waited to be sent | Switched off, and not sent |
| Questions to [people outside](outside-answers.md) | Closed. Nobody is written to, and the links in their emails lead to the first one as before |
| Emails | **Only to people who have signed in at the copy since.** An approval out of a test would look to all others like a real one. The log says to whom none was sent, and that it is no fault of the mail server |
| Indexes, graphs, memories, conversations and machines [in other places](company-index.md) | The copy forgets that they are there, and changes nothing over there. Its own database answers |
| Websites and document systems of knowledge bases | Not read again by themselves. What is there stays, and can be searched |
| The connection with [Studio](connect-studio.md) | Forgotten. The first one keeps its own, and the copy can be connected as another Runtime |
| Signed lists | A new series begins. The lists of before are those of the first one |

The record of each area has an entry `area.apart` with the address of the first Runtime, who has said it, and the numbers of what was taken away.

### Lead it to systems for tests

1. Give the connections that you need the address and the key of a system for tests, and say there that [it is one](connections.md). Test each one: a test goes to the system in spite of the stop. Then lift its stop on the page **Stops**. Leave the stops of all others.
2. Enter the key of a model. One with a limit of its own shows what the trial costs.
3. Lift the stop over the whole Runtime, on the server: `nexgile-agent-runtime stops list` names it, and `stops lift` takes it away.
4. Delete the copy when you are done: its database, its objects, and the file of `pg_dump`.

## The Runtime has another address now

Another name, another port or another path: the Runtime is the same one, so nothing is taken from it. Stop it, change `address`, and say so before the next start:

```sh
nexgile-agent-runtime recovery moved
```

With one program and one pod for commands it is as [in step 4 of a restore](restore.md#bring-it-back), with `maintenance`. Started at the address of before after that, it asks again.

Keep the old name for a while, and let it pass everything on to the new one. Links in emails and in chats, and what other systems send, arrive then. These know the address, and have to hear the new one:

| Who | What to enter there |
| --- | --- |
| Your sign-in service | `<address>/sign-in/callback` ([install.md](install.md#4-register-the-runtime-at-your-sign-in-service)). Without it, nobody can sign in. Do this first. A service that is another one itself: [change-sign-in.md](change-sign-in.md) |
| The business systems where people or an area have connected an account | `<address>/connect/callback`. Accounts that are connected already go on |
| MCP servers that know the Runtime by [its own page](mcp.md) | `<address>/connect/client.json` is a new client for them: whoever had connected an account there connects it again |
| MCP servers at which the Runtime registered itself, where each person signs in | Nothing there. An administrator opens the connection in the Console, chooses **Another address or sign-in**, looks at it and saves it, which registers the Runtime with its new address. Until then nobody new can connect an account, and whoever is connected goes on. Afterwards everybody connects their account there once more |
| Bots in [Slack](slack-channel.md) and [Microsoft Teams](teams-channel.md) | The addresses in the app, as the page **Chat programs** shows them now |
| Systems that [send events](event-addresses.md) | The address of each, as its page shows it now. The secret stays |
| [Programs](programs.md), [workers](workers.md), MCP clients, and [agents of others](asked-by-others.md) | The address of the Runtime in their settings. Their keys stay |
| Websites with [an agent for visitors](public-agents.md) | The address of the script |

By itself it goes on with: [Telegram](telegram-channel.md), the notices of Google Drive and SharePoint for [knowledge bases](knowledge-bases.md), the links in everything that it writes from now on, and Studio, which hears the new address of the Console with the next message of the Runtime, where [`tellsConsole`](connect-studio.md) says so. People sign in once more, because a browser keeps a sign-in for one address.

## What it does not notice

- **A copy that is started at the same address**, such as in a network of its own. It looks like the same Runtime to itself. Give a copy another address, also where nobody could mix up the two.
- **A database that no Runtime of this version has worked with**: it does not know an address yet. Update the first one before you copy it, or say `recovery apart` in any case: the command works there too.
- **A folder as the object store.** The Runtime sees that two buckets are the same one, and not that two folders are: a folder has the same name on another machine. So a copy beside the first one needs a folder of its own, and the command sees only whether somebody works in it at that moment.
