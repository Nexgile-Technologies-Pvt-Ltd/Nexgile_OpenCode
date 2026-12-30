# Texts for the contract of a hosted Runtime

Status: **Draft, not yet reviewed by counsel** (RDY-8, [#2134](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2134)). It is no offer and no promise to anybody. The owner decides, and a lawyer writes, what is really agreed. Nothing of it is
published, and no page of the product links to it.

These are building blocks for the contract with a customer who has a [Runtime hosted by Nexgile](../agents/hosted-runtime.md): what is promised about its uptime, which other services are used, how a customer hears of a break, how somebody of the support may look inside, and what happens at the
end. Each block says what the program really does today, so that the contract promises nothing that nobody can keep. When the program changes, this page changes in the same commit.

- A part that is still to be decided is written `[TBD: what is missing]`, as in the other [legal texts](publishing.md).
- The words of the program are in the [guide for customers](../agents/hosted-runtime.md). Where the two differ, one of them is wrong: say so in an issue.
- The processing of personal data is agreed in the [data processing agreement](../../apps/web/src/legal/dpa.md). Nothing here changes it.

## 1. Uptime

> 1.1 The Provider operates the Runtime so that it is available for at least **[TBD: the promise, such as 99.9] %** of each calendar month (UTC).
>
> 1.2 *Available* in a minute means that at least one of the Provider's measuring places outside of the hosting location got, through the address of the Runtime, its sign-in page, its health and a small test run. *Not available* means that no measuring place that was in working order itself
> got all of them. A minute in which nobody measured counts neither way.
>
> 1.3 The availability of a month is the number of available minutes divided by the number of available and not available minutes, cut after the second digit of the percentage.
>
> 1.4 Not counted are:
>
> (a) work that the Provider has announced to the Customer at least 72 hours before it began, for no longer than announced;
> (b) at most 5 minutes after the Customer has changed the size of the Runtime;
> (c) the time in which the Customer has stopped it, for example by taking back the right to use the Customer's own key, or by leaving.
>
> 1.5 The Provider shows the Customer the measurements of each month as a file. The Customer can work out the availability from it. The measurements are kept for 13 full months.
>
> 1.6 When the availability of a month is below 1.1, `[TBD: what follows, such as a credit of a part of the price of this month, how the customer asks for it and until when; and from which number on the customer may end the contract]`.
>
> 1.7 The Runtime needs services that the Customer chose: a sign-in service, models, systems of the Customer. That one of them does not answer does not make the Runtime unavailable.

| What the text says | Where the program does it |
| --- | --- |
| 1.1 | `STUDIO_HOSTED_PROMISE` of the installation. The page shows the number to every customer, so it must be the same as in the contract. There is one for all customers of an installation |
| 1.2 to 1.4 | [How a minute counts](../agents/hosted-runtime.md#uptime). The change of the size has a window of 5 minutes, and what is longer counts as a break |
| 1.5 | The file on the page of the state, and [`scripts/hosted-uptime.py`](../../scripts/hosted-uptime.py), which works the number out without a program of ours |
| 1.6 | **Nothing.** No program works out money. The page says that a month was below the promise, and no more |
| 1.7 | What is measured calls none of them |

Questions for the lawyer: is a promise for a month what customers of the regions that we offer expect, or one for a year? Do 72 hours do for planned work, and may there be more than `[TBD: hours]` of it in a month? May 1.6 be the only thing that follows?

## 2. Services that are used

> 2.1 The Runtime, with its database, files, exports and logs, is operated in the region named in the order. Outside of it only the services of the list below are used, each for the purpose named there.
>
> 2.2 The Provider tells the Customer at least 30 days before another service gets data of the Customer. `[TBD: what the customer can do when they do not agree; it has to fit the data processing agreement]`

| Service | For what | Where | What it gets |
| --- | --- | --- | --- |
| `[TBD: the provider of the machines and volumes of each region]` | Runs the machine, the volume and the way out | the region of the order | everything of the Runtime, encrypted where it lies |
| `[TBD: the provider of the bucket of each region]` | Keeps the files and the exports | the region of the order | files and exports. Exports are encrypted with a key that the customer gets |
| `[TBD: the provider of each measuring place]` | Looks at the address in each minute | `[TBD]` | the address of the Runtime and whether it answered. No data of the customer |
| `[TBD: the provider of the e-mail]` | Messages of a break, of planned work and of limits | `[TBD]` | addresses of Owners and Admins, and the text of the message, such as from when to when the Runtime was not there |
| An authority of certificates (Let's Encrypt), for an own name only | The certificate of the own name | USA | the name. Certificates are public |
| Nexgile Studio and the account at Nexgile | What the customer orders, sees and sends there | `[TBD: the region of the installation]` | names of agents, numbers of runs, and what the customer sends there |

Not services of ours are those that the customer chose under a contract of their own: the sign-in service, the models, the systems that the agents call, and the cloud that holds the customer's own key.

Before the first customer, each provider of this table gets its row in the [register of subprocessors](../privacy/subprocessors.md), which is what is published. Today none of them is chosen for hosted Runtimes, and no hosted Runtime runs anywhere.

## 3. How a break is told

> 3.1 The Provider tells the Customer of each time in which the Runtime is not available within **[TBD: what is promised; the program does it within two minutes]** of its beginning, and again when it is over: by e-mail to the Owners and Admins of the Customer, in Studio, and, when the Customer has
> named one, at an address outside of the Provider's services.
>
> 3.2 For each such time the Provider writes down for the Customer, within `[TBD: such as five working days]` of its end, why it was and what was done so that it does not happen again.
>
> 3.3 Planned work is told at least 72 hours before, in the same ways, with its beginning, its longest duration and what it is for.
>
> 3.4 The Provider keeps the list of these times for the Customer for 13 full months.
>
> 3.5 A breach of the protection of personal data is told as the data processing agreement says. A message after 3.1 does not replace it.

| What the text says | Where the program does it |
| --- | --- |
| 3.1 | A break begins with the first bad minute and is told in the round of the next one. A mail that cannot be sent is tried again, and the customer's own address does not depend on it |
| 3.2 | An operator writes both on the page of the operators. **Nobody is reminded when it is late.** Before 3.2 is promised, somebody has to be named who does it |
| 3.3 | The program takes no announcement that begins earlier than in 72 hours |
| 3.4 | A job deletes what is older |
| 3.5 | Nothing: it is work of people |

Questions for the lawyer: is a message in Studio and by mail enough where the law asks for a report in writing? Which customers have to report a break to an authority themselves, for example as a bank, and what do they need from us in which time?

## 4. Looking inside for support

> 4.1 Without an invitation of the Customer, nobody of the Provider reads a run, a case, a file, a conversation or a value of the Customer in the Runtime.
>
> 4.2 The Customer invites one named person of the Provider, for a reason and for one to eight hours. The invitation holds only when an Owner has asked for it in Studio and an administrator of the Runtime has agreed to it there. Each of them can end it at any moment.
>
> 4.3 Everything that the person looks at is written into the Customer's record in the Runtime before it is shown, with the person, the time and what it was.
>
> 4.4 Without an invitation the Provider sees only the technical data of the [list in the guide](../agents/hosted-runtime.md#what-we-see). The Provider changes this list only after telling the Customer `[TBD: how long before]`.
>
> 4.5 The Provider makes sure that nobody who works for it gets at volumes, memory or keys of the Runtime by means of the hosting location, except where the law makes it do so. `[TBD: what the provider does then, whom it tells, and which people have these means at all]`

The program does 4.1 to 4.4 by itself, and a test compares what the machines send with the list. 4.5 is a promise about people. **No program can keep it**: whoever has the account at the provider of the machines can get at a volume. It needs rules for that account, few people, and a record of what they do.

## 5. The end, and deletion

> 5.1 The Customer can leave at any time in Studio. The Runtime then stops, and the Provider makes an export: one file with the database, the files and the settings, encrypted with a key that only the Customer's Owners get. With it the Customer can go on in a Runtime of their own.
>
> 5.2 The export can be downloaded for 30 days. Then, or earlier when an Owner says so, the Provider deletes the machine, its volume and the copies of it, the database, the files, the export, the keys, the names and the connections of the Runtime.
>
> 5.3 The Provider shows the Customer for each of them since when it is not there any more.
>
> 5.4 Kept until the Customer deletes its organisation: that there was a Runtime, who ordered and who ended it, its proof of deletion, and who of the Provider was invited to look inside and how often they did.
>
> 5.5 When the Customer deletes its organisation, everything of its Runtime is deleted after seven days, without an export.

| What the text says | Where the program does it |
| --- | --- |
| 5.1 and 5.2 | [Leave](../agents/hosted-runtime.md#leave). An Owner can take the leaving back within the 30 days |
| 5.3 | The proof on the page |
| 5.4 | The rows of [the data inventory](../privacy/data-inventory.md) that begin with `studio_hosted` |
| Backups | **There are none yet.** They come with [#2133](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2133), and with them the time after which the last one is gone. Until then the contract must not promise a backup |

Questions for the lawyer: do 30 days do for customers who have to keep records for years, or does the contract have to say that the export is what they keep? Does 5.4 need a time of its own?

## Before the first customer signs

- [ ] The owner has decided every `[TBD]` of this page, and the number of 1.1 is what `STUDIO_HOSTED_PROMISE` says.
- [ ] A lawyer has read the texts, for each region that is offered.
- [ ] The providers stand in the register of subprocessors, with an agreement on the processing of personal data with each of them.
- [ ] Two measuring places run, and one month was measured for a Runtime of our own.
- [ ] It is written down who looks after breaks at night, and who writes why they were.
