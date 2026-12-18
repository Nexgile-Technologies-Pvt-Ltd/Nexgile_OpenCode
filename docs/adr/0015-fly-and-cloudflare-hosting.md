# 0015. Nexgile's own staging on Fly.io, behind Cloudflare

- Status: Proposed
- Date: 2026-12-17
- Decision: D15
- Decided by: Aryan (owner)
- Decision record:

## Context

D2 (ADR 0002) names four clouds, and `infra/tofu/envs/staging` builds staging on the first of them. On 2026-12-16 it was applied to AWS: an EKS Auto Mode cluster, RDS for PostgreSQL 16, S3, CloudFront, KMS and Secrets Manager. It worked, and it cost about US$11 to US$12 a day while four people used it. Most of that is fixed: the cluster's control plane, the NAT gateway, the database instance, a node for each pool and two load balancers.

On 2026-12-17 Aryan asked to leave AWS: "I want to move out of aws and use fly.io", and then "Stop AWS and remove all AWS resources so that I will not have billing", "deploy completely with Fly.IO and make sure any CDN should be with cloudflare".

What the code assumed until then:

- `apps/platform-api/src/config.ts` requires `NEXGILE_CLOUD` in staging and production, and knew `aws`, `gcp`, `azure` and `oci` (and `local` for development).
- Workspaces run through the `kubernetes` runner provider (`apps/platform-api/src/modules/runners/providers/kubernetes-host.ts`), behind the `RunnerHost` interface of OPS-11.
- platform-api had no public address of its own: the CDN reached it over a private network, so `X-Forwarded-For` could be trusted by counting proxies (`PLATFORM_TRUST_PROXY_HOPS`).

What Fly.io is, where it matters here:

- A Machine is a Firecracker microVM, the same boundary D2's AWS row uses for a runner.
- Every app with a public service has a public address (`<app>.fly.dev`), and Fly.io has no list of allowed callers for it.
- Apps of one organisation share a private network. A volume lives on one physical server, with daily snapshots.
- It has no key service, and its network policies cannot name a destination, which RUN-06 needs to hold a runner's outbound traffic to its egress gateway.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| (a) Stay on AWS, run lean | About US$350 a month for staging, mostly fixed | Staging exercises the same modules production will use | The cost the owner asked to stop |
| (b) Fly.io for the service, the database and (later) the runners; Cloudflare in front | About US$25 a month before runners; a new cloud name in the configuration, an edge secret, a new runner provider | A staging that costs little while idle, on microVMs from the start | The database is ours to run; no key service; workspaces wait for the runner provider; the four clouds' modules are no longer exercised by staging |
| (c) As (b), with Fly.io's managed PostgreSQL | About US$38 a month more | Failover and point-in-time restore | Its admin user is not a superuser, so the roles and row-level security of ADR 0007 need proving there first |
| (d) Fly.io for the service only, runners staying on AWS | Both bills, and a link between the two | Workspaces keep working during the move | AWS's fixed costs stay, which is what the move is for |

## Recommendation

Option (b), in this order, each step checked before the next:

- **The service.** platform-api runs as one Fly.io app from `infra/Dockerfile.api`, with `NEXGILE_CLOUD=fly`. The cloud name only fills defaults, as for the four clouds: storage `s3` (Tigris, with `OBJECT_STORAGE_ENDPOINT`), the key provider `local`, and the runner provider `fly-machines` (Runners, below); until it has its settings, workspace routes answer 503 as they did before OPS-11.
- **The database.** PostgreSQL 16 on its own Machine with one volume (`infra/fly/staging/db`), with no public address. Every network connection needs TLS and a SCRAM password; the superuser connects only from inside the Machine. (Changed on 2026-12-18 by the owner's decision: the database has a public address for two developers' logins, and their connection strings and staging's master key are in the repository, so that a developer's machine needs no database. What that exposes and how to end it is in [docs/cloud/fly.md](../cloud/fly.md#the-databases-public-address). A relay on port 443, added the same day, passes that port on for a machine that can only send HTTPS out, such as a Claude Code web session ([the relay](../cloud/fly.md#the-relay-on-port-443)).) The data comes from RDS by `pg_dump` and `pg_restore`, and the move counts as done only when every table's row count and content hash, the schema, the sequences, the roles, the grants and the row-level-security policies are equal on both sides.
- **The edge.** Cloudflare serves the web app and the frames site and passes the API paths to Fly.io. Because the app's own address is public, the edge sends `X-Nexgile-Edge-Secret`, and the public listener refuses every request without it (`PLATFORM_EDGE_SECRET`, `apps/platform-api/src/http/middleware/edge-secret.ts`); `/healthz` and `/readyz` are the only exceptions. This is what keeps `PLATFORM_TRUST_PROXY_HOPS` honest on a host without a private path from the CDN.
- **Secrets.** Fly.io's app secrets hold what Secrets Manager held. They reach the service as environment variables, which D2's clouds avoid with mounted files.
- **Runners.** A `fly-machines` binding of `RunnerHost`, one Machine and one volume per workspace. It is accepted only when a test shows that a runner can reach nothing but its egress gateway.
  Built on 2026-12-17 (`apps/platform-api/src/modules/runners/providers/fly-machines-host.ts`): a runner Machine and a gateway Machine per workspace, in two apps. The test was run on Fly.io that day and is recorded in [docs/cloud/fly.md](../cloud/fly.md#what-was-measured-17-december-2026): as the runner's user, a runner reached its gateway's port and nothing else. The same was read again on one of staging's own runners once the provider was deployed, with platform-api's internal listener as the one other address it reached. What holds it is a firewall inside the runner's own microVM, set by root before the runner starts, with Fly.io's port-only network policy outside it. That is weaker than D2's clouds, where the rule is enforced outside the sandbox: a process that became root in the microVM would be held by the port policy alone. Whether that is enough is part of this decision.

## Decision

Not decided yet on #378; build the default under Until accepted. Aryan asked for it on 2026-12-17 (the two messages quoted in Context); this ADR becomes Accepted when a comment on #378 records that.

## Consequences

- Staging costs a fraction of what it did, and nothing in AWS is left to bill.
- **Workspaces ran on staging again only once the `fly-machines` provider existed** (built the same day). The four workspaces that existed on AWS were not carried over (the owner's choice); their rows remain.
- **A runner's network rule is inside its own microVM** (above, Runners), platform-api holds two Fly.io API tokens that can make and remove Machines in the two runner apps, and each runner's secret files rest in Fly.io's stored configuration of its Machine. There are no named volume snapshots: Fly.io's daily ones, kept 5 days, are the only copies of a workspace's files.
- **We run the database.** One server, no standby, no point-in-time restore: Fly.io's daily volume snapshots (kept 5 days) and our own dumps are the only copies. Minor versions are ours to apply (`infra/fly/staging/db/Dockerfile`).
- **Production cannot follow as it is.** `PLATFORM_KEY_PROVIDER=local` is refused in production, and Fly.io has no key service; a production on Fly.io needs a key service elsewhere or a new decision. D2's four clouds stay in the code for it.
- Staging no longer exercises `infra/tofu`. Its tests still run, but a fault that only a real apply shows (seven were found on 2026-12-16) will now be found later.
- The edge secret is one more secret to rotate (`PLATFORM_EDGE_SECRET_PREVIOUS` allows it without downtime), and anything that calls the service without going through Cloudflare is refused.
- Cloudflare's free plan limits requests that run a Worker (100,000 a day). Enough for staging; a number to watch.

## Issues this unblocks

OPS-02 (a staging that exists and costs little), OPS-03 (the deploy pipeline, which needs a target), OPS-11 (runner hosting, which gains a fifth binding).

## Until accepted

Staging on Fly.io behind Cloudflare; the four clouds of D2 stay in the code. `NEXGILE_CLOUD=fly` is accepted by platform-api, the edge secret is required with it in staging and production, and the `fly-machines` runner provider runs staging's workspaces, with the isolation recorded in docs/cloud/fly.md.

## How to revisit

Look at this again now that the `fly-machines` provider can be judged (is a firewall inside the runner's microVM, with a port-only policy outside it, enough to hold a runner to its gateway?), before any production is planned (the key service, the database's availability), and if staging's use of Cloudflare's free plan nears its limits. A changed decision gets a new ADR.
