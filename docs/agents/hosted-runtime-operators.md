# Run Runtimes for customers

This page is for whoever runs an installation of Nexgile and offers [Runtimes for real work](hosted-runtime.md) to its organisations. The [trials](trial-runtime-operators.md) are another thing: other settings, other machines, another image.

**It is built and tested, and switched on nowhere.** Three things must all be there: at least one region in the settings, `STUDIO_HOSTED_REAL` with the organisations that may order, and the switch `studio.gaps.hst` for these.

What was tried: every step with a made-up place, with the made-up Machines API of Fly.io, and with the real image in a cluster of Kubernetes, the real gateway, a real PostgreSQL, a real S3 service and the test server of Let's Encrypt, all of it on one computer. **Nobody has run one on Fly.io or on a cluster of
a customer yet.** Do the [first one](#the-first-one) for an organisation of your own.

## Before you begin

These are decisions that no setting makes for you:

- **A contract**, with the region, the [services outside of it](hosted-runtime.md#what-lies-where), what happens at the end, and an agreement on the processing of personal data. This is real data of real people.
- **Who looks after it at night.** The platform makes, repairs and ends the machines by itself. It cannot repair a place that is away.
- **A domain of its own** for the addresses, such as `hosted-example.com`, and not a part of the platform's domain. What customers build runs in the pages below it, and must never be able to set or read a cookie of the platform, which does not start with an address on its own domain. Put the domain on the
  [Public Suffix List](https://publicsuffix.org/), one entry for each region (`eu.hosted-example.com`), so that browsers keep the Runtimes of two customers apart as well.
- **An app, or a namespace, of its own for each region.** The platform refuses the place of the workspaces, of the trials and of another region, because each of them removes the machines that it does not know.

## What one costs

On Fly.io, with its [prices](https://fly.io/docs/about/pricing/) as read in October 2026, for each month without a pause:

| | Small | Medium |
| --- | --- | --- |
| Machine (1 processor and 2 GB; 2 and 4 GB) | about 13 US dollars | about 25 |
| Volume of 40 GB | 6 | 6 |
| Gateway, its only way out (256 MB) | 2 | 2 |
| Bucket, by what lies in it | from 0 | from 0 |

A fixed address for the way out costs about 4 US dollars a month for each app and region, for all customers together. Prices change: look before you calculate.

## The steps

1. **Build the image** and push it to the registry of the place. The commands are at the top of [`infra/hosted/Dockerfile`](../../infra/hosted/Dockerfile): first the image of the Runtime, then the file of the gateway, then the image itself. Test it before
   you push it:

   ```sh
   NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_HOSTED=<image> bun test ./infra/tests/hosted-image.test.ts
   ```

2. **Make a place in each region.** On Fly.io two apps with their network policies, a certificate authority and two tokens, as for the workspaces ([fly.md](../cloud/fly.md#setting-it-up)), on the same private network as the platform. On Kubernetes a
   cluster in the region, and in it a namespace of its own: [`infra/hosted/kubernetes/place.yaml`](../../infra/hosted/kubernetes/place.yaml) makes it, with the rules of its network. The rights of the platform in it,
   the class of the volumes, the class of the machines and the admission rules are those of the workspaces: [runner-hosting.md](../cloud/runner-hosting.md) says them.
3. **Fixed addresses for the way out.** On Fly.io allocate a [static egress IP](https://fly.io/docs/networking/egress-ips/) for the app of the gateways. On Kubernetes give the nodes of the gateways a NAT gateway with a fixed address. Write them into
   `STUDIO_HOSTED_<REGION>_GOES_OUT_FROM`: customers open their firewall for them, so they must not change without a word.
4. **A service in the region that speaks S3,** with the actions of IAM to make a user and a key: AWS S3 with IAM does, and so do others that offer both. Make a key that may only do these things:
   `s3:CreateBucket`, `s3:DeleteBucket`, `s3:ListBucket`, `s3:GetObject`, `s3:PutObject`, `s3:DeleteObject`, and the actions for users and their keys and policies on names that begin with `nexgile-hosted-`. Each Runtime gets a bucket, a user and a key that opens this
   bucket alone. The machines never see the key of the platform.
   Then **a [second place](#the-second-place) for the copies**: another service, or another region of the same one, inside the same region of your customers, with a key of its own and the same rights on names that begin with `nexgile-copies-`.
5. **Point the addresses at the platform.** For each region a DNS entry `*.<address of the region>` and a certificate for the same. Whatever stands before the platform:
   - passes the header `Host` on as it came. The platform knows a Runtime by it.
   - sends `X-Nexgile-Edge-Secret` with these requests too, where [`PLATFORM_EDGE_SECRET`](../cloud/platform-api.md) is set.
   - keeps no answer, passes WebSockets on, and does not cut off a connection that stays open.
6. **Own names of customers**, when you want to offer them. The platform gets their certificates by itself (RFC 8555, the proof over HTTP), and shows them at a port of its own:
   - Whatever stands before the platform hands the connections of port 443 at a second address on as they come, without opening them, to `STUDIO_HOSTED_CERTIFICATES_PORT`. The address below which the Runtimes have theirs must lead to this second address, or have it as well,
     because customers point their names at it.
   - Port 80 of the same address goes to the usual port of the platform. The authority asks there for `/.well-known/acme-challenge/`.
   - Let it say who the person is by the PROXY protocol (version 1 or 2; on Fly.io the handler `proxy_proto`), and set `STUDIO_HOSTED_CERTIFICATES_PROXY_PROTOCOL=1`. Without it everybody comes from one address, and the limit for strangers counts them together.
   - Read the [limits](https://letsencrypt.org/docs/rate-limits/) of the authority. They are far above what customers need, and a test against its staging directory does not count.
7. **Set the variables** below, for every process of the platform: those that answer requests hold the doors, and those with `worker` in `PLATFORM_ROLE` make the machines. The program does not start with a wrong one, and says which.
8. **Do the [first one](#the-first-one)**, then offer it to one organisation after the other:

   ```sh
   bun run admin flags set studio.gaps.hst --enabled true --allow-org <slug> --reason "<text>" --operator <email>
   ```

## The settings

For all regions:

| Variable | Usual | What it is |
| --- | --- | --- |
| `STUDIO_HOSTED_REAL` | `off` | Who may order: `off`, `all`, or the short names of organisations with commas between them. Each of them also needs the switch. With `off` and regions, nobody orders, and the Runtimes that are there go on |
| `STUDIO_HOSTED_REGIONS` | needed | The regions to choose from: `eu,us`. Small letters and digits |
| `STUDIO_HOSTED_IMAGE` | needed | The image of step 1, by its digest (`…@sha256:<64 hex>`). A new one is for new orders. Those that are there [are brought to it](#a-new-version) in the hours that each customer chose |
| `STUDIO_HOSTED_IMAGE_VERSION` | needed | The version of the Runtime in that image, such as `1.8.3`. Customers read it on their page and in the notice |
| `STUDIO_HOSTED_IMAGE_SECURITY` | `0` | `1`: this image closes a hole, and comes 4 hours after its notice. Set it back to `0` with the next image |
| `STUDIO_HOSTED_DOORS` | every region | The regions whose addresses this process answers. With processes of the platform in each region, each one names its own |
| `STUDIO_HOSTED_CERTIFICATES` | `none` | `usual` for Let's Encrypt, or the `https` address of another directory (RFC 8555). `none`: customers have no own names |
| `STUDIO_HOSTED_CERTIFICATES_CONTACT` | nobody | Whom the authority writes to |
| `STUDIO_HOSTED_CERTIFICATES_PORT`, `STUDIO_HOSTED_CERTIFICATES_HOST` | `8443`, `0.0.0.0` | Where the platform shows these certificates |
| `STUDIO_HOSTED_CERTIFICATES_PROXY_PROTOCOL` | `0` | `1`: what stands before that port says who the person is, and nothing comes in without it |
| `STUDIO_HOSTED_CERTIFICATES_AUTHORITY_FILE` | unset | Only for tests: the certificate of a made-up authority |
| `STUDIO_HOSTED_OWN_KEYS` | `none` | Where a customer's own key may be: `aws-kms`, `gcp-kms`, `azure-key-vault`, `oci-vault`. The platform needs a login at each, as for [its own key](../cloud/secrets-and-keys.md) |
| `STUDIO_HOSTED_OWN_KEYS_AWS_KMS_LOGIN`, `…_GCP_KMS_LOGIN`, `…_AZURE_KEY_VAULT_LOGIN`, `…_OCI_VAULT_LOGIN` | unset | For each service of the line above, the name of that login, such as the ARN of its role or the address of its service account. The page shows it, and the customer lets it use their key |
| `STUDIO_HOSTED_OWN_KEYS_ADDRESS` | unset | Only for tests: a made-up service of keys |

To [measure from outside](#measure-from-two-places), and for the people of yours who look after it:

| Variable | Usual | What it is |
| --- | --- | --- |
| `STUDIO_HOSTED_PLACES` | none | The places that measure, two to eight: `fra,par`. Without them nothing is measured, and the page of the state says so |
| `STUDIO_HOSTED_PLACE_FRA_NAME` | needed | The place as people say it: `Frankfurt`. For each one, with its short name in capital letters |
| `STUDIO_HOSTED_PLACE_FRA_KEY` (or `…_KEY_FILE`) | needed | Its key: at least 32 letters, digits, `-` and `_`, such as `openssl rand -hex 32`. Each place has its own |
| `STUDIO_HOSTED_PROMISE` | none | The uptime that you promise for each month, in percent: `99.9`. It stands on the page of every customer, so it is what the contract says |
| `STUDIO_HOSTED_OPERATORS` | nobody | Addresses of the accounts, with commas between them, that see all hosted Runtimes with their breaks, write what a break was, and announce work |
| `STUDIO_HOSTED_SUPPORT` | nobody | Addresses of the accounts for whom a customer may [open a door](#support) |

For each region, with its name in capital letters in place of `EU`:

| Variable | Usual | What it is |
| --- | --- | --- |
| `STUDIO_HOSTED_EU_NAME` | needed | The region as people say it: `EU, Frankfurt` |
| `STUDIO_HOSTED_EU_ADDRESS` | needed | Below which address each Runtime has its own: `https://eu.hosted-example.com` |
| `STUDIO_HOSTED_EU_PROVIDER` | needed | `fly-machines` or `kubernetes`. `made-up` runs them as programs of this computer, for development and tests only |
| `STUDIO_HOSTED_EU_RUNNER_…` | as `RUNNER_…` | The settings of the place. Each variable `RUNNER_…` of [platform-api.md](../cloud/platform-api.md) counts here with `STUDIO_HOSTED_EU_` before it, such as `STUDIO_HOSTED_EU_RUNNER_FLY_APP`. Those of the workspaces do not count |
| `STUDIO_HOSTED_EU_WITHIN` | the name itself | Which names of regions at the places belong to this region: `fra,eu-central-1` |
| `STUDIO_HOSTED_EU_MACHINES_REGION` | needed with `kubernetes` | In which region the cluster is. A cluster does not say it. On Fly.io it is `…_RUNNER_FLY_REGION` |
| `STUDIO_HOSTED_EU_LOGS_REGION` | needed | In which region the logs of the machines are kept |
| `STUDIO_HOSTED_EU_BUCKETS_ADDRESS`, `…_BUCKETS_REGION` | needed | The service of step 4, and its region |
| `STUDIO_HOSTED_EU_BUCKETS_USERS_ADDRESS` | as the address | Where it makes users, when that is another address (`https://iam.amazonaws.com` at AWS) |
| `STUDIO_HOSTED_EU_BUCKETS_KEY_ID`, `…_BUCKETS_KEY` (or `…_KEY_FILE`) | needed | The key of step 4. Never logged, and never sent to a machine |
| `STUDIO_HOSTED_EU_COPIES_ADDRESS`, `…_COPIES_REGION` | needed | The [second place](#the-second-place), for the copies. It may not be the one of the files |
| `STUDIO_HOSTED_EU_COPIES_USERS_ADDRESS` | as the address | As for the files |
| `STUDIO_HOSTED_EU_COPIES_KEY_ID`, `…_COPIES_KEY` (or `…_KEY_FILE`) | needed | Its key. Take another one than for the files |
| `STUDIO_HOSTED_EU_GOES_OUT_FROM` | none | The fixed addresses of step 3, with commas between them |
| `STUDIO_HOSTED_EU_MOST` | `100` | How many there are at once |
| `STUDIO_HOSTED_EU_DATABASE` (or `…_FILE`), `STUDIO_HOSTED_EU_REACHES` | unset | Only with `made-up`: an administrator's address of a PostgreSQL on this computer, and what on this computer the machines may reach |
| `STUDIO_HOSTED_EU_POSTGRES`, `STUDIO_HOSTED_EU_COPIES_FOLDER` | unset | Only with `made-up`, and instead of `…_DATABASE`: the folder with the programs of PostgreSQL, so that each machine has one of its own and can be copied, and the folder for the copies |

**The program does not start when a store has no region, or one that is not a part of it.** Machine, volume, database, files, exports, copies and logs each name theirs. Whoever adds a store adds it to `STUDIO_HOSTED_STORES`, and a test fails until its region is a setting.

### An example with a region in the EU and one in the US

```sh
STUDIO_HOSTED_REAL=acme
STUDIO_HOSTED_REGIONS=eu,us
STUDIO_HOSTED_IMAGE=registry.fly.io/<app>@sha256:<64 hex>
STUDIO_HOSTED_IMAGE_VERSION=1.8.3
STUDIO_HOSTED_CERTIFICATES=usual

STUDIO_HOSTED_EU_NAME=EU, Frankfurt
STUDIO_HOSTED_EU_ADDRESS=https://eu.hosted-example.com
STUDIO_HOSTED_EU_PROVIDER=fly-machines
STUDIO_HOSTED_EU_RUNNER_FLY_REGION=fra
STUDIO_HOSTED_EU_WITHIN=fra,eu-central-1,eu-west-1
STUDIO_HOSTED_EU_BUCKETS_ADDRESS=https://s3.eu-central-1.amazonaws.com
STUDIO_HOSTED_EU_BUCKETS_REGION=eu-central-1
STUDIO_HOSTED_EU_COPIES_ADDRESS=https://s3.eu-west-1.amazonaws.com
STUDIO_HOSTED_EU_COPIES_REGION=eu-west-1
STUDIO_HOSTED_EU_LOGS_REGION=fra

STUDIO_HOSTED_US_NAME=USA, Virginia
STUDIO_HOSTED_US_ADDRESS=https://us.hosted-example.com
STUDIO_HOSTED_US_PROVIDER=kubernetes
STUDIO_HOSTED_US_MACHINES_REGION=us-east-1
STUDIO_HOSTED_US_WITHIN=us-east-1,us-east-2
STUDIO_HOSTED_US_BUCKETS_ADDRESS=https://s3.us-east-1.amazonaws.com
STUDIO_HOSTED_US_BUCKETS_REGION=us-east-1
STUDIO_HOSTED_US_COPIES_ADDRESS=https://s3.us-east-2.amazonaws.com
STUDIO_HOSTED_US_COPIES_REGION=us-east-2
STUDIO_HOSTED_US_LOGS_REGION=us-east-1
```

Each region also needs its `…_RUNNER_…`, `…_BUCKETS_KEY_ID`, `…_BUCKETS_KEY`, `…_COPIES_KEY_ID`, `…_COPIES_KEY` and `…_GOES_OUT_FROM`.

## How it works

- **One machine for each customer,** with the Runtime and its PostgreSQL, and a gateway beside it. The machine gets no name, no password and no key when it starts, but one key for its door. The platform then tells it over that door what it shall be, and again after each change.
- **The machine reaches its gateway and nothing else,** not even the inside of the platform, as the runner of a workspace does. The gateway opens the addresses of the customer's list, never a private address, and asks the platform for the list again every few seconds.
- **Every request goes through the door of the platform.** It knows the Runtime by its name, adds the key of the door, and waits up to a minute when the machine is being changed. A machine answers nobody without that key.
- **What is written down of it:** the keys and secrets are encrypted with the organisation's key, or with the customer's own on top. No address, log or error message holds one. Nobody of Nexgile can sign in to a Runtime:
  the way for help is a [key that the customer gives](#support) for some hours.
- **A step that fails is tried again,** after 1 second and then more and more rarely, up to every 5 minutes. A machine that does not answer three times gets a new one with the same volume.

## The second place

What a customer reads about it is in [their guide](hosted-runtime.md#backups-and-restore). This is what happens on your side:

- **The machine copies itself.** Every change in its database goes to the second place within a minute, and once a day a whole copy. Each file goes there as soon as it is written. Everything is encrypted before it leaves the machine, with keys that stand in neither of the two places:
  the platform keeps them, encrypted with the organisation's key or with the customer's own.
- **The machine cannot delete a copy.** Its key writes and reads. Only the platform deletes: what is older than 35 days, the changes of each moment after 7 days, and everything at the end of a contract. So whoever breaks into a Runtime does not reach its copies.
- **Each month the platform tries one.** A machine beside the Runtime, without a way out, begins with the newest copy, counts the rows of every table, proves the record, and does a small run. The page shows the result. It takes the room of one more Runtime for some minutes, and at most four are tried at once in each region.
- **A volume that is lost** comes back by itself: a new volume, the newest copy, and every change since. When that copy is broken, the one before is taken. Everybody is told until when it goes.
- **What it costs:** about as much as the database and the files take, and once more what changes in 35 days. You also pay for the machines beside, some minutes or the three days in which a customer looks at a copy.

**You hear of it by mail** at each address of `STUDIO_HOSTED_OPERATORS` when nothing was copied for half an hour, when no whole copy could be made three times, when a copy failed its trial, when a volume was lost, and when a new version was refused.

**When the whole region is away,** nothing goes to another one by itself, because the customer chose where the data lies. Agree on it with the customer first. Then make the new region ready with the steps above, copy the bucket of the second place there,
and bring the Runtime back from it as one of the customer's own ([restore.md](restore.md)). Count on half a day, most of it for the place, plus about ten minutes for each 10 GB.

## A new version

1. Build the image, test it, and push it ([step 1](#the-steps)).
2. Set `STUDIO_HOSTED_IMAGE` and `STUDIO_HOSTED_IMAGE_VERSION`, and start the platform again. Does it close a hole, also `STUDIO_HOSTED_IMAGE_SECURITY=1`.

The rest happens by itself, for each Runtime in the hours that its customer chose:

- **People hear of it 72 hours before**, or 4 hours before when it closes a hole. An Owner can say "Now".
- **It is tried beside the Runtime first,** with a copy of its data: the tables are changed, the record is proved, and a small run has to work. When it does not, the Runtime stays with its version, the customer hears that nothing changed, and you hear why. The same image is not tried there again: push a repaired one.
- **Then it takes the place of the old one.** Whoever comes waits some seconds and is not refused. Open runs and conversations go on. When it does not answer within five minutes, the version of before comes back by itself.
- **When its tables take longer than 40 seconds,** it is announced once more as planned work, with the time that it took beside.

A version may skip others: the tables go through each step in between. Keep the images of the versions that still run somewhere, because a Runtime that has to begin again begins with its own. `/hosted-runtimes` shows which version each one has.

## Measure from two places

How the minutes count is in the [guide for customers](hosted-runtime.md#uptime). This is what the platform needs for it:

- **At least two places**, at two providers or in two regions, and none of them where the Runtimes are. Each runs a small program that asks the platform which addresses there are, looks at each one in every minute, and sends what it saw. It needs no database and no port of its own.
- **It asks and sends with its key** at `/api/studio-hosted/places` of the platform. The key opens a list of addresses without a name of a customer, and the small run of a Runtime. It opens nothing else, and no Runtime ever sees it. To change it, set the new one here and at the place:
  meanwhile the place keeps what it saw.
- **A place that is cut off itself says so.** It looks at addresses of others too. When it does not reach these either, its minute counts for nothing.
- **A clock that is wrong** by more than five seconds stops the program: it says `measure_clock_wrong` in its log and writes nothing down.
- **What was measured cannot be changed by hand.** Everything is worked out anew from the raw measurements each time, and a customer can do the same.

The program is one file, [`infra/hosted/measure/measure.ts`](../../infra/hosted/measure/measure.ts). Build its image and start it at each place:

```sh
docker build -t nexgile/hosted-measure infra/hosted/measure
docker run -d --name nexgile-measure --restart unless-stopped -v nexgile-measure:/var/lib/nexgile-measure -v /etc/nexgile-measure/key:/run/secrets/key:ro \
  -e NEXGILE_MEASURE_PLATFORM=https://<address of the platform> -e NEXGILE_MEASURE_KEY_FILE=/run/secrets/key \
  -e NEXGILE_MEASURE_OTHERS=https://<one of others>/,https://<another one>/ nexgile/hosted-measure
docker run --rm -v /etc/nexgile-measure/key:/run/secrets/key:ro -e … nexgile/hosted-measure check
```

| Setting of the program | What it is |
| --- | --- |
| `NEXGILE_MEASURE_PLATFORM` | The address of the platform |
| `NEXGILE_MEASURE_KEY` or `NEXGILE_MEASURE_KEY_FILE` | The key of this place. It runs as the user 10001, who has to be able to read the file |
| `NEXGILE_MEASURE_OTHERS` | Two or more addresses that do not belong to you and that are always there. It asks them only in a minute in which a Runtime did not answer. Ask their owners, or use a service that is made for it |
| `NEXGILE_MEASURE_STATE` | Where it keeps what is not sent yet, for three days: `/var/lib/nexgile-measure`. Give it a volume, so that a restart loses nothing |

`check` asks the platform and the others once and says what is wrong. Its log has a line only when something changes: `measure_platform_away`, `measure_cut_off`, `measure_clock_wrong`, `measure_not_sent`.

When a place says nothing for ten minutes, the page of the operators shows since when. With one place left everything goes on, but then a fault of its net alone decides, so repair it soon.

## Breaks and planned work

The accounts of `STUDIO_HOSTED_OPERATORS` have a page of their own, `/hosted-runtimes`: every hosted Runtime with the name of its organisation, how it is now, its uptime of the month, and what it takes of its limits. Nothing in it is from inside a Runtime. The people of a customer do not find this page.

- **After each break, write what it was** and what you did so that it does not happen again. The customer reads it under the break, and until then that nothing is written yet. Nobody reminds you.
- **Announce work at least 72 hours before.** The page takes nothing that begins earlier. Owners and Admins hear of it at once, and see it on their page. Work that takes longer than announced counts from its end on. You can take it back until it begins. Then it is gone from their page, but no message says so.

## Support

Nobody of yours sees what is in a hosted Runtime. The machine tells the platform how it is, its version, the kinds of its problems and numbers. When a customer needs somebody who looks inside, an Owner asks for it in Studio, for one address of `STUDIO_HOSTED_SUPPORT` and for some hours, and an
administrator of the Runtime says yes there.

The person of the support opens `/hosted-runtimes` too, and finds the keys that they were given, how long each one still opens, and what they may look at with it. They need an account at the installation, and must have signed in once. Every look is in the record of the customer, also one that found nothing.

What you promise of all this in a contract is your decision: there are [drafts](../legal/hosted-runtime-contract.md) for a lawyer.

## Try it on a cluster of your computer

It takes about twenty minutes, and needs Docker, [kind](https://kind.sigs.k8s.io), a PostgreSQL and a service with buckets that can make users (the one of `infra/compose.yaml` does).

```sh
kind create cluster --name hosted --config infra/hosted/kubernetes/kind/cluster.yaml --wait 180s
bun infra/hosted/kubernetes/kind/prepare.ts hosted <the image of step 1>
```

The second line makes the place ready, with names and certificates of its own, and prints the command of the test. The test orders a Runtime, signs in, installs a release, lets it book at a system on an allowed address, changes the size while a run waits, and ends it. In between it breaks the database on purpose and waits until it is back from its copies, goes back to a moment with a copy beside the Runtime, and gives it a version that is broken and then a good one. From the inside of the machine
it also tries more than forty ways out: to the Runtime of another organisation (its machine, database, gateway, bucket, keys, names and processes), to the platform, to the cluster and to the internet. The systems outside are programs of your computer, and nothing leaves it.

To know how long a large database takes to come back in your place, set `NEXGILE_HOSTED_CLUSTER_GB=10` for the test: it puts so many gigabytes into the database before it breaks it, and prints the times at the end. It needs three times as much room on the disk.

## The first one

1. Offer it to an organisation of your own, order one, connect a sign-in service of yours, and sign in. Expect less than fifteen minutes, most of them for the sign-in service.
2. Send a release, and let it reach a system on an address that you allowed. Look at that system: the request comes from the fixed address. Then ask for an address that is not allowed: it must be refused.
3. Give it an own name, and look at the certificate in the browser.
4. Change the size while somebody clicks through the Console.
5. Leave, download the export, and bring it into a Runtime of your own with the text inside the file.
6. End it. Then look at the places themselves, not only at the proof: no machine, no gateway, no volume, no snapshot, no bucket and no user.

## Switch it off

- **No new orders:** `STUDIO_HOSTED_REAL=off`. Without the switch `studio.gaps.hst` nobody changes one either. In both cases **what is there goes on**, because it does the daily work of a customer.
- **One customer:** suspend the organisation. Its Runtime stops, and nothing is deleted.
- **For good:** each customer leaves, or you delete the organisation: then its Runtime stands still for seven days, and is deleted after them. Wait until each one has ended, and only then take the region away. **Without the region nobody deletes the machines that are still there.**

## When something is wrong

| What you see | What to do |
| --- | --- |
| `studio_hosted_step_failed` in the log | The place, its token or its network policy. The line says which step and which call. It is tried again by itself |
| `studio_hosted_no_answer` for one Runtime, again and again | Its machine is there and its program is not. After three times it gets a new machine. If that does not help, look at the log of the machine: `hosted_not_changed` and `hosted_waits` say what it waits for |
| **All places in this region are taken** | `STUDIO_HOSTED_<REGION>_MOST`, or a limit of your account at the place |
| `studio_hosted_not_copied` | The second place does not take anything, or it is full. The Runtime works on, and its volume keeps what is not copied. Repair it before the volume is full |
| `studio_hosted_copy_failed` | A whole copy was not made. It is tried again by itself, after three times you get a mail |
| `studio_hosted_beside_failed` | A machine beside a Runtime did not come to its end: the line says for what it was. `no_room`: all places are taken |
| `studio_hosted_update_failed`, `studio_hosted_update_back` | A version was refused beside the Runtime, or in its place. The log of the machine says at which step |
| `studio_hosted_lost` | A volume is gone, or its database is broken. It comes back from the second place by itself |
| `studio_hosted_no_second_place` | A volume was lost in a region without copies. Only `made-up` allows that |
| `studio_hosted_region_away` | The place of a region does not say which machines it has: its token, its network policy, or the place itself |
| `studio_hosted_stranger` | A machine that no Runtime knows was found and deleted. Often means that two platforms share the place: give each its own |
| `studio_hosted_late` | Something of a Runtime was made after its end, and was found and deleted. Once is what a stopped program leaves |
| `studio_hosted_names_away` | The certificates of own names cannot be read. Those of before go on until it works again |
| Nobody gets in, and each address says that there is nothing | What stands before the platform does not pass `Host` on, or the region is not in `STUDIO_HOSTED_DOORS` of the process that answers |

## What is not built here

- A second region that takes over by itself: [what to do](#the-second-place) when a region is away.
- A private line. It is a request of the customer, and you build it by hand at the place.
