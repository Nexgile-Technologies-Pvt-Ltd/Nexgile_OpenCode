# An area that nobody needs any more, and the end of a Runtime

A department is joined with another one, or a trial is over. This page says how an area of a Runtime is closed, what happens to its data then, how all of it is deleted at once, and what somebody has to take back in other systems. At its end it is the same for a whole Runtime.

- [Close an area](#close-an-area)
- [What goes, and when](#what-goes-and-when)
- [Put it back](#put-it-back)
- [Delete all of it at once](#delete-all-of-it-at-once)
- [What lies in other systems](#what-lies-in-other-systems)
- [The end of a whole Runtime](#the-end-of-a-whole-runtime)

When the department goes to another company and takes its agents along, read [A part of the company goes to somebody else](part-of-a-company.md) first. To switch off one agent, [take its package out of use](releases.md). To halt an area for a while, [stop it](stops.md). Neither needs this page.

## Close an area

1. **Take back what leads to other systems**, while the area still has its keys: [the list is below](#what-lies-in-other-systems). Afterwards only somebody with an account there can do it.
2. **End what is open.** Set [a stop](stops.md#how-to-stop-something) of the area that ends the open cases. The Runtime does not close an area in which something is open, because nobody could see it any more.
3. **Let whoever has to read its record do so**: an auditor, or the people themselves who [ask for their data](requests-of-people.md). Nobody can open a closed area in the Console. [Export the record](record.md#export-it) when it has to be read later.
4. **Take the area out of the settings file**, also under `models.areas` and everywhere else where it is named, and start the Runtime. `check` says each place that you have forgotten.

The log says `areas_closed`. From then on nothing begins there: no schedule, no event and no message starts a run. Its access keys are refused at once, and its people do not see it any more.

## What goes, and when

Closed is not deleted. What has an end goes at the same end as before:

| What | When it goes |
| --- | --- |
| Runs with their steps, approvals, answers and costs | After the [`recordDays`](record.md#how-long-it-stays) that the area had last. **Without `recordDays` they stay for ever** |
| Messages of conversations, and their summaries | After the `messageDays` and the `summaryDays` that it had last, and at the latest with the record |
| Files | After the [`fileDays`](files.md#how-long-files-stay) that it had last, or with the record |
| Memories | Each at its own end |
| What the parts write beside the runs, such as the days of a budget, calls of checks, messages of webhooks, visitors, questions about runs | After the days that hold in every area |
| **Keys**: those of systems, bots, webhooks, alerts and event addresses, and the accounts that people or the area have connected | 30 days after it was closed |
| Knowledge bases, memories without an end, releases, and who had which role | They stay |

The Runtime looks once a day, and also at an area in which only [a part](runtime.md) was switched off. The log says `keys_of_closed_area_deleted` with the area and how many they were. What [has to stay for a legal case](files.md#hold-a-case-for-a-legal-case) stays.

`areas list` says what is still there:

```sh
nexgile-agent-runtime areas list
```

```
finance: open.
sales: closed since 2027-01-04. It holds 1,204 runs, 310 conversations, 96 files, 2 knowledge bases, 3 keys, 14 people with a role.
  Still elsewhere, and only somebody with an account there can take it away: the bot "sales_helper_bot" (telegram).
What has an end in a closed area goes at that end. Its keys go 30 days after it was closed. All of it at once: areas delete <area>
```

## Put it back

Put the area into the settings file again, with the same id, and start the Runtime. Within 30 days everything is as it was: people, agents, knowledge and keys. Later, somebody enters the keys again, and the people connect their accounts again. Take the stop away that you have set in step 2.

What was deleted because its time was over does not come back, and neither does an area that was deleted as follows.

## Delete all of it at once

For example, because a contract says that nothing may stay, or because the area never had `recordDays`:

```sh
nexgile-agent-runtime areas delete sales                       # says what would go, and changes nothing
nexgile-agent-runtime areas delete sales --sure --by "Olga"    # deletes it for good
```

It deletes every row of the area in every table, its files in the object store, the steps of its runs, and the people whom no other area knows: who has a role in none, and has done nothing there. Whoever once started a run in another area stays, so that it can still say who that was. So does somebody of whom an administrator of another area said that [they have left](runtime.md#when-somebody-leaves), so that they do not come in again there. **Nobody can bring any of it back**, except out of a [backup](restore.md). It says each table with the number of rows. 20,000 runs with 220,000 entries of their record took 15 seconds on a small machine. The other areas go on working meanwhile.

It needs **the login of the owner of the tables**, as `migrate` does, because the Runtime itself may not delete a record before its time. In a cluster, that login is in a Secret of its own, and the program never has it. Hand it over on the standard input, where it stands in no list of programs and in no history:

```sh
kubectl get secret agents-owner --output jsonpath='{.data.url}' | base64 --decode \
  | kubectl exec --stdin deployment/agents -- nexgile-agent-runtime areas delete sales --sure --by "Olga" --owner-on-input
```

| The command says | What to do |
| --- | --- |
| "The settings name the area" | Take it out of the file and start the Runtime first |
| "is not closed yet" | Start the Runtime with the file that does not name it any more |
| "… runs are not over" | Put the area back, and end them with a stop |
| "… to stay for a legal case" | Put the area back, and end that on the page **Files**, when your lawyers agree |
| "This is not the login of the owner of the tables" | Use the one of `database.ownerUrl`, in a cluster that of the Secret `agents-owner` |
| "leads to another database" | The two addresses belong to two Runtimes. Nothing was changed |

When it is stopped in the middle, start it again: it goes on with what is left. The name of a deleted area is not given again, because copies of its record and other systems know the old one by it. The settings file is refused with `was deleted on …`. Take another id.

**These still have it:** [copies of the record](record.md#export-it) in a store of their own (`record.copies`), which nobody can delete before their time, backups of the database and of the object store until your database service lets them go, and [a copy of the Runtime](copies.md) that somebody has made.

## What lies in other systems

The Runtime can take these away as long as the area is open. `areas list` names the first four when somebody has forgotten them.

| What | Where to take it back |
| --- | --- |
| Bots in [Telegram](telegram-channel.md), [Slack](slack-channel.md) and [Microsoft Teams](teams-channel.md) | **Remove** on the page **Chat programs**. Telegram then sends nothing any more. An app in Slack or Teams has to be taken out there, too |
| [Indexes in a store of the company](company-index.md) | **Take the index away**, on the page of the knowledge base |
| [Facts in a graph of the company](knowledge-facts.md) | **Back here**, and then **Disconnect this database** |
| [Memories in a service of the company](own-memory-service.md) | Lead them back to the Runtime, on the page of the service |
| Keys at business systems and at makers of models | Take each one back there. In the Runtime it goes after 30 days, and there it works on |
| Accounts that [people have connected](person-access.md) | Each person takes it back there, or you take away the whole app of the Runtime at that system |
| Systems that send to [an address for events](event-addresses.md), and [programs](programs.md) with an access key | Take the address and the key out. They are refused, and ask again and again |
| Websites with [an agent for visitors](public-agents.md) | Take the script out of the page |
| [Studio](connect-studio.md) | It hears that the area is gone with the next message of the Runtime. Take it out of [ways](ways.md) with a step that brings releases to it. The numbers that it told stay there until somebody presses **Remove** at the whole Runtime |

## The end of a whole Runtime

1. Do [step 1 to 3](#close-an-area) for every area. Keep a copy of [the record](record.md#export-it) for as long as your rules say.
2. **Disconnect it from Studio**: `nexgile-agent-runtime studio leave`, and **Remove** in Studio, under **Runtimes**. When the Runtime is gone already, **Remove** alone is enough.
3. Take it away: [`helm uninstall`, the namespace, the database with its three roles, and the bucket](install.md#take-it-away).
4. Take away what only it has used: its registration at your sign-in service, its name in the DNS, its certificate, its account at the mail server, the boxes for code and [the bucket with the copies of the record](record.md), when their time is over.
5. Delete the backups of its database, and its `encryptionKeys` last. Whoever still has a backup cannot read the keys and the texts in it without them.

A Runtime that Nexgile hosts is [ended in Studio](hosted-runtime.md#leave), and Nexgile does steps 3 to 5.
