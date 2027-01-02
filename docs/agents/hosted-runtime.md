# A Runtime hosted by Nexgile

The usual way is a [Runtime in your own network](install.md). This page is about the second way: **a Runtime for real work that Nexgile runs for you**, with machines, a database, files and keys of its own, in a region that you
choose. It is for companies that have nobody who looks after servers. It is not the [trial](trial-runtime.md): a trial is for made-up data and ends after some days, and no setting makes a hosted Runtime out of it.

It is off. An installation of Nexgile offers it once its owner has done the steps of the [guide for operators](hosted-runtime-operators.md), and an organisation gets it with the switch `studio.gaps.hst`
([new parts](new-parts.md)). **It was tried with a made-up place and in a cluster of Kubernetes, with a real database, a real gateway and a real S3 service, on one computer. Nobody has run one on Fly.io or for a customer yet.**

## Who does what

| | Owner | Admin | Editor, Viewer |
| --- | --- | --- | --- |
| See where it is, how far it is, what stands in its way, its [uptime](#uptime), its breaks and what it takes of its [limits](#limits) | yes | yes | yes |
| Order one; change its size, whose key it uses, or renew the key | yes | | |
| Sign-in service, addresses that it may reach, own name, settings | yes | yes | |
| Say which address outside of Nexgile hears of a [break](#uptime) | yes | yes | |
| Give somebody of our [support](#support) a key, and end it | yes | | |
| Leave: get the export and its keys, let it go on, have it deleted | yes | | |

For what an Owner alone does, the sign-in is at most 15 minutes old. Everything stands in the [audit log](../cloud/audit-log.md) of the organisation under `studio.hosted`. An organisation has one at a time.

## Order one

You say five things: the region, the size, whose key encrypts, the first area with its time zone, and which group or which people administer it. **The region is chosen once.** Another one means another order.

Then these steps follow. Each goes on by itself after a stop at any place, and you can leave the page:

| Step | Who | What happens |
| --- | --- | --- |
| Order | you | A Runtime for the organisation is written down, and it has its address |
| Machine | Nexgile | A machine with a volume, and beside it a gateway that is its only way out |
| Database | Nexgile | A PostgreSQL in the same machine, with its files on the volume |
| Keys | Nexgile | A bucket with a key that opens this bucket alone, and the keys with which the Runtime encrypts |
| Sign-in | **you** | [Your sign-in service](#sign-in). Before that nobody comes in, also nobody of Nexgile |
| First administrator | **you** | The first person of the group, or of the people, who signs in |
| First release | **you** | [Sign a release](studio-releases.md) in Studio and activate it in the Console, as with every Runtime |

It connects with Studio by itself. The page **Runtimes** lists it beside your others.

Those who administer it are at first also its operators, so the same people install the first release. Name others for that in the [settings](#settings), under `operator`.

**Whose signature counts.** Until your first release works, the Runtime trusts the keys that your organisation has in Studio at that time. Afterwards Studio alone can add none: when you sign with a new key, two
administrators of the Runtime confirm it on [the page **Studio**](connect-studio.md#the-page-studio) of its Console. So nobody who gets into Studio can bring a release of their own into a Runtime that works.

## Sign-in

People come in through your own sign-in service (OpenID Connect) and through nothing else. Register an application there with the address that the page shows for it, and give its client, its secret and the name of
the claim that holds the groups. Your service has to be reachable from the internet by a name, not by a number such as `192.0.2.7`; its names are allowed as a way out by themselves. Who may do what is said by the groups in the [settings](#settings), as in [install.md](install.md).

**Email addresses** count when your service says that they are verified. Microsoft Entra ID never says it: with it, tick **Email addresses count although the service does not say that they are verified**. Otherwise somebody whom the settings name by their address, such as the first
administrator, gets no role, and nobody gets an email. Tick it only for a service in which nobody can choose their own address.

**When you take another sign-in service,** its people have other numbers there, and the Runtime cannot know whether they are the same. As soon as people can have come through the one before, the page asks for it, and nothing is changed before you have answered:

- **The same people as before.** For 90 days whoever comes is found by their email address once more, and keeps their roles, their conversations and what they may do. Everybody signs in once more. The card says until when.
- **Other people.** Everybody is new, and gets nothing of somebody who had the same address.

Write the groups of the new service into the [settings](#settings) before you change it, beside those of before. Who is not found again, and what else knows your sign-in service, stands in [change-sign-in.md](change-sign-in.md). Another application in the same Microsoft Entra, or the same
service with another client, asks nothing and changes nobody, when it gives people the same numbers.

**When everybody gets another email address too,** change the addresses first, at the service of before, and let everybody sign in once. The Runtime then has the new ones, and finds its people by them when the other service comes. On the same day
nobody would be found. Without another service there is nothing to do: whoever signs in has their new address here, and stays who they are. Write it into the [settings](#settings) where they name somebody by the one of before.

## Addresses

**Coming in.** The Runtime has an address of ours, such as `https://<20 letters and digits>.eu.hosted.example.com`. You can give it a name of your own:

1. Write the name, such as `agents.your-company.com`. The page shows where it has to lead.
2. Make a `CNAME` in your DNS that leads there. The page looks by itself, and **Look now** looks at once.
3. A certificate is made. When the state is **ready**, add the new address in your sign-in service, and press **Use it**. The old address goes on: pages lead to the new one, and programs that know the old one still work.

The certificate renews itself a month before it ends. If the name leads to another place by then, it cannot: the page says so and Owners and Admins get a mail. A name that somebody else leads to us belongs to whoever it leads to.

**Going out.** Everything is closed but what the page lists: Studio, the bucket, your sign-in service, and the addresses that you add, such as `erp.your-company.com` or `*.your-company.com` or `erp.your-company.com:8443`. A new one works after
some seconds and without a new start. A call to an address that is not on the list never leaves: the step tries again as its package says, and the run names the address as the reason. The page shows from which **fixed addresses** the Runtime comes, so that you can open your firewall for them.

A [model](models.md) is such an address too: add the one of its maker, such as `api.anthropic.com`, and set the model in the settings.

Not every kind of connection goes through this door: only HTTPS and HTTP do. A database, an SFTP server or a mail server that speaks its own language is not reached. For these, and for whatever stands behind your firewall without a door, ask
us for a **private line** (VPN or a private link of your cloud). It is a request with an answer of a person, and nothing on the page does it.

## Settings

The rest of the [settings file of a Runtime](runtime.md) is yours: areas and roles, models, mail, channels, limits. Nexgile sets the parts for the address, the database, the files, the keys and the sign-in, and refuses them in your part. A password or a key never
stands in the text: give it as a secret, and name it as `{ env: ERP_KEY }`. Nobody gets a value of it back.

What is wrong is said before anything changes, with its place. When the Runtime cannot begin with new settings, it goes on with those of before, your text stays there, and the page says what the reason was.

## Size

| Size | Made for about | Machine | Volume |
| --- | --- | --- | --- |
| Small | 50 people | 1 shared processor, 2 GB | 40 GB |
| Medium | 200 people | 2 shared processors, 4 GB | 40 GB |

Not all of the volume is for your data: a part stays free for a restore and an export. How much you can keep stands under [Limits](#limits).

Another size is another machine with the same volume. Whoever comes meanwhile waits for some seconds and is not refused. Runs that are under way go on where they were. In our test with a real database the pause was 6 seconds; it is made to stay under a minute.

## Limits

What a size takes at most, over all areas together:

| | Small | Medium | At the limit |
| --- | --- | --- | --- |
| Runs at a time | 25 | 100 | The next ones wait in line and begin by themselves as soon as others are over. None is lost |
| Storage: the database and the files | 20 GB | 35 GB | Nothing new begins and no file is taken in, and whoever tries reads why. What is at work goes on, and everything can be read and deleted |
| People who used it within 30 days | 50 | 200 | The next one cannot sign in and reads why. Whoever is among them can, and an administrator always can |
| Requests of programs in a minute | 600 | 2,400 | The next one gets the answer 429 with the seconds until it may come again (`Retry-After`) |

- A run that waits for a person, for a time or because somebody has stopped it takes no place meanwhile. When it goes on it does not wait for one, so for a moment there can be more at work than the limit. Runs of tests take none.
- Storage counts what is really kept. What was deleted counts no more as soon as the database can use its room again, mostly within some minutes. It is measured each minute for the database and at least each hour for the files.
- Requests of people in the Console do not count, and neither do those of the action workers: they belong to runs that are at work.
- The limits of the volume and of the bucket are higher than these, so that a restore and an export always have room.

## Uptime

How much of the time your Runtime is there is **measured from outside, from at least two places**, once in every minute. What an installation promises stands on the page of its state and in your contract, such as 99.9 % of each month.

**What a place does in each minute.** Through the address that your people use it asks for three things, and gives each of them three tries within half a minute:

1. the page of sign-in,
2. the health of the Runtime (`/health/ready`), which includes its database and its files,
3. a **small run**: a made-up agent in an area of its own (`nexgile-check`) does one step and saves it. It calls no model, reads nothing of yours, costs nothing and takes no place among your [runs](#limits). You can take its package out of that area. Then the first two count alone.

**How it counts:**

- A minute is **good** when at least one place got everything. It is **bad** when no place that was in order itself did. When nobody measured, it counts neither way.
- **Not counted** are three kinds of time: work that we announce **at least 72 hours before**, the first minutes after you change the size, and the time in which you have stopped it, for example because your key is away or you leave. The page shows them apart. Work that takes longer
  than announced counts from the first minute after its end.
- **Uptime of a month** = good minutes ÷ (good + bad minutes), cut after the second digit, not rounded. Months and days are those of UTC.
- A **break** begins with the first bad minute, and is over with the first of three good ones in a row. It stands on the page with its beginning, its end, how many minutes count, who saw it, why it was, and what was done.
  A place looks once in each minute. So a break can stand there up to a minute shorter or longer than it was.
- A place that was cut off itself sends what it saw later. Then everything is worked out anew, also a break that was none.

**Work it out yourself.** The page gives you the raw measurements of each month as a file. [`scripts/hosted-uptime.py`](../../scripts/hosted-uptime.py) makes the number out of it, needs nothing but Python, and shares no code with us:

```sh
python3 scripts/hosted-uptime.py measurements-2026-12.csv
```

Measurements, days and breaks are kept for 13 full months and the one of now.

**Who hears of a break:** all Owners and Admins, at its beginning and at its end, by mail and in Studio, within two minutes. An Owner or Admin can add **an address outside of Nexgile**, for the case that nobody reads the others: a mail address, an `https` address, or both. What we send to
the `https` address follows [Standard Webhooks](https://www.standardwebhooks.com/): the headers `webhook-id`, `webhook-timestamp` and `webhook-signature`, signed with a secret that you see once. The types are `runtime.break.began`, `runtime.break.ended`, `runtime.work.planned` and
`runtime.test`. It is tried for a day, until your address answers with 2xx.

## What we see

**Without an invitation of yours, nobody of Nexgile reads a run, a case, a file, a conversation or a value of yours.** What we do have is in this table, whole. A test of ours compares it with what the programs really send, and fails when one of them sends more.

| Where | What is in it |
| --- | --- |
| The log of the machine | `time`, `level` and `event`: a name of our own, such as `hosted_changed`. Of an error its kind (`error`), its `code` and the place in our code (`at`). When PostgreSQL ends, its word for that (`says`). Numbers: `status`, `ms`, `generation`, `tries`, `port`, `bytes`, and the `version` of the Runtime |
| What the machine says each minute | `version`, `generation`, `database`, `answers`, `signIn`, `connected`, `administratorAt`, `refused`, `exported` and `used`: whether its parts answer, when an administrator signed in first, what is wrong in the settings and at which place, the size of an export, and the [numbers of its use](#limits). `copies`: until when everything is copied, what waits, how large the last whole copy is and how many rows are in it. `lost`: whether there is something wrong with the database on its volume. `brought` and `tried`, of a machine that begins with a copy: how far it is, how many rows, runs and files it found, and the names of our own tables in which something is not the same. `takenOver`, after it began again: how many runs and conversations were open before and went on, and how many did not |
| The small run that shows whether it works | `check` (passed, failed or none) and `ms` |
| What you entered in Studio | The order, the names of the addresses, your sign-in service without its secret, the text of the settings, and the names of the secrets. The secrets themselves are [encrypted](#keys) |
| The way in | That somebody calls your address, from which IP address, how often and how large the answers are: as with every program behind a shared door. No path and no content is written down |

No name that you have given to an area, an agent or a package is in the log that leaves the machine, no id of a run or a person, and no text. The whole log stays on the volume, for [the support that you let in](#support).

What your Runtime tells **Studio** is another thing, and you decide about it there: [what Studio hears](connect-studio.md).

This is a rule of our programs. Whoever runs the machines could get at a volume or at the memory of a machine with the means of the place where they stand, as at every provider. That nobody does it is what the contract binds us and our people to, and with [your own key](#keys) you can take the volume out of our reach.

## Backups and restore

The page has a card **Backups and restore**, and **All backups, restores and updates** shows each one of them.

| What | How long |
| --- | --- |
| Back to each moment, to the minute | The last 7 days |
| Back to one moment of each day | The last 35 days |
| Files, with what was in them before | As long as a backup that needs them |
| What can be lost when the disk breaks | What came in the last minutes before, five at most |

- **They are made by themselves,** from the first minute on. Each change goes to a second place in the same region, and once a day a whole backup. Everything is encrypted before it leaves the machine, and the keys lie in neither of the two places.
- **Your Runtime cannot delete them.** Its login of the second place writes and reads, and nothing else. We delete what is older than its time, and everything at the [end](#leave).
- **Each month one is tried.** A machine beside yours, without a way out, begins with the newest backup. It compares the number of rows in every table, proves the record of every area, and does a small run. The card says when it was and what came out. When it did not work, we get a message, and it is tried again the next day.
- **When the disk is lost, it comes back by itself:** a new disk, the newest backup, and every change since. Your Owners and Admins get a message with the moment until when everything is there.

### Back to a moment

This is for a mistake inside, such as a release that wrote nonsense into many cases:

1. **An Owner asks for it,** with the moment and a reason: **Restore …**
2. **Somebody else says yes,** another Owner or an Admin, within 24 hours. Without a second person there is no restore.
3. **A copy of that moment is made beside the Runtime,** which works on meanwhile. Count on some minutes, and about ten more for each 10 GB.
4. **You look at it** for up to three days, at an address of its own and with your usual sign-in. It sends nothing: no mail, no message, no action. No agent works in it, and nothing can be changed in it.
5. **An Owner decides:** **Put it in place …**, or **Throw it away**. In its place, everybody signs in again, and what came after that moment is gone from the Runtime. We keep the disk of before for 7 days: tell us when it was the wrong decision.

**What agents did outside after that moment stays done:** a mail is sent, an invoice is booked. The Runtime knows nothing of it any more, and might do it once more. So it lists these actions in the Console, and every action waits until an operator of the area has [compared the systems](restore.md).

A **legal hold** keeps a case in the Runtime for as long as it is set, and with it in every new backup. It does not keep an old backup longer than 35 days.

### Another region

Your data stays in the region that you chose, also when all of it is away. We bring your Runtime up in another one only when you tell us to, from the second place. Count on half a day, plus about ten minutes for each 10 GB.

## Updates

The card **Updates** shows your version, the newest one, and when it comes.

- **You choose the hour,** with its day of the week and your time zone. An Owner or an Admin does. When the clocks change, it stays the same hour of your clock.
- **You hear of it at least 72 hours before,** by mail and in Studio. An Owner can also say **Now**.
- **A version that closes a security hole does not wait for your hour.** It comes 4 hours after you hear of it.
- **It is tried first,** beside your Runtime, with a copy of your data and without a way out. When it does not work there, your Runtime keeps its version. You read that nothing was changed, and we look why.
- **Then it takes the place of the old one.** Whoever works at that moment waits for some seconds. Runs, conversations and open questions to people go on where they were, and the page counts them.
- **When much data has to be changed,** it takes longer. Then the page tells you before how many minutes your Runtime is away, and you hear of it once more 72 hours before.

## Move to an own Runtime

You can take everything along at any time, and go on with a Runtime that you run yourselves. **Move to an own Runtime** at the top of the page leads through it. Try it with a first file as often as you like, because your hosted Runtime works on meanwhile.

1. **An Owner makes the file** and downloads it. It holds the database, the files, the releases and the settings. It is there for 7 days, and a new one takes its place.
2. **The Owner downloads the keys** too. They open what is encrypted in the file, so keep them in another place than the file.
3. **Install a Runtime** of the same version or a newer one, with an empty database: [install.md](install.md). The file has a text `README.txt` with each command: bring the database in, put the files into their place, name the keys.
4. **Enter the new address in your sign-in service,** and sign in.
5. **Let an operator of each area compare the systems.** Until then every action waits, as after each [restore](restore.md). Then open work goes on.
6. **Let the hosted one end:** [Leave](#leave). What happened there after your first file is not in it. So for the real move stop it first, and take its last file.
7. **Connect the new one with Studio by a new code,** on its page **Studio** or with [`studio pair`](connect-studio.md#pair-a-runtime). The connection of the hosted one ends with it, and until then your own Runtime gets nothing new from Studio. Its work goes on.

## Support

Sometimes we can only help when we see more. Then **you** open a door, for one person, with a reason, for one to eight hours:

1. **An Owner asks for it** in Studio, under **Runtimes → Hosted → Help from us**: for whom of our support, why, for how long, and whether with texts. A door without texts shows how the machine is, how many runs of which state there were within a day, and the log. One with texts names its areas.
2. **An administrator of the Runtime says yes** in its Console, under **Help from Nexgile**. Until then nobody sees anything. The yes counts for the area of that administrator. In a door with texts, each area that it names has to say yes for itself.
3. **The person of the support looks.** With texts they see what an operator of the area sees: runs with their steps and values, and conversations only where the area lets its operators read those of others (`conversations.textsFor`). What the area hides stays hidden. Files are never given out, and nothing can be changed.
4. **Each look stands in the record** of the area before its answer goes out, with the person, the time and what it was, and in the audit log of your organisation. The Console and Studio show them, and an auditor finds them in the [evidence](rules-for-laws.md) of the area.
5. **It closes by itself** when its hours are over. You can end it at any moment: an Owner in Studio, or any administrator of an area that it is about. A door that is closed never opens again.

The Runtime counts the time and keeps the list itself, on its volume. So a door closes also when Studio is away, and nothing that Studio says makes one longer or wider. While the Runtime does not run, an open door shows the state of the machine and the log. Such a look is written into the record as soon as it runs again.

## Keys

Every secret of the Runtime, and what it encrypts in its database, is encrypted with keys that nobody else has. You choose what encrypts these keys:

- **Our key:** the key of your organisation at Nexgile ([secrets and keys](../cloud/secrets-and-keys.md)).
- **Your own key, in your cloud:** AWS KMS, Google Cloud KMS, Azure Key Vault or OCI Vault. The page names our login in that cloud: you let it encrypt and decrypt with your key, and can take that back at any time. **Then the Runtime stops:** ten minutes after your cloud says that
  we may not use the key any more, and one hour after it does not answer at all. Nothing is deleted, and it goes on when the key is back.

**Renew** makes a new key for what is new. What is there already stays readable with the keys of before.

## What lies where

Everything that holds data of yours lies in the region that you chose: the machine, its volume, the database, the files, the exports, the logs and the copies, which lie in a second place of the same region. The program of the platform does not start when one of these places is not named as a part of that region. These
services are used beside it, and the page lists them too:

| Service | Where | What it gets |
| --- | --- | --- |
| Studio and your account at Nexgile | where your organisation's Studio is | Names of agents, numbers of runs, and what you send there. No case and no document of a run ([what Studio hears](connect-studio.md)) |
| The authority of certificates (Let's Encrypt), for an own name only | USA | The name, such as `agents.your-company.com` |
| Your sign-in service | where yours is | Who signs in, as with every program of yours |
| The models that you set | where their maker is | What your agents send to them |
| Your own key, when you chose it | in your cloud | The wrapped key, and no data |

For the contract, in one sentence: "The Runtime of the customer, with its database, files, exports, backups and logs, is operated in the region named in the order; outside of it only the services of the list above are used, each for the purpose named there."

## Leave

1. An Owner opens **Move to an own Runtime** and chooses **Stop it and make the file**. The work stops, and a last file is made with the database, the files and your settings. The people of the Runtime see a page that says so.
2. An Owner downloads the file, and the keys that open what is encrypted in it. The file says inside how it gets into a [Runtime of your own](#move-to-an-own-runtime).
3. After 30 days everything is deleted by itself, or earlier when an Owner says so. Until then an Owner can also let it go on.
4. The page then shows the **proof**: the machine, the volume, its copies, the database, the files, the keys, the names and the connection, each with the time since when it is not there.

When the organisation itself is deleted, its Runtime stands still for the seven days in which the organisation may come back. After them everything of it is deleted, without an export: take it first.

## When something stands in its way

| The page says | What it means |
| --- | --- |
| Your sign-in service does not answer | Nobody new can sign in. Whoever is signed in works on |
| The settings were refused | It works with those of before. The reasons stand beside your text |
| Your key cannot be used | It stops soon, or has stopped. See [keys](#keys) |
| The name does not lead here, or its certificate was not renewed | Look at the entry in your DNS |
| It takes longer than it should, or something on our side | It is tried again by itself. There is nothing that you have to do |

It needs Studio for no run: when Studio is away, the Runtime goes on, and the doors remember which one is where until Studio is back.

## What is not built here

- A second region that takes over by itself. [A restore into another region](#another-region) is work of ours, and begins when you say so.
- A private line: it is a request.
