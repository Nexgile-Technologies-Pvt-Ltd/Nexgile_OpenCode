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

## Nothing goes home: the outgoing connections

An installation reaches **only** the addresses the customer allows. Every outbound connection the platform makes for
itself is listed and checked by [the doors of Cowork](../security/doors-of-cowork.md) ("Calls that the platform makes
for itself"), and a guard (`scripts/__tests__/doors-of-cowork.test.ts`) fails when a new one appears without an entry.
The connections, each with the setting that turns it off or points it elsewhere:

| What it reaches | Why | Setting |
|---|---|---|
| The **AI model** provider | the agent's model | the organisation's AI connection; none set, no model reached |
| The **Git host** (GitHub, GitLab, Azure DevOps, Bitbucket) | connected repositories, pull requests, webhooks | `GITHUB_API_URL` and the per-host base URLs; none connected, none reached |
| The **identity provider** | sign-in (OIDC) | `PLATFORM_OIDC_ISSUER` |
| **Object storage** | uploads, exports | the cloud's own endpoint, inside the account |
| **Mail** (SMTP) | sign-in codes, invitations, notifications | `PLATFORM_SMTP_URL`; none set, no mail (see the no-mail corner case) |
| **Telemetry** (OTLP) | metrics and traces | `NEXGILE_OTEL_ENABLED` / `OTEL_EXPORTER_OTLP_ENDPOINT`; off, nothing exported |
| **Push notifications** | the desktop and mobile apps | off unless configured |
| The **open database of weaknesses** | the known weaknesses of packages, as whole files once a day; no name of a package is sent | `ADVISORIES_URL`: a mirror of your own, or empty for none |

A **workspace's** own outbound traffic goes through its egress gateway and the organisation's
[allowed addresses](allowed-addresses.md); a runner reaches only its gateway, the internal listener and the collector
([runner-hosting.md](runner-hosting.md)). The installation is meant to run in a network that lets **only the named
addresses** through (for example the model and the Git host). The walk that proves nothing else is tried — the
[long walk of LST-1](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2401), run in a locked-down
network with the gateway's log read afterwards — needs the whole product running closed off on one machine; LST-1 is
not finished yet, so that walk stands in #2294.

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
