# A Runtime hosted by Nexgile

The usual way is a [Runtime in your own network](install.md). This page is about the second way: **a Runtime for real work that Nexgile runs for you**, with machines, a database, files and keys of its own, in a region that you
choose. It is for companies that have nobody who looks after servers. It is not the [trial](trial-runtime.md): a trial is for made-up data and ends after some days, and no setting makes a hosted Runtime out of it.

It is off. An installation of Nexgile offers it once its owner has done the steps of the [guide for operators](hosted-runtime-operators.md), and an organisation gets it with the switch `studio.gaps.hst`
([new parts](new-parts.md)). **It was tried with a made-up place and in a cluster of Kubernetes, with a real database, a real gateway and a real S3 service, on one computer. Nobody has run one on Fly.io or for a customer yet.**

## Who does what

| | Owner | Admin | Editor, Viewer |
| --- | --- | --- | --- |
| See where it is, how far it is and what stands in its way | yes | yes | yes |
| Order one; change its size, whose key it uses, or renew the key | yes | | |
| Sign-in service, addresses that it may reach, own name, settings | yes | yes | |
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
the claim that holds the groups. Your service has to be reachable from the internet; its names are allowed as a way out by themselves. Who may do what is said by the groups in the [settings](#settings), as in [install.md](install.md).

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

## Keys

Every secret of the Runtime, and what it encrypts in its database, is encrypted with keys that nobody else has. You choose what encrypts these keys:

- **Our key:** the key of your organisation at Nexgile ([secrets and keys](../cloud/secrets-and-keys.md)).
- **Your own key, in your cloud:** AWS KMS, Google Cloud KMS, Azure Key Vault or OCI Vault. The page names our login in that cloud: you let it encrypt and decrypt with your key, and can take that back at any time. **Then the Runtime stops:** ten minutes after your cloud says that
  we may not use the key any more, and one hour after it does not answer at all. Nothing is deleted, and it goes on when the key is back.

**Renew** makes a new key for what is new. What is there already stays readable with the keys of before.

## What lies where

Everything that holds data of yours lies in the region that you chose: the machine, its volume, the database, the files, the exports and the logs. The program of the platform does not start when one of these places is not named as a part of that region. These
services are used beside it, and the page lists them too:

| Service | Where | What it gets |
| --- | --- | --- |
| Studio and your account at Nexgile | where your organisation's Studio is | Names of agents, numbers of runs, and what you send there. No case and no document of a run ([what Studio hears](connect-studio.md)) |
| The authority of certificates (Let's Encrypt), for an own name only | USA | The name, such as `agents.your-company.com` |
| Your sign-in service | where yours is | Who signs in, as with every program of yours |
| The models that you set | where their maker is | What your agents send to them |
| Your own key, when you chose it | in your cloud | The wrapped key, and no data |

For the contract, in one sentence: "The Runtime of the customer, with its database, files, exports and logs, is operated in the region named in the order; outside of it only the services of the list above are used, each for the purpose named there."

## Leave

1. **Move to an own Runtime** or **Leave** stops the work and makes an export: one file with the database, the files and your settings. The people of the Runtime see a page that says so.
2. An Owner downloads the file, and the keys that open what is encrypted in it. The file says inside how it gets into a [Runtime of your own](install.md).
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

- Backups, a restore and updates without a break: [#2133](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2133).
- A promise how much of the time it is there, limits of use, and help with a key of the customer: [#2134](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2134).
- A private line: it is a request.
