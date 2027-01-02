# An installation for one customer (CTL-10)

Most customers use the product that we host, where many organisations share one cloud. Some may not share a database with
anybody, or need everything in a cloud account of their own. They get an installation of their own: the same product,
from the same images, for one organisation alone.

| You are | Read |
|---|---|
| deciding whether you want one | [What an installation is](#what-an-installation-is), [What it costs in a month](#what-it-costs-in-a-month), [Who does what](#who-does-what) |
| building one | [Before you begin](#before-you-begin), then [Building one](#building-one), step by step |
| trying one without a cloud account | [On one machine](#on-one-machine) |
| running one | [Nothing goes home](#nothing-goes-home), [The network of the company](#the-network-of-the-company), [Another sign-in service](#another-sign-in-service), [Another email address for everybody](#another-email-address-for-everybody), [Another address](#another-address), [Versions](#versions), [Watching](#watching), [Backup and restore](#backup-and-restore) |

> **Tried with made-up services.** Every part runs in tests: the plan for both clouds against made-up providers, the
> platform with the settings that OpenTofu gives it, the secrets against a made-up `aws` and `az`, the first set-up of
> the database against a real PostgreSQL, the link of the first Owner in a browser. The whole product, from its real images,
> runs [on one machine](#the-walk) in a network without a way out, from the first start to a merged pull request, an update,
> the way back and a restore. Nobody has built one in a real cloud account yet: that costs money, and its steps wait in the owner issue
> [#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294). Whoever does it first may have to
> repair a step of this page.

## What an installation is

One customer gets its own of everything, all in one account at AWS or Azure, which is the customer's or ours:

| Part | What it is |
|---|---|
| The platform and the web app | One organisation, at `https://app.<your domain>`. Nobody can sign up |
| Workspaces | Each in a small virtual machine of its own, on machines that come and go with the work |
| Database, files, keys, secrets | PostgreSQL 16, the cloud's file storage, each encrypted with a key of the installation |
| Email | The cloud's mail service for your domain, a mail server of yours, or none |
| Names and certificates | Two domains of yours, and a third one for [previews of apps](#previews-of-apps) if you want them. The certificates renew themselves |
| Warnings | The cloud writes an email when something is not well, or when the month costs more than you said |

What it does not have is anything of ours in between: no account of ours, no deploy of ours that reaches into it, no copy of
its backups with us. Whom it talks to outside is [one list](#nothing-goes-home), and each line has a switch.

**How it reaches your network.** Everything leaves from a few fixed addresses (`tofu output leaves_from`), which your
firewall, Git server or model service can let in. A Git server, a model or a database that only your own network reaches is
connected through a network link that you make between the two networks (the installation has the range
`10.60.0.0/16`, or the one that you give it with `cidr`), or through the [relay for inner systems](inner-systems.md), which
needs no open door. A proxy, an authority for certificates, a name service or a clock of yours:
[The network of the company](#the-network-of-the-company).

## The platform in single-organisation mode

`PLATFORM_SINGLE_ORG=1` ([platform-api.md](platform-api.md)) is how the product runs for one customer. It is a setting of the
installation, not a switch of a feature, and it is on from the first start:

- **Nobody signs up.** A first sign-in makes an account only for somebody who was invited. Everybody else reads that they
  are not invited yet and whom to ask.
- **The company's own sign-in, and no other way in.** The platform does not start without the address of it
  (`PLATFORM_OIDC_ISSUER`, `PLATFORM_OIDC_CLIENT_ID`), and refuses to start with the sign-in by email switched on.
  [Single sign-on](single-sign-on.md) of the organisation works as usual.
- **The first Owner comes in with a link that works once** ([below](#8-the-first-owner)).
- **No second organisation, no personal space.** `POST /api/v1/orgs` and `POST /api/v1/me/personal-space` answer
  `403 single_org`, and the pages do not offer them.
- **Your name, not ours.** Links in emails and pages begin with your domain, and where the hosted product says "your
  Nexgile account" or "write to our support", yours says "your company account" and "whoever runs this installation".

Everything else is the same as in the hosted product: roles, permission modes, approvals, limits and the audit log. Tests
(`apps/platform-api/test/single-org-mode.integration.ts`, `first-owner.integration.ts`) fail when one of them is left out.

## Before you begin

Decide and collect these first. The step that needs each one is in the last column.

| What | Notes | Step |
|---|---|---|
| An account of its own | An AWS account or an Azure subscription with nothing else in it, and a person who is its administrator | 1 |
| A region | And a second one for the copy of the database and the files. [Not every region has everything](#a-region-without-one-of-the-services) | 1 |
| Two domains | One for the product, such as `nexgile.shop.example`, and one **on another registered name** for what agents make, such as `nexgile-shown.example`: a page that an agent wrote must never read a cookie of the product. Somebody has to be able to delegate both | 3 |
| The company's sign-in | A client of your identity provider for OpenID Connect, with the redirect address `https://app.<domain>/api/v1/auth/callback`: its issuer, client id and client secret | 2, 6 |
| A size | `small` for up to 50 people, `medium` for 250, `large` for 1,000. Every number can be changed later | 2 |
| A limit for the month | [What it costs](#what-it-costs-in-a-month). The cloud warns at 50, 80 and 100 percent of it; it never switches anything off | 2 |
| Who gets the warnings | At least one address that somebody reads at night too | 2 |
| Email | The cloud's own mail service, a mail server of yours, or none | 2, 6 |

**Quotas.** A new account may run only a few machines. Ask the cloud for enough processors of the general-purpose kind before
you begin, because an answer can take a day. For the product itself it is about 10 (`small`), 20 (`medium`) or 50 (`large`),
and for the workspaces the processors of `host` times `max_hosts` of your size: 32, 160 or 640.

**On your computer:** this repository at the version that you install, [Bun](https://bun.sh) 1.4.4 or later with
`bun install` done, [OpenTofu](https://opentofu.org) 1.13.10 (no other version is accepted), `kubectl`, [ORAS](https://oras.land)
for the images, and the tool of the cloud: `aws` (version 2), or `az` with its extension `communication` and `kubelogin`. Sign
in to the account as its administrator.

In the steps below `shop1` is the name of the installation. It is one to six lower-case letters and digits, it is in the name of
every part, and it stays for good: some of those names exist only once in the whole world.

## Building one

Each step may be done again when it stopped half way: it goes on where it was. Plan a day, most of it waiting for the
delegation of the domains and for the cloud: a cluster or a database takes it a quarter of an hour and more.

### 1. A place for the state

OpenTofu remembers what it made in a file. Each installation has its own, in its own account.

On AWS:

```sh
aws s3api create-bucket --bucket nexgile-custshop1-tofu-state --region eu-central-1 \
  --create-bucket-configuration LocationConstraint=eu-central-1       # in us-east-1 without this line
aws s3api put-bucket-versioning --bucket nexgile-custshop1-tofu-state --versioning-configuration Status=Enabled
aws s3api put-public-access-block --bucket nexgile-custshop1-tofu-state \
  --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
```

On Azure:

```sh
az group create --name nexgile-custshop1-state --location germanywestcentral
az storage account create --name nexgilecustshop1state --resource-group nexgile-custshop1-state --location germanywestcentral \
  --sku Standard_ZRS --min-tls-version TLS1_2 --allow-blob-public-access false --allow-shared-key-access false
az storage account blob-service-properties update --account-name nexgilecustshop1state \
  --resource-group nexgile-custshop1-state --enable-versioning true
az role assignment create --role "Storage Blob Data Contributor" --assignee "$(az ad signed-in-user show --query id -o tsv)" \
  --scope "$(az storage account show --name nexgilecustshop1state --query id -o tsv)"
az storage container create --account-name nexgilecustshop1state --name tofu-state --auth-mode login
```

### 2. The file of the installation

Everything about one customer stands in one small file. Git ignores it, because a customer's name does not belong into this
repository: keep it where you keep such things.

```sh
cd infra/tofu/envs/customer-aws            # or customer-azure; every tofu command below runs here
cp customers/example.tfvars customers/shop1.tfvars
cp customers/example.backend.hcl customers/shop1.backend.hcl
```

Fill in both. [`variables.tf`](../../infra/tofu/single-customer/variables.tf) says what each value means and what it is when
you leave it out. **Delete the two lines with the images for now.** Put the address of your own computer into
`administrator_addresses`, as `["198.51.100.7/32"]`: without it neither the cluster nor, on Azure, the key vault answers
you. Take it out again at the end.

```sh
tofu init -reconfigure -backend-config=customers/shop1.backend.hcl
```

A wrong value stops here or at the next command, with a sentence that says which one. Nothing is made before you answer `yes`.

### 3. The ground, and your domains

The cluster comes first, because OpenTofu has to read it before it can plan the rest. On Azure, one more line goes before
it, for the group that holds everything:

```sh
tofu apply -var-file=customers/shop1.tfvars -target=azurerm_resource_group.installation      # Azure alone
```

Then on AWS:

```sh
tofu apply -var-file=customers/shop1.tfvars \
  -target=module.installation.module.budgets \
  -target=module.installation.module.cluster \
  -target=module.installation.module.registry \
  -target=module.installation.module.secrets.aws_secretsmanager_secret.this \
  -target=module.installation.module.secrets.aws_secretsmanager_secret_policy.this \
  -target=module.installation.module.dns.aws_route53_zone.this \
  -target=module.installation.module.dns_frames.aws_route53_zone.this
```

or on Azure:

```sh
tofu apply -var-file=customers/shop1.tfvars \
  -target=module.installation.module.budgets \
  -target=module.installation.module.cluster \
  -target=module.installation.module.registry \
  -target=module.installation.module.secrets.azurerm_key_vault_secret.this \
  -target=module.installation.module.dns.azurerm_dns_zone.this \
  -target=module.installation.module.dns_frames.azurerm_dns_zone.this
```

Now whoever owns the domains delegates both of them to the name servers that these two print (on Azure
`azurerm_dns_zone` instead of `aws_route53_zone`):

```sh
tofu state show 'module.installation.module.dns.aws_route53_zone.this'           # name_servers of the product's domain
tofu state show 'module.installation.module.dns_frames.aws_route53_zone.this'    # and of the other one
```

Go on when `dig +short NS nexgile.shop.example` answers with them from anywhere. Without it the apply of step 5 waits for the
certificates for more than an hour and then stops.

### 4. The images

The two images of the version go into the registry of the installation, so that it starts without asking anybody outside.
Their digests stay the same, which is how you know that they are ours.

```sh
tofu output registry                       # where each image goes
oras login …                               # the registry of the version, and the one of the installation (below)
oras copy --recursive <our registry>/platform-api@sha256:<digest> <registry of platform-api>:<version>
oras copy --recursive <our registry>/cloud-runner@sha256:<digest> <registry of cloud-runner>:<version>
```

To sign in to the installation's registry: on AWS
`aws ecr get-login-password --region eu-central-1 | oras login --username AWS --password-stdin 111111111111.dkr.ecr.eu-central-1.amazonaws.com`,
on Azure `az acr login --name <registry> --expose-token --query accessToken -o tsv | oras login --username 00000000-0000-0000-0000-000000000000 --password-stdin <registry>.azurecr.io`.

Then write both images into `customers/shop1.tfvars`, by digest, as in the example:
`platform_image = "<registry of platform-api>@sha256:<digest>"` and `runner_image` likewise.

### 5. Everything else

```sh
tofu apply -var-file=customers/shop1.tfvars
```

This makes the database, the storage, the platform, the machines for workspaces, the front door and the warnings. The
platform does not run yet: its secrets are empty. Two things may stop it, and both go on when you run it again:

- **Azure, with the cloud's own mail service:** it refuses the domain as a sender until somebody asked it to look at the
  records. They are there already:
  `for what in Domain SPF DKIM DKIM2; do az communication email domain initiate-verification --domain-name nexgile.shop.example --email-service-name nexgile-custshop1-mail --resource-group nexgile-custshop1 --verification-type $what; done`
- **A quota** that is too small (above).

**On Azure, let the front door in, once.** It asks for private connections to the two sites and to the platform, and sends them
nothing until somebody agreed ([One-time steps by cloud](infrastructure.md#one-time-steps-by-cloud) has the two commands, with
`custshop1` for `<env>`).

### 6. The secrets

OpenTofu made an empty entry for each secret and never sees a value. One command fills those that can be made: keys, tokens, the
passwords of the database, the certificate between the platform and the workspaces.

```sh
bun infra/single-customer/first-start.ts secrets --cloud aws            # in the root of the repository; or --cloud azure
```

It ends with a list of those that only you have. Put each of them into a file with the name of the secret, in a folder that only you can
read, and run it again with that folder:

```sh
umask 077; mkdir ~/shop1-secrets
$EDITOR ~/shop1-secrets/PLATFORM_OIDC_CLIENT_SECRET
bun infra/single-customer/first-start.ts secrets --cloud aws --from ~/shop1-secrets
rm -r ~/shop1-secrets
```

It leaves alone what has a value, prints none, and may run at any time. To change a value later, see
[Secrets](infrastructure.md#secrets).

#### Email

`PLATFORM_SMTP_URL` is the address of the mail server with its user:

- *The cloud's own, AWS.* In the console under Amazon SES, **SMTP settings**, **Create SMTP credentials** makes the user. The
  value is `smtp://<user>:<password>@email-smtp.<region>.amazonaws.com:587?requireTLS=true`, with `/` and `+` of the password
  written as `%2F` and `%2B`. A new account may write only to addresses that it checked: ask for
  [production access](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html), which a person at AWS answers
  within a day.
- *The cloud's own, Azure.* Make an application in Microsoft Entra, give it the right to send, and add an **SMTP Username** for it
  to the communication service ([Microsoft's steps](https://learn.microsoft.com/en-us/azure/communication-services/quickstarts/email/send-email-smtp/smtp-authentication)).
  The value is `smtp://<user name>:<secret of the application>@smtp.azurecomm.net:587?requireTLS=true`.
- *A mail server of yours* (`mail = { service = "own" }`): `smtps://<user>:<password>@<host>:465`.
- *A mailbox of Microsoft 365*, which takes no password any more: [an application signs in](notifications.md#a-mailbox-of-microsoft-365).
- *None* (`mail = { service = "none" }`): the secret does not exist. [Without a mail server](#without-a-mail-server) says what
  changes.

### 7. The database, and the first start

The database answers the platform's own machines and nobody else, so its first set-up runs there. Point `kubectl` at the cluster
and start it:

```sh
aws eks update-kubeconfig --name nexgile-custshop1 --region eu-central-1                                       # AWS
az aks get-credentials --name nexgile-custshop1 --resource-group nexgile-custshop1 && kubelogin convert-kubeconfig -l azurecli   # Azure

bun infra/single-customer/first-start.ts database --cloud aws           # or --cloud azure
kubectl rollout restart deployment/platform-api --namespace nexgile-platform-api
kubectl rollout status  deployment/platform-api --namespace nexgile-platform-api
```

It makes the roles and their passwords, runs every migration and says what it did. When the last
command says `successfully rolled out`, the platform runs.

Then the web app. Its files are [the same for every installation](#the-web-app); this writes them with your names, and the two
folders go into the two places that `tofu output sites` names:

```sh
bun infra/single-customer/names.ts --from <files of the version> --to /tmp/site \
  --app app.nexgile.shop.example --frames frames.nexgile-shown.example --storage <host of the storage>
```

The host of the storage is `s3.<region>.amazonaws.com` on AWS and `<storage account>.blob.core.windows.net` on Azure: uploads go there from the
browser.

### 8. The first Owner

Nobody can sign up, so the first person comes in with a link that works once:

```sh
bun infra/deploy/task.ts -- admin installation first-owner \
  --name "Shop" --slug shop --email olivia@shop.example --operator you@shop.example
```

It prints one address, `https://app.nexgile.shop.example/invite#token=…`. Send it to that person over a way that you trust. They
open it, sign in with the company's sign-in, and are the Owner of the organisation, which is made at that moment.

- It works for the address that it was made for, once, for 7 days.
- It also stands in the log of that one job until the cluster deletes the job, a day later. If you send the logs of the cluster
  somewhere, that place keeps it too: let the person use the link soon, or make it again when somebody else may have read it.
- Run the command again before it was used, and the older link stops working. Once there is an Owner, the command says so and
  changes nothing.
- Both the making and the using stand in the audit log (`installation.first_owner_link_made`, `installation.first_owner_joined`).

From here on everything happens in the product: the Owner invites the others, and a second Owner first, connects Git and the AI models
([setup.md](setup.md)), and looks at **Settings, Sign-in and data**, where the card **An installation of your own** shows whom it talks to.

### 9. Check, and close the door behind you

1. Open `https://app.nexgile.shop.example` in a private window: it offers the company's sign-in alone. Sign in with somebody who was not
   invited: they are refused.
2. Start a workspace and send a message.
3. **Confirm the warnings.** Each address in `alert_recipients` got an email from the cloud that asks to confirm: on AWS two of them, because the
   look from outside is measured in another region. Until somebody presses the link in both, nobody is told anything.
4. Take your own address out of `administrator_addresses`, run `tofu apply` once more, and put the file and the one beside it where you keep
   such things. The next person needs both.

## Previews of apps

An app that runs in a workspace can have an address that colleagues open: [previews of apps](previews.md). An installation in a
cloud has none until you give it **one more domain**, now or at any later time. Without it everything else works, and the pages
offer no previews.

The domain is registered for nothing else, such as `shop-previews.example`, because there runs the code of whoever wrote the app. A
name below the product's domain or the frames' domain is refused. Ask for an entry in the
[Public Suffix List](previews.md#switch-it-on) soon, because browsers learn it only with their next versions.

**1. Say it in the file**, `customers/shop1.tfvars`:

```hcl
  previews_domain = "shop-previews.example"
```

*On AWS* that is all: the cloud makes the certificate for every name below the domain, and renews it.

*On Azure* the certificate is yours, because Front Door does not renew one for every name below a domain. Get one for
`*.shop-previews.example` from an [authority that Microsoft trusts](https://learn.microsoft.com/en-us/azure/frontdoor/domain), with
an RSA key and everything between it and its authority in one PFX file. Put it into a key vault that holds nothing else, because Front
Door may read all of that vault, in the same subscription:

```sh
az group create --name shop1-previews --location germanywestcentral
az keyvault create --name shop1-previews --resource-group shop1-previews --location germanywestcentral --enable-rbac-authorization true
az role assignment create --role "Key Vault Certificates Officer" --assignee "$(az ad signed-in-user show --query id -o tsv)" \
  --scope "$(az keyvault show --name shop1-previews --query id -o tsv)"
az keyvault certificate import --vault-name shop1-previews --name previews --file previews.pfx --password "$(cat previews.password)"
az keyvault show --name shop1-previews --query id -o tsv            # the key_vault_id of the next lines
```

```hcl
  previews_certificate = { key_vault_id = "/subscriptions/…/vaults/shop1-previews", name = "previews" }
```

**Renewing it is yours too.** Import the next one under the same name a week before the old one ends: Front Door takes it by itself within
three days. Put the date into a calendar that two people read, or let the key vault
[order it from the authority by itself](https://learn.microsoft.com/en-us/azure/key-vault/certificates/how-to-integrate-certificate-authority).

**2. The domain.** Make its zone first, and let whoever owns the domain delegate it, as in [step 3](#3-the-ground-and-your-domains):

```sh
tofu apply -var-file=customers/shop1.tfvars -target='module.installation.module.dns_previews[0].aws_route53_zone.this'    # AWS
tofu apply -var-file=customers/shop1.tfvars -target='module.installation.module.dns_previews[0].azurerm_dns_zone.this'    # Azure
tofu state show 'module.installation.module.dns_previews[0].aws_route53_zone.this'                 # name_servers; azurerm_dns_zone on Azure
```

**3. Everything else**, when `dig +short NS shop-previews.example` answers from anywhere:

```sh
tofu apply -var-file=customers/shop1.tfvars
tofu output previews_address
```

On Azure, let the front door in once more, as in [step 5](#5-everything-else). If Azure says that Front Door may not read the
certificate, wait five minutes and run the apply again: the right was given in that moment.

**4. The web app and the switch.** Write the web app's files [again](#7-the-database-and-the-first-start) with one name more,
`--previews shop-previews.example`, and copy them to their places. Then switch the part on:

```sh
bun infra/deploy/task.ts -- admin flags set cloud.previews --enabled true --allow-org shop --reason "previews of apps" --operator you@shop.example
```

**To take it away**, delete the lines from the file and run `tofu apply`: every address stops at once, and the apps and the work on them
stay.

This was tried against made-up clouds only. What a real account has to show stands with its steps in the owner's list.

## On one machine

The whole product also runs on one Linux machine with Docker, from the same images as in a cloud: to try an installation before there is a cloud account, for a place without any cloud, and for the
drills below. Everything that one machine cannot give it does not give: when the machine stops, the installation stops. For a company that works with it every day, take the two copies in a
cloud account [above](#building-one).

It needs 4 cores, 16 GB of memory and 100 GB of disk, Docker 28 with Compose 2.33 or later, three names that lead to it (the app, the frames, the files; the frames on a domain of their own), one
certificate for the three, a key in your key service, your sign-in, and a GitHub App or another Git host.

The database takes the most memory: up to 350 MB for each connection of the app ([why](database.md#the-memory-of-a-connection)). So each copy opens 10 at most here, and not 20. On a larger machine
`DATABASE_POOL_MAX` in `.env` says another number.

**1. Unpack a version.** We give you its folder, or you make it from a checkout of its commit:

```sh
bun scripts/deploy/web-env.ts installation --release "$(git rev-parse HEAD)" > /tmp/web.env
set -a; . /tmp/web.env; set +a; bun run web:build
bun infra/single-customer/pack.ts --to /srv/cowork --version 2027.1.0 --platform <image> --machine <image> --runner <image>
```

| In `/srv/cowork` | Whose it is |
|---|---|
| `versions/2027.1.0/` | the version's own: its `compose.yaml` with each image by its digest, its program and its web app |
| `compose.yaml` | the one of the version that runs |
| `update.sh`, `database/`, `*.example` | the same for every version |
| `.env`, `platform.env`, `secrets/`, `machine/` | yours. No version ever writes them |

**2. Say what is yours.** Copy `.env.example` to `.env` (the names) and `platform.env.example` to `platform.env` (key, sign-in, mail, Git host). Put the certificate with everything between it and
its authority into `secrets/site.pem` and its key into `secrets/site.key`.

For [previews of apps](previews.md) say a fourth name in `.env`, `PREVIEWS_HOST`: a domain that is registered for nothing else, because there runs the code of whoever wrote the app. Each preview has a
name of its own below it, so `*.<the domain>` leads to this machine too and stands in the certificate. Without it there are no previews, and everything else works.

**3. Start it.**

```sh
docker compose run --rm prepare      # makes the passwords and keys inside the machine, and says in words what is not right yet
docker compose run --rm check        # asks your sign-in, key service, GitHub and mail server from here, and compares the clocks
docker compose up -d --wait          # ends when everything answers, after about a minute
```

Each can be said again at any time: what is there stays. A start that stopped half way goes on where it was. Only the front door listens to others, on 443 and 80.

**4. The first owner.** The command prints one link, which works once. Everybody else comes by invitation.

```sh
docker compose exec platform-1 bun src/admin/cli.ts installation first-owner --name "Acme" --slug acme --email olivia@acme.test --operator <your address>
```

**5. What is switched on.** New parts of the product are off at first, here as everywhere. `… cli.ts flags list` names them, and `… cli.ts flags set cloud.own_machines --enabled true --percent 100
--reason "…" --operator <your address>` switches the workspaces of the next step on.

**6. Workspaces.** They run on this machine or on others of yours ([your own machines](own-machines.md)). Press **Settings, Machines, Add a machine** and take the key that the page shows:

```sh
stat -c %g /var/run/docker.sock                          # this number goes into .env as DOCKER_GROUP
install -d -o 10001 -g 10001 -m 700 /var/lib/nexgile-machine
echo '{ "server": "https://cowork.acme.test", "name": "machine-1" }' > machine/settings.json
docker compose run --rm machine nexgile-machine pair <key> --no-service
echo COMPOSE_PROFILES=machine >> .env && docker compose up -d --wait
```

Agents that work for the company, such as the [automatic review](automatic-review.md) and the search for weaknesses, get workspaces there as well, one for each repository, which sleep between two pieces of work. When the
machine has no more room, a start is refused with the reason. To let it wait for its turn instead, put the machine into [a pool](own-machines.md#pools) that is used for **All workspaces**.

### The web app

It is built once for all installations, with three names that lead nowhere (`infra/deploy/web-env/installation.json`). Nobody builds it for a customer: on one machine the front door puts your names in
their place when it starts, and for a cloud `bun infra/single-customer/names.ts --from apps/web --to <folder> --app … --frames … --storage …`, with `--previews …` where there are any ([below a domain of their own](#previews-of-apps)), writes the files for the bucket.

### The walk

`apps/web/e2e/walks/installation` does everything on this page by itself, in a network without a way out: the machine is a container with a Docker of its own, and its only neighbour is the edge of a
made-up company (`infra/single-customer/walk`), where its sign-in, its GitHub, its model, its mail server and its key service answer. Every other name does not exist there. Each name that somebody
asks for, each address that a packet goes to and each request is written down, and the last step compares them with [the list](#nothing-goes-home).

```sh
bun infra/single-customer/walk/images.ts
cd apps/web && bunx playwright test --config e2e/walks/installation/playwright.config.ts      # WALK_PROXY=1: through a proxy alone
```

On the way, people with every role come in through the company's sign-in, and a program of the company starts a thread with a token. Each of them tries what they may not do, past the pages and
at both copies of the platform (`people.ts` beside the walk).

Then [the long walk from a message outside to a merged pull request](walks.md#from-a-message-outside-to-a-merged-pull-request) is told here too, in the same words (`apps/web/e2e/walks/story.ts`) and through
all three doors: a message in Slack, over the line that the platform opens by itself; a ticket in the company's own Jira; and a call of a program. Each one wakes a workspace, becomes a pull request in the name
of who asked, is reviewed, and is repaired three times: after the review, after a check that failed, and after what a colleague wrote at the preview. Somebody who may not ask gets nothing. Slack is the
one name outside that the made-up company lets through. On a machine of its own company a thread works in the workspace and gets
[no machine of its own](own-machines.md#what-is-different-from-a-workspace-in-our-cloud); that is the only step that is different.

It needs Docker with 12 GB of memory and 30 GB of disk, and takes about 20 minutes.

## Nothing goes home

An installation talks to nobody whom its company did not choose. There is **one list** of everybody outside whom the product can call, and each line has a switch. The code, this page
and the page **Settings, Sign-in and data** read the same list (`apps/platform-api/src/modules/installation/outgoing.ts`).

- **Every call names its line.** platform-api refuses a call whose line is off before it leaves, with the same error as a host that cannot be reached. A test
  (`modules/installation/__tests__/outgoing.test.ts`) fails when a file calls an address and names none.
- **Our own two are off** until an Owner or Admin switches them on: the question which versions there are, and reports of errors.
- **Two are always on:** the sign-in of the company and its own cloud. Without them nobody gets in, or nothing starts.

<!-- outgoing:start (bun scripts/outgoing.ts) -->
| Goes out to | What goes there | Who calls | Who it is | At first | Name for `PLATFORM_OUTGOING_OFF` |
|---|---|---|---|---|---|
| Your model provider | Messages, and the code that an agent reads for its answer | the platform, a workspace | Settings, AI: the connections of the organisation | on | `model` |
| Your Git host | Code, pull requests and what is said in them | the platform, a workspace | Settings, Git: the servers that are connected, `GITHUB_API_URL`, `GITHUB_WEB_URL`, `PLATFORM_ALLOW_PRIVATE_GIT_HOSTS` | on | `git_host` |
| Our update service | Nothing but the question which versions there are | the platform | `PLATFORM_UPDATES_URL` | **off** | `updates` |
| Our error reports | The place in our program where it failed, without texts and names of people | the platform | `SENTRY_DSN` | **off** | `error_reports` |
| Your sign-in | That somebody signs in, and the question who they are | the platform, a person's browser | `PLATFORM_OIDC_ISSUER` | always on |  |
| Your own cloud | Files, keys, and the machines of the workspaces | the platform, a person's browser | `OBJECT_STORAGE_ENDPOINT`, `PLATFORM_KMS_ENDPOINT`, `RUNNER_PROVIDER` | always on |  |
| Your mail server | Invitations, codes and messages, with their text | the platform | `PLATFORM_SMTP_URL`, `PLATFORM_SMTP_MICROSOFT_TENANT` | on | `mail` |
| The services of phones and browsers for messages | That something waits. Only the device of the person can read what | the platform | the maker of each device and browser | on | `push` |
| Chat programs that you connect | Answers and questions of the agent, messages about work | the platform | Settings, Chat programs | on | `chat` |
| Programs that your people connect | Questions for documents, tickets, designs, data and findings, with the sign-in of whoever connected them | the platform, a workspace | whoever connects one, `PLATFORM_ALLOW_PRIVATE_DATA_HOSTS` | on | `sources` |
| Addresses that your people write down | A call when a piece of work changes, a file or a page that somebody asked for | the platform | whoever writes it down | on | `addresses` |
| The public places for packages | The names of the packages that a workspace loads | a workspace | `registry.npmjs.org`, `registry.yarnpkg.com`, `pypi.org`, `files.pythonhosted.org`, `crates.io`, `static.crates.io`, `index.crates.io`, `proxy.golang.org`, `sum.golang.org` | on | `packages` |
| A search page of the internet | The words that an agent of Specs looks for, and the pages that it then opens | a workspace | `SPECS_WEB_SEARCH_URL` | on | `web_search` |
| The open list of weaknesses of packages | Nothing: the whole list is fetched once a day | the platform | `ADVISORIES_URL` | on | `weaknesses` |
| A service that knows public code | Fingerprints of new lines, without the lines, names of files or names of people | the platform |  | on | `public_code` |
| The publisher of the models for dictation | Nothing: each model is fetched once | the platform | `DICTATION_MODEL_DIR` | on | `speech` |
| Your monitoring | How long requests take and how many fail, without texts | the platform, a workspace | `NEXGILE_OTEL_ENABLED`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `RUNNER_OTLP_ENDPOINT` | on | `telemetry` |
| A payment service | What is bought. An installation of your own has none | the platform, a person's browser | `PLATFORM_BILLING_PROVIDER` | on | `payments` |
| An authority for certificates | The names of hosted agents that have an address of their own | the platform | `STUDIO_HOSTED_PLACES` | on | `certificates` |
<!-- outgoing:end -->

**Who switches.** Owners and Admins, on the card **An installation of your own** under **Settings, Sign-in and data**, after a sign-in of the last five minutes. Each change is in the audit
log (`installation.outgoing_switched`) and counts at once in every copy of the platform. Whoever runs the installation can close a line for good with `PLATFORM_OUTGOING_OFF`
([platform-api.md](platform-api.md)); the page then shows it as closed and cannot open it. Until the platform has read the switches from its database, everything that can be off is off.

**What a workspace reaches.** Its [egress gateway](runner-hosting.md) lets through one list, and in an installation of one organisation that list is the whole list: the places for
packages, the Git host, the services of the organisation's AI connections, and the addresses under **Settings, Network access**. A line that is off takes its addresses along, from the next start
of a workspace. While a workspace may have an AI connection of its own (**Settings, AI**), the addresses of all AI providers that the product knows are open too; switch that off to keep to the
connections of the organisation.

**A person's browser reports no errors** in such an installation, however the web app was built: the web app is told that it stands in one when a person signs in, and asks nobody before.

### Without a mail server

`PLATFORM_EMAIL_PROVIDER=none` says that there is none. The platform then starts without `PLATFORM_SMTP_URL`, and the line **Your mail server** is not set up. Switching that line off on the page does
the same. No email waits for a server that never comes, and nothing says that one is on its way:

| What would be an email | What happens without one |
|---|---|
| An invitation, and a step of the setup for a colleague | Whoever invites gets the link and sends it themselves |
| Messages about work, tokens, budgets and incidents | They stand in the app, and go to phones and chat programs where people chose that. The notification settings say that no email goes out |
| The code for signing in by email | It is not offered. People need the company's sign-in, so `none` and `PLATFORM_OUTGOING_OFF=mail` stop the start without one, and the page refuses to switch email off |
| The way back of an Owner whose address is not on the [list of addresses](allowed-addresses.md) | Another Owner adds the address. Keep two Owners |
| "It is live" to people outside who wrote feedback | They are not told and not counted as told |
| A test of a [mail design](../agents/mail-designs.md) | The button says that there is none |

What goes only by email to people outside, or has no place in the app, is not said at all: that an organisation will be deleted, and the message of the day about findings (it can be switched on in
the app).

## The network of the company

What goes out of an installation can go through your network's own rules. In a cloud account the values stand in [the file of the installation](#2-the-file-of-the-installation) (`proxy`,
`settings`), on one machine in `.env` and `platform.env`.

| Your network has | What to say | What follows it |
|---|---|---|
| **A proxy that is the only way out** | `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` of platform-api (the value `proxy`; on one machine `COWORK_PROXY`, `COWORK_PROXY_NOT_FOR`): `http://<host>:<port>`, without a name and a password | Every call of the platform, also to your key service and to chat programs. In a cloud account the cloud's own key service and file storage stay inside the cloud's network. The [egress gateway](runner-hosting.md) of each workspace in the cluster holds its own list first and then hands the connection to the proxy. Mail goes straight to the mail server, and a database of your own network straight to its address. When the proxy refuses a call, or the certificate on the way is not trusted, a person reads that the host cannot be reached, and the log of the platform says why: `installation_call_held_back` with `host` and `why` (`proxy_refused`, `proxy_login`, `proxy_away`, `certificate`) |
| **A name service that knows no name outside** | `PLATFORM_PROXY_RESOLVES=1` beside the proxy | The platform looks up each address that a person enters, and refuses one inside your network. A name that it cannot look up then goes to the proxy, so the proxy has to refuse by itself what nobody may reach through it |
| **An authority for certificates** | `NODE_EXTRA_CA_CERTS`: a file with its certificates (PEM; on one machine `secrets/company.pem`) | The platform, and every program in a workspace in the cluster: the certificates stand in the list that Git, curl, Python and the package managers read, beside the public ones |
| **No way in from outside** | For Slack: **This platform opens the line itself** ([slack.md](slack.md#when-nothing-may-come-in-from-outside)). A ticket system or a Git host inside your network needs nothing: it reaches the installation there | Slack works, and nothing is opened in your firewall. Microsoft Teams cannot work so: Microsoft has to reach the address of its bot ([teams.md](teams.md)) |
| **A time server** | Nothing to the product. Give it to the machines (`server time.example.com iburst` in `/etc/chrony/chrony.conf`); in AWS and Azure the nodes take the time of the cloud, inside its network | Sign-ins, links that end and the order of the records. Everything takes the time of its machine and asks nobody. `docker compose run --rm check` says when the clock is more than a minute away from the one of your sign-in |
| **A Git host, tickets, documents or a database at an address inside** | `PLATFORM_ALLOW_PRIVATE_GIT_HOSTS` for the Git host, `PLATFORM_ALLOW_PRIVATE_DATA_HOSTS` for everything else that people connect: that part of the network (`10.20.0.0/16`) | The platform, over HTTPS. Addresses that somebody writes down for a webhook or a callback are never called inside: a program in your network asks instead ([api-threads.md](api-threads.md)). Workspaces reach addresses inside from a [machine of yours](own-machines.md) (`network.reach` in its settings) or through a [relay](inner-systems.md) |
| **A model of your own** | Its address under **Settings, AI** | Workspaces: each asks it from its next start. The platform itself asks only the providers that it knows, so what it writes without a workspace (the answer to a question before one runs, a summary) needs a connection to one of those |

**An authority of your own in a cloud account.** Its file goes in as a secret, and a setting names the place where the platform finds it. On AWS the database has an authority that
nobody knows by itself, so there the file holds both (`curl -O https://truststore.pki.rds.amazonaws.com/eu-central-1/eu-central-1-bundle.pem`, for your region; workspaces are
never given that one):

```hcl
secrets  = ["COMPANY_AUTHORITIES"]                                                  # in customers/shop1.tfvars, beside the others
settings = { NODE_EXTRA_CA_CERTS = "/run/secrets/nexgile/COMPANY_AUTHORITIES" }
```

Fill it as in [step 6](#6-the-secrets), from a file `COMPANY_AUTHORITIES` in that folder. Leave out what the secret cannot hold: 64 KB on AWS, 25 KB on Azure.

A machine of yours has the same in its own settings (`proxy`, `noProxy`, `certificates`; [your own machines](own-machines.md#through-a-proxy-with-certificates-of-your-own)). Platform-api stops at
its start, and says why, when the proxy has a name and a password or the file holds no certificate.

## Another sign-in service

Your company takes another sign-in service, the same one gets another address, or the installation gets another client there. Everybody has another
number at the new one then, and a number is how the platform knows a person. So it finds an account by its address once more: whoever comes with an
address that the new service calls verified, and that the one of before had called verified too, is the person they were, with their sessions of agents,
their API tokens, their roles and what waits for them. From then on the new number counts, also with another address.

1. At the new service, register the installation with the redirect address `https://app.<domain>/api/v1/auth/callback`, as in
   [Before you begin](#before-you-begin). It has to send `email` and `email_verified: true`. Without that, nobody is found.
2. Give platform-api the new `PLATFORM_OIDC_ISSUER`, `PLATFORM_OIDC_CLIENT_ID` and `PLATFORM_OIDC_CLIENT_SECRET`, and start it again. The line
   `own_sign_in` in its log says how many people are known only through the service of before (`people_from_before`). Whoever is signed in stays
   signed in.
3. Sign in yourself in another browser before you close the service of before. The way back is the same: the values of before find everybody again.

| Who comes through the new service | What happens |
|---|---|
| Somebody whose address nobody had here | As with every first sign-in: an account, when somebody has invited them |
| Somebody with the address of a person who was taken out of the organisation | A new colleague: an account of their own, when somebody has invited them, and the one of before goes on without the address |
| Somebody with a number that a person of the service before had, and another address | Somebody else, when two services can give the number by chance, such as `12` or `j.miller`. With a long number at random it is the same person |
| Somebody whose account was disabled | Stays outside |

**Change it after this version has started once with the service of before**, not together with the update to it. Only then does the platform know from
where the numbers of people are who were not here since. Otherwise they read that another person has their address (`account_exists`), and the log has
`sign_in_number_unknown` with the account.

**When a new colleague gets the address of somebody who has left,** and the service is the same one, they get an account of their own, and the account of
the one before goes on without the address, as [with single sign-on](single-sign-on.md#when-an-address-goes-to-somebody-else). Take whoever leaves out
of the organisation all the same.

[Single sign-on](single-sign-on.md) of the organisation is something else: a second provider beside this one. With another provider there, an account is found by its address as well.

A Runtime has a sign-in of its own, and wants to hear whether the people are the same: [another sign-in service](../agents/change-sign-in.md).

## Another email address for everybody

Your company has another name, or belongs to another one now, and `mia@before.example` is `mia.meier@shop.example` from Monday on.

**With the same sign-in service** there is nothing to do: a person is known by their number there, and whoever signs in has their new address here. Until they
come, emails go to the one of before, so let it be forwarded for some weeks.

**When another sign-in service comes on the same day,** nobody would be found by their address: each of them would be somebody new, or stay outside. Give the
installation a list of both addresses before that. It is a table as text (CSV) with two columns, the address of before and the one of now. A first line with titles may
be there, and the separator may be a comma, a semicolon, a tab or `|`.

```csv
before,now
mia@before.example,mia.meier@shop.example
ben@before.example,ben.okafor@shop.example
```

1. Look first. The command says what would become of the list, and changes nothing:

   ```sh
   kubectl exec -i deployment/platform-api --namespace nexgile-platform-api -- \
     bun src/admin/cli.ts installation addresses - --operator you@shop.example < addresses.csv
   ```

   On [one machine](#on-one-machine) it begins with `docker compose exec -T platform-1`, and the rest is the same.
2. Give it once more with `--sure`. Nobody is signed out, and nothing stops.
3. Change the sign-in service, as in [the part before this one](#another-sign-in-service). It has to say the new addresses, as verified ones.

All lines are changed or none, and the list can be given again. Invitations that nobody has taken yet are for the new address from then on, with the link that they have.
The audit log has an entry `installation.addresses_changed` with the accounts and with the address that `--operator` names.

| What it says | What it means |
|---|---|
| "another account here has the new address already" | Somebody else, or the same person, who came with it before the list was given. Their two accounts stay two: give the new one its roles, and close the one of before. The command ends with 1 |
| "have no account here" | They have never signed in, or their account is closed or deleted. An invitation for them is counted in its own line |
| "have the new address already" | They have come since, or the list was given before |

**What it does not reach:** a second provider under [single sign-on](single-sign-on.md) and the [directory](directory.md) of the organisation say the new addresses themselves. Who gets the
warnings of the installation (`alert_recipients`) stands in its file. Addresses that somebody has written into a text, a rule or another system stay as they are. A Runtime has people of its own and takes
[the same list](../agents/change-sign-in.md#everybody-has-another-email-address).

## Another address

Your company has another name, so the installation gets another domain. It stays the same one: nothing of its data, its keys and its record is touched, and links that it writes from then on
lead to the new address. Who else knows the address has to hear the new one, and some of it before the change.

**Before.** Nobody can sign in at the new address until your sign-in service sends people back there. It takes several addresses, so add these beside the ones of before:

| Where | What to add |
|---|---|
| The company's sign-in service | `https://app.<new domain>/api/v1/auth/callback` |
| [Single sign-on](single-sign-on.md) of the organisation | With OpenID Connect `https://app.<new domain>/api/v1/auth/sso/oidc/callback`. With SAML the provider takes one address: change it in the same hour as the domain |

**The change.** Take an evening for it. In a cloud account, write the new `domain` into the file of the installation. `tofu plan` then shows a new zone, new certificates, another domain for mail, and the new address in the
rules of the two buckets and in the settings of the platform. It shows no database, no bucket and no key: stop when it does. The new zone has other name servers, so the order is the one of a new installation:
the zone first, then whoever owns the domain delegates it, then everything ([step 3](#3-the-ground-and-your-domains) and [step 5](#5-everything-else)). Then the files of the web app once more with the new names
([the web app](#the-web-app)). From the first apply until the certificates are there nobody gets in. On [one machine](#on-one-machine): the new name in `.env`, a certificate for it, and
`docker compose up -d --wait`.

**After it**, each as its page in the settings shows it now:

| Who knows the address | What to enter there, and what happens until then |
|---|---|
| Everybody's browser | Nothing. People sign in once more, because a browser keeps a sign-in for one address, and switch the messages on their screen on again |
| [The GitHub App](github-app.md) | Its callback, setup and webhook addresses. Until then Nexgile does not hear of a push or a pull request |
| Webhooks that somebody made by hand, at [GitLab, Azure DevOps, Bitbucket](git-hosts.md) and for projects of a tracker | The address. The secret stays |
| [People's own accounts at a Git host](git-server.md), [data connections](data-connections.md), meetings, and systems where your IT has registered Nexgile | The address to which people come back. Who is connected already goes on |
| [The directory](directory.md) | The base address. Until then nobody new comes, and nobody who leaves goes |
| [Slack](slack.md) and [Microsoft Teams](teams.md) | The address in the app |
| Whatever starts an [automation](automations.md) by its address | The same address with the new name in it |
| The app on people's computers, and [assistants that connect over MCP](../specs/mcp.md) | They are connected once more, with the new address |
| [Your own machines](own-machines.md) | `server` in the settings of each, and start it again. It stays the same machine, with its workspaces. Until then it gets no work, and `nexgile-machine status` says why |
| [Runtimes](../agents/connect-studio.md) that are connected | `studio.address` in the settings of each |
| Clouds that [trust this installation](cloud-sign-in.md) | With `PLATFORM_IDENTITY_ISSUER` of its own: nothing. Without it, the new address as the issuer in each cloud |

By itself it goes on with the webhooks that Nexgile made at trackers, which it makes again within a day, and with systems where it registered itself: the next person who signs in there makes it do so once more, and whoever
is signed in stays so. It tells Figma the new address within a week, and asks for changes of the frames once a day until then.

Let the old name lead on to the new one for some months. Pages: a permanent redirect to the same path, so that links in emails, pull requests and documents work. What other systems send does not follow a redirect everywhere: pass it on to the platform, or enter the new address there first.

## Versions

A version is a state of `main` with a name: the year, the month and the repairs since, such as 2027.1.0. The card **An installation of your own** shows which one runs, until when it is supported and
which ones there are, once an Owner or Admin lets it ask our update service. The list is `apps/platform-api/src/modules/installation/versions.json`.

| | |
|---|---|
| **How long one is supported** | Six months from its day: it gets repairs of security holes and of mistakes that lose data |
| **What a version can follow** | Each of the three before it, in one step. From an older one, take the one in between first; the card says which |
| **Back** | By one version, at any time, without restoring anything. What was written meanwhile stays |
| **What we check before a version gets its name** | `bun scripts/deploy/installation-versions.ts check`, below |

**How an update goes**, in a cloud as on one machine: the images, then the tables, then the copies of the platform one after the other, then the web app. The version that runs works with the tables of
the next one, which is also why the way back needs no restore. A step that fails stops the update, and the version that runs goes on.

In a cloud account, copy the two images of the version into your registry as in [step 4](#4-the-images), and then:

```sh
platform_image='<registry of platform-api>@sha256:<digest>'
bun infra/single-customer/first-start.ts database --cloud aws --migrate-only --image "$platform_image"      # the tables; or --cloud azure
tofu apply -var-file=customers/shop1.tfvars       # with both new digests in that file: the copies of the platform, one after the other
```

and the files of its web app as in [step 7](#7-the-database-and-the-first-start). Back is the same without the first line: the two digests and the web app of the version before.
Add the files of the new version to those that are there, and delete none below `assets/`: a page that was open before the update loads the rest of its own code from there. Files of versions that
you will not go back to can go a day later.

On one machine, unpack the version into the same folder, which changes nothing yet, and say:

```sh
sh update.sh 2027.1.1        # forwards, and in the same way back: sh update.sh 2027.1.0
```

The platform answers all the time. A page that was open before the update works on with its own version: the front door serves the code of the version that lies beside the new one in `versions/` too.
The front door is shut once for about half a second, which a page that is open bridges by itself, and the workspaces run on. A message that somebody
sends in that very moment is refused: the page says so, and the words are back in the box.

**Three versions back to today.** The check takes each of the three versions before with its own code, fills a database with it as people would, records the answers of its API, brings the database to
this version and asks the same questions again: nothing may be missing or different. Then the version before starts on the new tables and has to answer and write as well.

```sh
TEST_DATABASE_URL=<admin url> bun scripts/deploy/installation-versions.ts check          # or: name 2027.1.1, which also writes the list
```

## Watching

The cloud itself watches the installation and writes an email to `alert_recipients`. Nothing of it goes to us. `tofu output watched` lists
what it looks at:

| The email says | What it means | What to do |
|---|---|---|
| `app-answers` | `https://app.<domain>` did not answer three looks in a row, from several places in the world | `kubectl get pods --namespace nexgile-platform-api`. Pods that do not run: `kubectl logs deployment/platform-api --namespace nexgile-platform-api` names a wrong setting or a secret in its first lines. All run: look at the front door and the domain |
| `database-answers` (Azure) | The database does not answer | Azure's page of the server says whether it repairs it by itself. With a standby (`medium`, `large`) that takes one or two minutes |
| `database-event` (AWS) | The database changed over to its standby, failed or ran out of space | After a change-over nothing: the platform connects again by itself. Otherwise the event names the reason |
| `database-storage` | Less than a tenth of the disk is free | The disk grows by itself up to `database_max_gb`. Raise that number in the file and apply |
| `database-cpu` | The database used more than 85 percent of its processors for a quarter of an hour | Once is no reason. Every day: take the next `database` in `sizes` and apply in a quiet hour |
| `backup-failed` (AWS) | A backup, or its copy in the second region, was not made | AWS Backup, **Jobs**, says why. Start one by hand until it works: you are without a copy from that day |
| `failed-requests` (Azure) | More than 5 of 100 requests failed for a quarter of an hour | As `app-answers`. `part-not-healthy` at the same time says that Azure itself has a problem |
| `part-not-healthy` (Azure) | Azure says that one of the parts is not well | Azure's **Service Health** says what and until when |
| The budget | 50, 80 or 100 percent of `monthly_budget_usd` is used, or will be at the end of the month | Compare with [the table](#what-it-costs-in-a-month). Most of it is open workspaces: `max_hosts`, and the [limits of the organisation](limits.md) |

To see more, send the numbers of the platform to a monitoring of your own (`telemetry_endpoint`, over OTLP). It never gets texts of
chats or code. [alerts-and-incidents.md](alerts-and-incidents.md) has the rules that we use for the hosted product, to copy from.

**Once a year**, look at two dates: the client secret of your sign-in, which most identity providers let end, and the
certificate between the platform and the workspaces, which ends ten years after the first start
([a new one](../runbooks/runner-tickets.md#runner-ca-expiring)).

## Backup and restore

**In a cloud account** the cloud keeps the copies. On AWS the database can be put back to any minute of the last 14 days, and to one minute of each of the last 35; on Azure to any minute of the
last 35. The files have versions. With `backup_region` a second copy of both is kept there. The steps are the ones of the hosted product ([backups.md](backups.md), [the runbooks](../runbooks)); for
one installation the drill restores into a throwaway copy and checks it. Do it once before people rely on the installation, and then twice a year. The drill against a real cloud stands in #2294.

**On one machine** the installation keeps, by itself:

- **the database:** a whole copy each day, seven of them, and everything in between from its log, at the latest five minutes after it was written. They stand in a volume beside the database. Name a
  folder of another machine in `.env` (`COWORK_COPIES_IN`): a copy on the same disk goes with the disk. `docker compose ps` shows the service `copies` as unhealthy when the newest copy is older
  than 26 hours;
- **the files:** each version of a file for 35 days after it was replaced or deleted.

Keep yourself, in the place where your company keeps its secrets: `.env`, `platform.env`, `machine/` and `secrets/`. The key in your key service opens what is sealed in the database: without it no
copy is of use. What stands on the disk of a workspace and was not pushed is in no copy ([your own machines](own-machines.md)).

| What happened | What to say |
|---|---|
| Something was deleted or changed by mistake | `docker compose stop`, `docker compose run --rm restore '2027-01-01 09:30'`, `docker compose up -d --wait`, `docker compose run --rm files-back '2027-01-01 09:30'` |
| The disk of the database is broken | `docker compose stop`, `docker compose run --rm restore latest`, `docker compose up -d --wait`. Until then the database does not start: an empty one would write over the copies |
| The restore was the mistake | `docker compose stop`, `docker compose run --rm restore undo`, `docker compose up -d --wait` |
| Nothing. You want to know whether the copies are good | `docker compose run --rm drill`, while everybody works |

The time is UTC unless it names another zone. What was there before a restore stays beside it until the next one. After a restore everything is as it was at that time, also what somebody asked you to
delete since then: do that again. A workspace that was made since then is not known any more, and its machine puts it away.

**The drill** brings the newest copy and the log back in a place of its own, counts the rows of every table there and in the database that runs, and fails when a table is missing or one row in a hundred
is. Do it each month, and before an update.

## What it costs in a month

Worked out on 1 January 2027 from the price lists that both clouds publish, in US dollars, without tax and without a discount:

| Size | People | AWS, Frankfurt: nobody works | a usual month | Azure, Frankfurt: nobody works | a usual month |
|---|---|---|---|---|---|
| `small` | 50 | 669 | 1,126 | 1,559 | 2,130 |
| `medium` | 250 | 1,185 | 3,344 | 3,340 | 6,164 |
| `large` | 1,000 | 2,173 | 10,593 | 4,415 | 16,831 |

- **A usual month** is an assumption: everybody works 20 days and has a workspace open for 4 hours of each. Most of the money is the machines for
  open workspaces, so somebody who leaves theirs open costs more than somebody who works a lot.
- **Azure costs more when nobody works**, because it always keeps the first machines for workspaces (`min_hosts`) and its front door has a
  fixed price of about 330 dollars.
- **Not in it:** the AI models, which you pay to whoever runs them, and our price for the product.
- Without a second copy in another region (`backup_region` left out) it is a little less.

Prices change. This prints the same table, line by line, from the lists of today, for any region:

```sh
bun scripts/single-customer-cost.ts --cloud aws --region eu-central-1 --size medium
```

## A region without one of the services

Not every region sells everything. The command above is the quickest look: a part that the region does not have has no price there, and the
command stops and names it. A plan does not notice it; an apply stops at that part and goes on once you changed the file.

| Missing in the region | What to do |
|---|---|
| The mail service | `mail = { service = "own" }` or `"none"` in the file. Everything else stays |
| The second region takes no copies, or opens on request only (on Azure for example Germany North) | Another `backup_region`, or none: then the copies stay in the first region, in other buildings of it |
| The machines for workspaces | Another `host` in `sizes`. If the cloud has none there that can run a virtual machine inside (AWS) or sandboxed pods (Azure), the region cannot hold workspaces: take another one. We do not run them with less separation |
| Two zones | The region cannot hold an installation: the database needs a second building for its standby |
| The kind of machine for the database | Another `database` in `sizes`, of the same family one generation before |

## Who does what

"You" is the customer, or whoever runs the installation for them.

| What | We | You |
|---|---|---|
| The account at the cloud and its bill | Ours only if the contract says so | yours |
| The modules, the images, the migrations, this page | make and test them | |
| Building it, steps 1 to 9 | help, or do it with an access that you give and take back | do it |
| Domains and their delegation | | yours |
| The company's sign-in | | its client, its secret, who may use it |
| Secrets | name them; never see one | fill them, change them |
| The first Owner, and everybody after | | invites them |
| A new version | publish it, say what changes, [support it for its time](#versions) | choose when, and do it |
| Watching, and getting up at night | answer questions in the time of the contract | read the warnings and act |
| Backup and the drill | say how | do it |
| Whom it talks to outside | keep the list true | switch what you do not want |
| A weakness in the product | tell you, and publish a version | install it |
| The data in it | have none of it, and no way in | yours. What the law asks of whoever keeps data is yours too |

If you need help with something that has happened, send us the reference that the page shows, not a copy of the data.

## Not part of this

- **Google Cloud and Oracle Cloud.** The modules exist ([cloud-providers.md](../cloud-providers.md)), but nobody put them together for one
  customer yet.
- **Several servers of your own without a cloud.** [One machine](#on-one-machine) holds everything, and when it stops, the installation stops. Workspaces may run on
  [machines of your own](own-machines.md) in any installation.
- **More than one organisation.** That is the hosted product.
