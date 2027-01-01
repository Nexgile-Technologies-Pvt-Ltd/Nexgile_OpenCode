# An installation for one customer (CTL-10)

Most customers use the hosted product at one cloud for every organisation. Some may not share a database with
anybody, or need everything in their own cloud account. The product's parts run there too; this page is the described
offer: **who runs it, how it is updated, and how it reaches the company's network.**

> **Status.** The platform side (the one-organisation mode, the outgoing-connection list) runs and is tested. The
> infrastructure is the same `infra/tofu` modules the hosted product uses, composed for one customer. A **real**
> installation in a real cloud account — the first owner's one-time link, the closed-off walk, the upgrade and the
> restore drill against live infrastructure — costs money and real accounts, so it stands with its steps in the owner
> issue [#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294). Where a step below was
> tried only against a made-up service, it says so.

## What an installation is

One customer gets its own:

- **database** (PostgreSQL), **object storage**, **keys** (a key management service), **secrets**, **container
  registry**, the **platform** (platform-api and the web app) and the **runners** that run workspaces, a **domain**
  with TLS, and **mail** — all in one cloud account, the customer's or ours.
- The platform runs in **single-organisation mode** (below): one organisation, the customer's own sign-in, no sign-up.
- Everything the installation sends out is on a **named list**, each with a switch, so nothing goes home that the
  customer did not allow.

It is the same product, the same images and the same code as the hosted one. Nothing is forked.

## The infrastructure (`infra/tofu`)

The hosted environments are written for [OpenTofu](https://opentofu.org) as modules, one implementation per cloud
(`aws`, `gcp`, `azure`, `oci`), chosen by a setting (`cloud`); see [`infra/tofu/README.md`](../../infra/tofu/README.md)
and [infrastructure.md](infrastructure.md). A single-customer installation is the same modules, composed the way
[`infra/tofu/envs/staging`](../../infra/tofu/envs/staging) composes them, with **one small file of values for each
customer** (the customer's name, domain, region, sizes, budget and the list of addresses it may reach). **AWS and
Azure first**, because those two clouds have every module an installation needs (`network`, `kms`, `secrets`,
`registry`, `object-storage`, `postgres`, `cluster`, `api-service`, `runner-hosts`, `dns-tls`, `budgets`).

`tofu validate`, `tofu plan` against made-up (mocked) providers, and the policy checks (`trivy config`) run without a
cloud account, so a change to the composition is checked before it ever touches real infrastructure. Applying it to a
real account is #2294.

## The platform in single-organisation mode

Set `PLATFORM_SINGLE_ORG=1` ([platform-api.md](platform-api.md)). It is a **setting of the installation, not a
feature switch** — it is how the product runs for one customer, and it is on from the first start. What changes:

- **No signing up.** A first sign-in makes an account only for someone the organisation has already **invited**
  (members join the one organisation by invitation). Everyone else is refused with `signup_closed`. People who already
  have an account still sign in.
- **No second organisation, no personal space.** `POST /api/v1/orgs` and `POST /api/v1/me/personal-space` answer
  `403 single_org`. The one organisation is set up when the installation is built.
- **The company's sign-in.** Point `PLATFORM_OIDC_*` at the customer's identity provider; with
  [single sign-on](single-sign-on.md) the organisation can require it. Links and text use the customer's domain
  (`PLATFORM_PUBLIC_URL`).
- **Everything else is unchanged.** The same sign-in, roles, permission modes, approvals, limits and the same audit
  log as the hosted product. A test (`apps/platform-api/test/single-org-mode.integration.ts`) runs both modes against
  the same database and fails if the mode leaks into the hosted product, or if the guards are taken out.

The first owner is bootstrapped from a one-time link when the installation is built. That link needs a real
installation to try end to end, so its steps are in #2294; until then it is marked "tried with a made-up service".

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
| Your mail server | Invitations, codes and messages, with their text | the platform | `PLATFORM_SMTP_URL` | on | `mail` |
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

## Versions: update, check, go back

An installation gets a new version the way the hosted product deploys ([deploy.md](deploy.md)): the same images,
pinned by digest, and the database migrations (`packages/db`). The order is: push the images, run the migrations
(forward-only; each is written so an older platform keeps running while it applies), then move the platform to the new
images. To **go back**, move the images back; a migration is written so the previous version still reads the schema.
Migrations are tested from the **last three versions** forward to today, and one version back, in CI against a database
of the machine (`bun run test:platform`); the real upgrade and rollback against a live installation are in #2294.
How long an old version is supported and the exact windows are the customer's contract.

## Watching, backup and restore, and the monthly cost

- **Watching.** The same metrics, traces and alerts as the hosted product ([alerts-and-incidents.md](alerts-and-incidents.md),
  [the collector](../../infra/tofu/modules/otel-collector)), pointed at the customer's own backend or ours by setting.
- **Backup and restore.** The same daily database dump, point-in-time recovery and the restore drill
  ([backups.md](backups.md), [the runbooks](../runbooks)); for one installation the drill restores into a throwaway
  copy and checks it, as staging's weekly drill does. The real drill against a live installation is #2294.
- **What it costs a month.** Worked out from the cloud's price list of the day for the installation's sizes: the
  database instance and storage, the cluster's nodes, the object storage, the egress, the keys and the load balancer.
  The `budgets` module sets a monthly budget and alerts at 50, 80 and 100 percent. A worked example for a small
  installation belongs in #2294, where real prices and sizes are known.

## Who does what

| Step | We (Nexgile) | The customer |
|---|---|---|
| The cloud account | — | provides it (or we host in ours, by contract) |
| The infrastructure (`tofu apply`) | provide and run the modules | approve the account, the domain and the sizes |
| The domain and TLS | the `dns-tls` module | delegates the domain |
| The identity provider | wire `PLATFORM_OIDC_*` | provides the company sign-in |
| The first owner | the one-time bootstrap link | opens it, invites the rest |
| Secrets (keys, tokens) | name them; never see the values | set the values in the secret store |
| Updates | publish images and migrations | choose when to apply (or we do, by contract) |
| Watching, backup, the restore drill | provide and run | choose where telemetry and backups go |
| The outgoing-connection list | provide it, keep the guard green | approve which addresses are allowed |

## Not part of this

A **real** installation — a real cloud account, real money, the end-to-end closed-off walk, the live upgrade and
restore — stands in the owner issue [#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294)
with its steps. This page and the settings above are "tried with a made-up service" until somebody runs them for real.
