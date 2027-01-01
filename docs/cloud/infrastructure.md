# Cloud infrastructure

The staging and production environments of Cloud and Specs: what they are made of, how they are built and changed,
who may do what, how each secret is set and rotated, and the addresses customers allow-list (OPS-02, #416). The code
is in [`infra/tofu`](../../infra/tofu/README.md); its README has every module's contract and the differences between
clouds. The desktop app uses none of this. The settings of an organisation as files of the same tools are another thing:
[settings as code](settings-as-code.md).

## Status

| Part | State |
|---|---|
| Module contracts, the four clouds' folders for the base modules, `envs/ops` | On `main`, tested on mocked providers ([infra/tofu/README.md](../../infra/tofu/README.md#status)) |
| The cluster on all four clouds, the CDN on AWS, GCP and Azure | On `main`, tested on mocked providers; the CDN's rules are replayed against `web:serve` |
| `api-service` and `runner-hosts` on AWS, `envs/staging` and `envs/production` | On `main`, tested on mocked providers; their internet egress is exception 1 of the [exceptions](../security/vulnerability-management.md#exceptions) |
| `api-service` on GCP and Azure, `runner-hosts` on GCP, Azure and OCI | On `main`, tested on mocked providers; their internet egress is exception 1, whose scope covers every cloud ([#416](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/416#issuecomment-7571016942)). OCI's runner hosts also apply Oracle's edited Calico and pull with a pull secret (OPS-17, [runner-hosting.md](runner-hosting.md#gcp-azure-and-oci-ops-17)); the pull user and its token are a [one-time step](#one-time-steps-by-cloud) |
| `object-storage` on OCI | On `main`, tested on mocked providers; it refuses CORS rules, which OCI has no setting for, and platform-api's storage user and key are a [one-time step](#one-time-steps-by-cloud) (both Proposed on [#416](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/416)) |
| `api-service` and `cdn-static-site` on OCI | On `main`, tested on mocked providers; `api-service`'s internet egress is exception 1, as on the other clouds. Before their first apply ([#580](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/580) D): where their certificates of OCI's Certificates service come from, what reads the bucket on OCI (until then the CDN refuses the site at plan), OCI WAF's stand-ins for AWS's managed lists, and the add-ons `cluster/oci` does not install ([infra/tofu/README.md](../../infra/tofu/README.md)) |
| `ci-access` on OCI | On `main`, tested on mocked providers, including the token exchanges it refuses; the confidential application and turning on deny policies are [one-time steps](#one-time-steps-by-cloud) for a person (option 1 of [#416](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/416), [#580](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/580)) |
| OPS-17's conformance environments for GCP, Azure and OCI, their workflow and the clean-up job | On `main`, tested on mocked providers and fakes; the first run waits on the accounts ([Conformance runs](#conformance-runs), #378) |
| Applying staging, then production | Waits on Aryan's AWS accounts ([#580](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/580) A); the launch check's `status` job, which runs in production, is a workflow change waiting there too (F) |
| OPS-06's backups on AWS: the `scheduled-job` module (the daily dump and staging's drill check), the database copies and `objects` replication on all four clouds, the dr-drill role, `envs/backup`, and `envs/dr` (the DR account's clean-up role) | On `main`, tested on mocked providers; applying them waits on the backup and DR accounts ([#580](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/580) A, [backups.md](backups.md)) |
| OPS-04's collector on AWS: the `otel-collector` module (its Pod Identity role, namespace, pod-reading role and secret files), wired into `envs/staging` and `envs/production`; the deploy applies its configuration and DaemonSet (`infra/observability/apply.ts collector`) | On `main`, tested on mocked providers; running it waits on staging and Grafana Cloud ([#580](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/580) A and D, [observability.md](observability.md#pipeline)) |
| The operator and read-only support roles, one-off tasks and the break-glass alert on AWS (the `access` module, OPS-02 step 8) | On `main`, tested on mocked providers; the tasks' admission policy also on a real API server ([One-off tasks](#one-off-tasks)). The people are Aryan's to name ([#580](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/580)) |

Sections marked **after apply** are filled in when staging, then production, is first applied. Anything marked
**Proposed** stays so until Aryan confirms it on #416.

## Where it runs

D2 ([ADR 0002](../adr/0002-runner-hosting.md)) supports AWS, Google Cloud, Azure and Oracle Cloud; each environment's
`terraform.tfvars` picks one with `cloud`. Nexgile's own environments run on **AWS in `us-east-2`**, with backups in
`us-west-2` (OPS-06). GCP, Azure and OCI each keep a conformance environment that a workflow applies, tests and destroys
(OPS-17).

A customer who wants everything for itself gets an installation in an account of its own, on AWS or Azure, built from the
same modules with one file of values: [An installation for one customer](single-customer.md) is its guide.

Each environment has its own account (AWS), project (GCP), subscription (Azure) or compartment (OCI):

| Account | Holds |
|---|---|
| `ops` | OpenTofu state (`nexgile-ops-tofu-state`), the organisation's audit trail and its bucket (`nexgile-ops-audit-logs`, kept 400 days) |
| `staging` | the staging environment |
| `production` | the production environment |
| `backup`, `dr` | OPS-06's copies (`envs/backup`: the dumps' bucket `nexgile-<env>-backups` with Object Lock, in `us-west-2`) and its disaster-recovery drills (`envs/dr`: the role of the hourly clean-up of drill copies, in `us-west-2`) |

## Components

One environment, by module. Every resource is tagged `nexgile:env`, `nexgile:service`, `nexgile:owner` and
`nexgile:cost-center` (OPS-08 reads costs by these tags).

| Component | Module | On AWS |
|---|---|---|
| Network: per zone a private, a public and a runner subnet; NAT with fixed addresses; flow logs | `network` | VPC, NAT gateways with Elastic IPs |
| Keys `data`, `workspace-secrets`, `backups`, rotated, each with a replica in the backup region (OPS-06) | `kms` | KMS, `alias/nexgile-<env>-<purpose>`; multi-Region keys with their replicas in `backup_region` under the same aliases |
| Secret entries, never with a value, each copied to the backup region (OPS-06) | `secrets` | Secrets Manager, `nexgile/<env>/<NAME>`, with a replica in `backup_region` encrypted with the data key's replica |
| Image repositories `platform-api`, `cloud-runner` and `cloud-backup` (OPS-06), immutable tags, scanned on push | `registry` | ECR, `nexgile-<env>/<image>` |
| Buckets `objects`, `exports`, `web-static`, `web-frames`; `objects` copied to the backup region (OPS-06) | `object-storage` | S3, public access blocked, SSE-KMS; `objects` replicates to `nexgile-<env>-objects-replica` in `backup_region` |
| PostgreSQL 16, no public address, 14 days of point-in-time recovery, daily snapshots kept 35 days, copies in the backup region (OPS-06) | `postgres` | RDS with automated backups replicated to `backup_region`, AWS Backup; standby and deletion protection in production |
| DNS zone, certificates, email records (SPF, DKIM, DMARC) | `dns-tls` | Route 53, ACM |
| Kubernetes (D2): one cluster, a system pool only | `cluster` | EKS Auto Mode |
| platform-api and the knowledge extract service | `api-service` | Pods on their own node pool, an internal load balancer |
| Runner hosts: one microVM pod and one volume per workspace | `runner-hosts` (OPS-11) | Node pool with `isolated-sandbox` |
| The web app and the frames site behind a CDN | `cdn-static-site` | CloudFront, AWS WAF |
| Monthly budget and alerts | `budgets` | AWS Budgets |
| GitHub Actions' deploy and launch-status roles, staging's dr-drill role (OPS-06) and the read-only drift role (OPS-03), by OIDC | `ci-access` | IAM roles |
| The daily database dump at 02:00 UTC, and staging's drill check, each a container run to completion (OPS-06) | `scheduled-job` | ECS Fargate task, EventBridge Scheduler, its own roles and security group; no ingress |
| The OpenTelemetry Collector, one pod per node, sending to Grafana Cloud (OPS-04) | `otel-collector`, and the deploy's `apply.ts collector` | Its own Pod Identity role reading three secrets, namespace `nexgile-observability`; a DaemonSet the deploy applies |

```
                      Browser
                         |
       HTTPS app.<domain>|                  HTTPS frames.<frames domain>
                         v                              |
        +------------------------------+                v
        | CDN + WAF  (cdn-static-site) |     +---------------------+
        | web-static bucket            |     | CDN: web-frames     |
        +------------------------------+     +---------------------+
              | /api/*, /mcp, /.well-known/*  (rate limit, body limit)
              v  TLS, inside the network
     +-------------------------------------------------- private subnets --+
     |  internal load balancer  -->  platform-api pods (api-service)       |
     |                               |  internal listener, TLS            |
     |                               |  (runner API, /metrics, operators) |
     |                               v                                    |
     |  PostgreSQL 16 (postgres) <-- platform-api only                    |
     |  knowledge extract service <-- platform-api only, no internet      |
     +--------------------------------------------------------------------+
     +--------------------------------------------------- runner subnets -+
     |  runner pods, one microVM each (runner-hosts)                      |
     |  reach only: the egress gateway, the internal listener, collector  |
     +--------------------------------------------------------------------+
              |                                      |
              v                                      v
     NAT, fixed addresses  --> internet      buckets objects/exports, secrets,
     (egress IPs below)                      keys, registry (cloud services)
```

## Network rules

- PostgreSQL accepts connections only from platform-api's identity; the runner subnets have no route to it.
- platform-api's internal listener (`PLATFORM_INTERNAL_PORT`) is on a private address that only the runner subnets and
  the collector reach. The public path never routes to it, and `/metrics` also needs `PLATFORM_METRICS_TOKEN`.
- **The internal listener uses TLS on every cloud** (D2): `api-service`'s `internal_tls` mounts the certificate and key
  that `PLATFORM_INTERNAL_TLS_CERT` and `PLATFORM_INTERNAL_TLS_KEY` name, and `api-service` refuses platform-api without
  it. `PLATFORM_INTERNAL_PLAINTEXT_OK` is never set.
- The API has no internet address: on AWS, CloudFront reaches its internal load balancer through a VPC origin, and
  OPS-13's edge (1,200 requests per minute per address, 50 MB bodies) is in the CDN's web ACL.
- Everything leaves the private and runner subnets through NAT, so every outbound connection comes from one of the
  addresses under [Egress addresses](#egress-addresses).
- Nobody connects to the database by hand. Operators change data only through [one-off tasks](#one-off-tasks) of
  platform-api's image, which run as platform-api's own pod, and restore it into new instances through the cloud's API;
  the operator role may not open a session on any host (an explicit deny).

## Building an environment from nothing

In this order. Steps 1 and 3 need Aryan; the rest is the engineer applying the environment, signed in through IAM
Identity Center with MFA.

1. **Accounts (Aryan, #378).** The `ops`, `staging` and `production` accounts in the AWS Organization; IAM Identity
   Center with the engineers' permission set, and the operators' and support's permission sets for the people Aryan
   names (#580); the `nexgile-break-glass` role in each account; the `ops` account as
   CloudTrail's delegated administrator (set from the management account, needed for the organisation trail).
2. **`envs/ops`.** Its first apply has no state bucket yet, so it starts with local state. `init -backend=false`
   is not enough (`plan` and `apply` then ask for `tofu init`), so a local backend stands in for `backend.tf` until
   the bucket exists; git ignores `*_override.tf`:

   ```bash
   printf 'terraform {\n  backend "local" {}\n}\n' > infra/tofu/envs/ops/backend_override.tf
   tofu -chdir=infra/tofu/envs/ops init
   tofu -chdir=infra/tofu/envs/ops apply
   rm infra/tofu/envs/ops/backend_override.tf
   tofu -chdir=infra/tofu/envs/ops init -migrate-state
   ```

   The last command moves the local state into `nexgile-ops-tofu-state` (its `backend.tf`). Delete the local state
   files (`terraform.tfstate*`) once `tofu -chdir=infra/tofu/envs/ops plan` shows no change.
3. **`envs/<env>`'s values.** `terraform.tfvars` holds the account id, `cloud`, the region, the CIDR range, the zones,
   `cluster.admin_identities` (the engineers' Identity Center role and `nexgile-break-glass`), `monthly_budget_usd` and
   `alert_recipients` (Aryan: the ops email and the on-call channel), `access` (the roles IAM Identity Center made for
   the operators' and support's permission sets, `arn:aws:iam::<account>:role/aws-reserved/sso.amazonaws.com/<region>/AWSReservedSSO_<set>_<id>`),
   and the domain names.
4. **First apply.** `kubernetes_manifest` reads the cluster when OpenTofu plans, so the cluster goes first:

   ```bash
   tofu -chdir=infra/tofu/envs/staging init
   tofu -chdir=infra/tofu/envs/staging apply -target=module.cluster
   tofu -chdir=infra/tofu/envs/staging apply
   ```

5. **DNS.** `tofu -chdir=infra/tofu/envs/<env> output` gives the zone's name servers; Aryan delegates `<domain>` to
   them from `nexgile.com`. On GCP and OCI the zone is signed with DNSSEC (on Azure after the step below), so its DS
   record goes to the parent as well; on AWS the zone is not signed. Certificates are issued once the delegation
   resolves.
6. **Secret values.** Set each entry as in [Secrets](#secrets). platform-api does not start until its secrets have
   values.
7. **Database roles.** Run [`infra/db/bootstrap-roles.sql`](../../infra/db/bootstrap-roles.sql) with the `postgres`
   module's admin credentials (`admin_secret_ref`), then set the four passwords with psql's `\password`
   ([infra/tofu/README.md](../../infra/tofu/README.md#database-roles)). Put the same passwords into `DATABASE_URL`,
   `DATABASE_SYSTEM_URL`, `DATABASE_MIGRATOR_URL` and the backup dump job's `DATABASE_BACKUP_URL`
   ([backups.md](backups.md)).
8. **Deploy** with OPS-03's `cloud-deploy.yml` ([deploy.md](deploy.md)), which migrates the database before it
   deploys.
9. **The break-glass alert.** Each address in `alert_recipients` gets an email from AWS Notifications asking it to
   confirm the subscription: confirm it. Subscribe OPS-04's paging to the topic in `tofu output break_glass_alert_id`
   (Grafana IRM's Amazon SNS integration gives the HTTPS address to subscribe; it is set by hand so that it never enters
   the state). Then take the `nexgile-break-glass` role once and check that the page and the email name you within five
   minutes ([The break-glass alert](#the-break-glass-alert)).
10. **Record** the environment's egress addresses below, the database role check and the break-glass check under
   [Records](#records).

**Workspaces (OPS-11).** platform-api runs no workspace until `api.runner_image` names the `cloud-runner` image by
digest (creating one answers 503 `runner_provider_not_configured` until then). Setting it gives platform-api the
`kubernetes` runner provider's settings ([runner-hosting.md](runner-hosting.md#the-kubernetes-binding-ops-11-m2):
the image, the runners' namespace, the region, the key of workspace volumes, its own internal listener's URL) and two
more secrets, `RUNNER_TLS_CA` and `RUNNER_TLS_CA_KEY`. platform-api does not start on an empty secret, so in this
order: set `api.runner_image`; create the two entries
(`tofu apply -target=module.secrets.aws_secretsmanager_secret.this -target=module.secrets.aws_secretsmanager_secret_policy.this`);
set their values ([Secrets](#secrets)); `tofu apply`. Runners also need the environment's collector, or
`telemetry = false` where there is none yet ([below](#staging-alone-until-it-is-tested)): a runner pod has no
resolver, so the provider refuses to start a runner whose collector name does not resolve. A start with no runner
host up took 195 s on staging, so staging sets `RUNNER_START_TIMEOUT_SECONDS` to 420. On EKS the runner's command sandbox gets no user namespace in the Nitro Sandbox's guest, so a workspace started and
could not be used. `runner_hosts.runtime.guest_user_namespaces = true` gives each runner pod one privileged init
container that sets the pod's own guest kernel, moves the runners' namespace to the `privileged` Pod Security level
under an admission policy that admits that container alone, and sets `RUNNER_K8S_GUEST_USER_NAMESPACES` for
platform-api. Staging sets it; production does not until OPS-11's owner has reviewed it
([runner-hosting.md](runner-hosting.md#what-d2-named), #437).

### Staging alone, until it is tested

**Since 17 December 2026 staging does not run on AWS.** It moved to Fly.io behind Cloudflare ([fly.md](fly.md),
[ADR 0015](../adr/0015-fly-and-cloudflare-hosting.md)), and what this section's values had built in the account
`nexgile-staging` was removed the same day, on the owner's word
([how](fly.md#the-move-from-aws-17-december-2026)). The section stays as the record of how a lean staging ran on AWS
from 16 to 17 December 2026. `envs/staging/terraform.tfvars` still holds those values. Applying it would build the
infrastructure again, but not a working staging: the two images it names went with the registry, the break-glass
role it admits was deleted, every secret would be empty, and the state bucket of step 2 is gone.

Aryan decided on 2026-12-15 to run staging alone until it is fully tested: no `nexgile-ops`, `nexgile-production`,
`nexgile-backup` or `nexgile-dr` account yet, and a lean staging. The committed values do this:

- **One account.** `nexgile-staging` is the only member account of the AWS Organization (IAM Identity Center needs the
  Organization). `envs/ops` is applied in that account: its `terraform.tfvars` sets `organization_trail = false` (a
  trail for that account only, so step 1's delegated administrator is not needed) and `drift_environments = []`, so it
  makes no GitHub OIDC provider beside the one staging's `ci-access` makes (an account holds one per issuer) and the
  nightly drift check stays off. `envs/staging/backend.tf` is unchanged: the state bucket is in the same account, so
  one sign-in serves the backend and the provider.
- **No backup account.** Staging's `backups` sets `dump = false` and `dr_drill = false`: no daily dump job, no drill
  job or role, and no backup secrets. Production refuses `dump = false`.
- **No backups at all** (Aryan, 2026-12-16: the least that keeps the app running). Staging's `backups` also sets
  `copies = false` (nothing in `us-west-2`: no key replicas, secret replicas, `objects` replica or copies of the
  database's backups) and `snapshots = false` (no AWS Backup daily snapshot; RDS keeps its 1-day minimum of
  point-in-time recovery). Only the `postgres` module's AWS folder takes `snapshot_retention_days = 0`. Production
  refuses both.
- **No audit trail yet** (Aryan, 2026-12-16). Only `envs/ops`'s state bucket and its keys are applied
  (`tofu apply -target=module.state`); the trail, its bucket and its key are not. Until they are, the break-glass
  alert has no CloudTrail events to match, so step 9's check waits for the trail.
- **No collector yet** (monitoring comes later: the Grafana Cloud stack of #580 D). `telemetry = false`: platform-api
  and the runners are given no collector (no `NEXGILE_OTEL_ENABLED`, `OTEL_EXPORTER_OTLP_ENDPOINT` or
  `RUNNER_OTLP_ENDPOINT`, and no network rule from the runners to it). The collector's DaemonSet and Service come with
  the deploy ([observability.md](observability.md)), and without its Service the runners would not start. Production
  refuses `telemetry = false`.
- **Lean sizes.** `nat_gateways = "one"` (both zones leave through one NAT gateway, one fixed egress address;
  production refuses it) and `db.t4g.medium`.
- **The deploy.** `cloud-deploy.yml` builds a production web bundle on every run and stops when
  `NEXGILE_PRODUCTION_DOMAIN` and `NEXGILE_PRODUCTION_FRAMES_DOMAIN` are unset, so both are set to the planned names;
  nothing is deployed to production. The drift and DR workflows' variables stay unset.

When ops, backup, DR and production get their accounts, ops's two values go back to their defaults, staging's
`dump`, `dr_drill`, `copies` and `snapshots` to `true`, `envs/ops` is applied whole, and steps 1 to 10 apply as
written. `telemetry` goes back to `true` with the first deploy that applies the collector.

### One-time steps by cloud

Steps that OpenTofu's providers cannot do, run once per environment by the engineer:

| Cloud | Step |
|---|---|
| GCP | Before the first apply: `gcloud beta services identity create --service=sqladmin.googleapis.com`, which creates Cloud SQL's service agent; an instance with a customer-managed key needs it first. The modules turn on no API except Container Scanning, so turn on the ones they use: `gcloud services enable compute.googleapis.com container.googleapis.com sqladmin.googleapis.com servicenetworking.googleapis.com secretmanager.googleapis.com cloudkms.googleapis.com dns.googleapis.com artifactregistry.googleapis.com certificatemanager.googleapis.com storage.googleapis.com iam.googleapis.com iamcredentials.googleapis.com sts.googleapis.com billingbudgets.googleapis.com monitoring.googleapis.com`. |
| GCP | After the first apply: write the database admin password into the empty `admin_secret_ref` secret. |
| Azure | After the first apply: sign the zone with `az network dns dnssec-config create --resource-group nexgile-<env> --zone-name <domain>`, then add its DS record at the parent (the azurerm provider cannot turn DNSSEC on). |
| Azure | After the first apply: approve Front Door's private endpoint connections, which it asks for on the `web-static` and `web-frames` sites' storage accounts and on platform-api's Private Link Service (in the cluster's node resource group); Front Door sends them nothing until then. For each resource id: `az network private-endpoint-connection list --id <resource id>`, check that the pending request's message names the environment and Front Door, then `az network private-endpoint-connection approve --id <connection id> --description "nexgile <env>: Front Door"`. |
| OCI | Certificates: OCI issues no public certificates, so `certificate_names` stays empty until #416 decides where they come from. Until then `api-service` and `cdn-static-site` take a certificate already in OCI's Certificates service, by OCID, in the environment's region (Proposed). |
| OCI | Before platform-api's first start (Proposed on #416): create an IAM user for platform-api's storage, `nexgile-<env>-api-storage`, with `oci iam user create --name nexgile-<env>-api-storage --description "nexgile <env>: platform-api's storage"` (a tenancy with identity domains also asks for `--email`, unique in the tenancy: give the team's operations address, not a person's). Turn off everything but Customer Secret Keys: `oci iam user update-user-capabilities --user-id <user OCID> --can-use-console-password false --can-use-api-keys false --can-use-auth-tokens false --can-use-smtp-credentials false --can-use-db-credentials false --can-use-o-auth2-client-credentials false --can-use-customer-secret-keys true`. Add it to the group of the same name: `oci iam group add-user --group-id <object-storage's platform_api_identity> --user-id <user OCID>`. Create its key into a file only you can read, `umask 077; oci iam customer-secret-key create --user-id <user OCID> --display-name "nexgile <env> platform-api" > key.json`, then set its `id` (the access key) as `OBJECT_STORAGE_ACCESS_KEY_ID` and its `key` (the secret, which OCI returns only this once) as `OBJECT_STORAGE_SECRET_ACCESS_KEY` ([setting a value](#secrets)), and delete the file. OpenTofu makes neither the user nor the key, so the secret never reaches state. |
| OCI | Before the first runner starts (decided on [#570](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/570#issuecomment-7568619263)): OKE's nodes pull the runner image and Calico's with a pull secret made from a dedicated user's auth token ([runner-hosting.md](runner-hosting.md#gcp-azure-and-oci-ops-17)). Create the user, `oci iam user create --name nexgile-<env>-image-pull --description "nexgile <env>: OKE's image pulls"` (with `--email` in a tenancy with identity domains: the team's operations address). Turn off everything but auth tokens: `oci iam user update-user-capabilities --user-id <user OCID> --can-use-console-password false --can-use-api-keys false --can-use-auth-tokens true --can-use-smtp-credentials false --can-use-db-credentials false --can-use-o-auth2-client-credentials false --can-use-customer-secret-keys false`. Add it to the group of the same name, which may only read the environment's repositories: `oci iam group add-user --group-id <runner-hosts' runner_identity> --user-id <user OCID>`. Create its token into a file only you can read, `umask 077; oci iam auth-token create --user-id <user OCID> --description "nexgile <env> OKE image pulls" --query data.token --raw-output > token` (OCI shows it only this once), and set it as `nexgile-<env>-OKE_IMAGE_PULL_TOKEN` ([setting a value](#secrets)). Then write the Secret `nexgile-image-pull` into the runners' namespace and `kube-system` from that file, never on a command line: `jq -n --rawfile t token --arg u "<namespace>/<user>" --arg s "<region key>.ocir.io" '($t \| rtrimstr("\n")) as $p \| {apiVersion: "v1", kind: "Secret", type: "kubernetes.io/dockerconfigjson", metadata: {name: "nexgile-image-pull"}, data: {".dockerconfigjson": ({auths: {($s): {username: $u, password: $p, auth: ("\($u):\($p)" \| @base64)}}} \| tojson \| @base64)}}' > pull-secret.json`, then `kubectl apply --namespace nexgile-runners --filename pull-secret.json`, the same with `--namespace kube-system`, and delete both files. `<namespace>` is the tenancy's Object Storage namespace (`oci os ns get`) and `<user>` the user's name as the Console's profile menu shows it (`<domain>/<name>` outside the Default identity domain). Copy Calico's two images into the environment's registry as runner-hosting.md says. OpenTofu makes neither the user nor the token, so the token never reaches state. |
| OCI | Before the first apply of `ci-access` (decided on [#416](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/416)): a member of the tenancy's default administrators turns on IAM deny policies (Console: Identity & Security, Policies, then Actions, Policy settings). It is done once per tenancy and cannot be turned off; until then OCI refuses `ci-access`'s deny policy. Whoever applies `ci-access` is an administrator of the environment's identity domain, which holds its trust, users and groups. |
| OCI | Before the first deploy (decided on [#416](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/416)): in the environment's identity domain, create a confidential application, `nexgile-<env>-github`, allowed only the client-credentials grant and given no app roles. Pass its client id and the domain's URL as `oci_token_exchange`, and store its client id and secret as secrets of the GitHub environments `<env>` and `<env>-launch-status`. A job asks GitHub for its token with the domain's URL, without `:443`, as the audience. Rotate the secret every 90 days: regenerate it in the application, then update both GitHub environments. OpenTofu never creates the application, because the provider keeps its secret in state. |

## Conformance runs

[`.github/workflows/cloud-conformance.yml`](../../.github/workflows/cloud-conformance.yml) (OPS-17) runs on Mondays at
04:37 UTC and by hand (input `cloud`). For each of GCP, Azure and OCI one job, in the `conformance` environment, does
this with [`scripts/ci/cloud-conformance.ts`](../../scripts/ci/cloud-conformance.ts):

1. **Names the run.** `env = conf<run>`, where `<run>` is six letters and digits from the workflow run's id and attempt,
   and every resource carries `nexgile:expires`, 24 hours on. A missing or malformed variable stops the job here, named
   (never with its value). On Azure it also asks `checkip.amazonaws.com` for the job's own public address, the one
   address the run's Key Vault firewall admits (creating keys and secret entries are calls to the vault itself); without
   it the job stops here.

   A cloud with none of its own variables set has no account yet (#580 D). Its job skips it, as the clean-up job does:
   one notice, the same line in the job's summary and in the attached report (`suites.json` with
   `"skipped": "no-account"`), and nothing installed, applied or destroyed, so the weekly run stays green until the
   accounts exist. The login still runs, as the one step that gets OCI's client secret: a secret set without the
   variables is an account set up in part. A cloud set up in part fails, naming each variable it lacks.
2. **Logs in with the job's GitHub OIDC token.** No cloud key is stored: the job alone has `id-token: write`, and each
   cloud trusts tokens whose subject is `repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:conformance`.
3. **Applies** `infra/tofu/envs/conformance-<cloud>` ([infra/tofu/README.md](../../infra/tofu/README.md)). The state stays
   on the job's disk.
4. **Runs the suites.** Today: the environment itself (its outputs complete and of the run, its database closed to the
   internet). The runner provider contract, `hosted.test.ts`' contract, the break-out suite, the checks inside a runner
   ([runner-hosting.md](runner-hosting.md#checks-inside-a-runner-ops-17)), the isolation suite and PLT-19's and PLT-20's
   contracts are listed as skipped, each with what it waits on (runner hosts and `api-service` on these clouds, #416 and
   OPS-11; the isolation suite's conformance target; PLT-19 and PLT-20).
5. **Destroys, even after a failure.** It logs in again first (OCI's session token lasts an hour), then tries three
   times, a minute apart.
6. **Checks that nothing is left.** It asks the cloud's own listing for anything carrying the run's `nexgile:expires`:
   Cloud Asset Inventory on GCP (also by name), `az resource list` and the resource group on Azure, OCI Search on OCI.
   The listing lags, so it asks again each minute for up to ten minutes. What a cloud keeps by design is reported as
   scheduled, not left: GCP's key rings, keys and key versions (GCP never deletes a key ring; the versions are destroyed
   a week on), and OCI's vaults, keys and secrets pending deletion.
7. **Attaches the reports** (`conformance-<cloud>`, kept 90 days) and writes them to the job's summary.

### The clean-up job

If a job dies before its destroy, what its run made stays until
[`.github/workflows/cloud-conformance-clean-up.yml`](../../.github/workflows/cloud-conformance-clean-up.yml) (OPS-17
step 4) deletes it. It runs daily at 06:17 UTC and by hand (inputs `cloud` and `dry_run`), one job per cloud in the
`conformance` environment, with [`scripts/ci/conformance-clean-up.ts`](../../scripts/ci/conformance-clean-up.ts):

1. **Logs in** as the conformance job does, once the cloud's own variables (and on OCI the client secret) are set and
   well formed. A cloud with none of them set has no account yet: its job passes with a notice that it skipped the
   cloud, and its summary and report say the same, so the daily run stays green until the accounts exist. A cloud with
   only some of them set fails here, naming each one that is missing. (A conformance run never skips: its first step
   checks every variable.)
2. **Keeps the account's budget**, `nexgile-conformance-account`: a monthly budget of
   `NEXGILE_CONFORMANCE_BUDGET_USD` on the whole project, subscription or compartment, with alerts at 50, 80 and 100%
   of actual spend and 100% of forecast spend to `NEXGILE_CONFORMANCE_ALERT_EMAILS` (on GCP also to the billing
   account's administrators). It makes the budget when it is missing and changes it when the variables change. Each run
   also has a budget of its own (the `budgets` module, which the run tests), but that one goes with the run; this one
   covers the account between runs and whatever a run leaves.
3. **Lists what the runs left**: by the tag (`nexgile:env = conformance`), and by the name `nexgile-conf<run>` for what
   carries no tag (on GCP networks, subnets, routers, firewall rules, service accounts, budgets and their channels; on
   Azure the budgets; on OCI the dynamic groups, which Search does not index). GCP: Cloud Asset search and the
   billing account's budgets. Azure: the resource groups and the Consumption API's budgets. OCI: Search, and the
   tenancy's dynamic groups.
4. **Decides** for each: it goes once its `nexgile:expires`, or its run's, has passed, to the second; something named
   for a run of which nothing tagged is left goes too (the run is over: the job shares each cloud's concurrency group
   with the conformance job, so no run is live while it looks); something tagged without a readable expiry is left for a
   person and fails the job. What the cloud keeps by design is reported, not deleted: GCP's keys (their versions are
   destroyed, and looked at for two weeks after their run expired), OCI's keys and secrets (they go with their vault),
   and anything already being deleted.
5. **Deletes in passes**, a minute apart, up to five: whatever fails because something still uses it is tried again
   once that has gone. Before the delete itself, a GCP zone loses its own records, a GCP network its peerings, an
   Azure group its locks and an OCI route table its rules; an OCI vault is scheduled for deletion seven days and an
   hour on, the shortest OCI allows, and a VCN takes its default route table and security list with it.
6. **Reports** each resource with what was done and why (`conformance-clean-up-<cloud>`, kept 30 days, and the job's
   summary). Anything that still fails after the last pass fails the job.

`dry_run` lists what the job would delete and changes nothing, the budget included. OCI's session token lasts an hour:
a clean-up that takes longer fails what is left, and the next day's run deletes it.

### Setting up the accounts (Aryan, #378)

In GitHub (Settings → Environments), create the environment `conformance`, limited to the `main` branch, so only runs of
`main` get its tokens and values. Its variables, and on OCI one secret:

| Variable | Cloud | What |
|---|---|---|
| `NEXGILE_CONFORMANCE_BUDGET_USD` | all | The monthly budget each run sets on its account, in whole US dollars |
| `NEXGILE_CONFORMANCE_ALERT_EMAILS` | all | Where the budget's alerts go: email addresses, comma-separated (OCI sends email only) |
| `NEXGILE_CONFORMANCE_GCP_PROJECT` | GCP | The conformance project's id |
| `NEXGILE_CONFORMANCE_GCP_WORKLOAD_PROVIDER` | GCP | `projects/<number>/locations/global/workloadIdentityPools/<pool>/providers/<provider>` |
| `NEXGILE_CONFORMANCE_GCP_SERVICE_ACCOUNT` | GCP | The service account the workflow acts as; it also administers the run's cluster |
| `NEXGILE_CONFORMANCE_AZURE_TENANT_ID` | Azure | The Microsoft Entra tenant's id |
| `NEXGILE_CONFORMANCE_AZURE_SUBSCRIPTION_ID` | Azure | The conformance subscription's id |
| `NEXGILE_CONFORMANCE_AZURE_CLIENT_ID` | Azure | The client id of the app registration the workflow signs in as |
| `NEXGILE_CONFORMANCE_AZURE_ADMIN_OBJECT_ID` | Azure | The object id of that app's service principal; it administers the run's cluster |
| `NEXGILE_CONFORMANCE_OCI_TENANCY_ID` | OCI | The tenancy's OCID |
| `NEXGILE_CONFORMANCE_OCI_COMPARTMENT_ID` | OCI | The conformance compartment's OCID |
| `NEXGILE_CONFORMANCE_OCI_REGION` | OCI | The region, such as `us-ashburn-1` |
| `NEXGILE_CONFORMANCE_OCI_DOMAIN_URL` | OCI | The identity domain's URL (`https://idcs-<id>.identity.oraclecloud.com`) |
| `NEXGILE_CONFORMANCE_OCI_CLIENT_ID` | OCI | The client id of the domain's confidential application that exchanges the job's token |
| `NEXGILE_CONFORMANCE_OCI_ADMIN_GROUP_ID` | OCI | The OCID of the group that administers the run's cluster |
| `NEXGILE_CONFORMANCE_OCI_CLIENT_SECRET` (secret) | OCI | That application's client secret |

Each cloud, once:

| Cloud | Setup |
|---|---|
| GCP | A project of its own with billing, and the [one-time steps](#one-time-steps-by-cloud) (its APIs and Cloud SQL's service agent), plus `cloudasset.googleapis.com` for the leftover listing. A workload identity pool with an OIDC provider: issuer `https://token.actions.githubusercontent.com`, attribute mapping `google.subject=assertion.sub`, attribute condition `assertion.repository == 'Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode' && assertion.environment == 'conformance'`, and the default audience (the job asks for a token with the provider's own name). A service account with `roles/owner` on the project (a run grants roles on its keys, secrets and buckets) and `roles/cloudasset.viewer`, and Billing Account Costs Manager (`roles/billing.costsManager`) on the project's billing account for the budgets; the organization policy "Disable VM nested virtualization" not enforced on the project (GKE Sandbox's microVM runners need it); `roles/iam.workloadIdentityUser` on that service account for `principal://iam.googleapis.com/projects/<number>/locations/global/workloadIdentityPools/<pool>/subject/repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:conformance`. |
| Azure | A subscription of its own. An app registration with a federated credential: issuer `https://token.actions.githubusercontent.com`, subject `repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:conformance`, audience `api://AzureADTokenExchange`. Its service principal has Owner on the subscription (a run assigns roles on its vault and cluster). The subscription's resource providers for AKS, PostgreSQL flexible servers, Key Vault, Container Registry, networking and budgets are registered (`az provider register`). |
| OCI | A compartment of its own (the runs share it; each run's names are its own). In the tenancy's identity domain: a confidential application allowed the client-credentials grant, whose client id and secret are the variable and the secret above; an identity propagation trust (type JWT) with issuer `https://token.actions.githubusercontent.com`, public key endpoint `https://token.actions.githubusercontent.com/.well-known/jwks`, that application among its OAuth clients, and impersonation of a service user for the subject `repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:conformance`; that service user in a group whose policies allow it to manage all resources in the compartment, to manage dynamic groups in the tenancy (each run makes one), to manage budgets in the tenancy (budgets live in its root compartment) and to inspect compartments in the tenancy. |

**OCI's token exchange is not confirmed.** Oracle documents the exchange (`grant_type` token exchange,
`requested_token_type=urn:oci:token-type:oci-upst`, a `public_key` the session token is bound to), but not three
things the run relies on: that GitHub is accepted as an issuer, the form of `public_key` (the run sends its RSA public
key as base64 DER `SubjectPublicKeyInfo`), and which audience the trust checks (the run asks GitHub for a token whose
audience is the domain's URL). The first run settles them: the login step reports the status the domain answered with.

## Changing an environment

Every change is a commit to `infra/tofu` on `main` with its plan reviewed, then:

```bash
tofu -chdir=infra/tofu/envs/<env> plan -out=plan.bin
tofu -chdir=infra/tofu/envs/<env> apply plan.bin
```

Staging first, production after the same plan has been applied to staging. OPS-03's nightly workflow runs
`tofu plan -detailed-exitcode` on each environment: exit 2 means the cloud no longer matches the code (drift), which
is fixed by applying the code or by changing the code, never by leaving it. No secret value is ever an OpenTofu input,
so state holds no secret.

## Who has which role

Every human is in IAM Identity Center with MFA. Nobody has long-lived cloud keys, and GitHub Actions has none either. On OCI it holds one secret, the identity domain's token-exchange client, which gets nothing without a GitHub token from the right environment (rotated every 90 days, [one-time steps](#one-time-steps-by-cloud)).

| Role | Who | May | May not |
|---|---|---|---|
| Engineers (Identity Center permission set) | The engineers who apply environments, named by Aryan | Apply `envs/<env>`; cluster admin (`cluster.admin_identities`) | Read secret values (each secret denies everyone but its readers and break-glass) |
| `nexgile-break-glass` | Aryan, for incidents only; every use is in the audit trail | Everything, including reading secrets and deleting audit logs | |
| `nexgile-<env>-deploy` (`ci-access`) | GitHub Actions jobs in the GitHub environment `<env>` only, by OIDC | Push images, upload the web build, invalidate the CDN, change the services' namespaces in the cluster | Read secret values; change IAM or key policies; delete or change the database; delete a bucket or change its policy or lifecycle (an explicit deny) |
| `nexgile-<env>-launch-status` (`ci-access`) | GitHub Actions jobs in `<env>-launch-status` | Start platform-api's `scripts/launch-status.ts` task and read its output (OPS-10) | Anything else |
| `nexgile-staging-dr-drill` (`ci-access`, staging only) | GitHub Actions jobs in `staging-dr-drill` (OPS-06) | Restore the database into a new `nexgile-staging-drill-*` instance, delete such an instance tagged `nexgile:drill`, start the drill's check job and read its log | Anything else; production has no such role |
| `nexgile-<env>-drift` (`ci-access`) | GitHub Actions jobs in `<env>-drift` (OPS-03's nightly drift check), by OIDC | See every resource's settings (AWS's ReadOnlyAccess), which `tofu plan` reads; in the cluster, as `nexgile:drift`, get, list and watch the kinds of object OpenTofu keeps there | Read data or secret values: objects, secrets, parameters, decryption, logs, queues, tables (an explicit deny); read a Kubernetes Secret; change anything |
| `nexgile-ops-<env>-state-reader` (`envs/ops`, the ops account) | GitHub Actions jobs in `<env>-drift`, by OIDC | Read `<env>/terraform.tfstate` in the state bucket and decrypt it through S3 | Write or lock the state; read another environment's state; anything else |
| `nexgile-dr-drill-cleanup` (`envs/dr`, the DR account) | GitHub Actions jobs in `dr-cleanup` (OPS-06) | List the DR account's database instances and manual snapshots; delete only those tagged `nexgile:drill` = `true` | Tag, create, restore, copy or share a database or snapshot; read a dump, a secret or a key (an explicit deny) |
| `nexgile-<env>-backup-dump` (`scheduled-job`) | The daily dump's task | Put objects under `dumps/` in `nexgile-<env>-backups` (the backup account) with that account's key; connect to the database as `nexgile_backup` | Read, list or delete a dump (the bucket's policy denies it, and Object Lock keeps each 35 days) |
| platform-api's workload identity | platform-api's pods | Read its own secrets; read and write `objects` and `exports`, and read their settings (`storage.ts check`); sign their URLs (on GCP as its own service account, PLT-19); connect to the database | Reach other buckets, other secrets or the cloud's APIs beyond those; act as another service account |
| `nexgile-<env>-otel-collector` (`otel-collector`) | The collector's pods (OPS-04) | Read `GRAFANA_CLOUD_OTLP_TOKEN`, `PLATFORM_METRICS_TOKEN` and `INTERNAL_TLS_CERT`; list pods (to find the platform-api pods on its node); read the kubelet's log files on its node | Read any other secret; anything else in the cloud's APIs (it sends to Grafana Cloud with its token) |
| Migration task (OPS-03) | The deploy workflow's migration job | Read `DATABASE_MIGRATOR_URL` | The service's other secrets |
| Runners | Runner pods | Nothing: no cloud identity and no service account token | |
| `nexgile-<env>-operator` (`access`) | The people Aryan names (`access.operator_principals`, #580), through their Identity Center permission set; sessions last an hour at most | Start [one-off tasks](#one-off-tasks) of platform-api's image (OPS-13 and OPS-16's `admin` commands, OPS-10's launch status); restore the database to a point in time or from a snapshot into a new instance named `<database>-restore-…`, and delete those (OPS-06); restore an earlier version of an object in `objects`; read logs and metrics | Read secret values or parameters; open a session on any host; change IAM, keys, the audit trail or the alert rules; delete, stop, reboot or change the live database or its snapshots; delete an object version or change a bucket (an explicit deny) |
| `nexgile-<env>-support` (`access`) | The people Aryan names (`access.support_principals`) | See every resource and its settings (AWS's ViewOnlyAccess) and the cluster's objects (AmazonEKSViewPolicy); read logs and metrics | Read data or secret values: objects, secrets, parameters, decryption, the database's logs or connections, images (an explicit deny); start a task |

The deploy role's trust names exactly `repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:<env>`, so a
staging job can never take the production role.

**Cutting off the deploy role** (a compromised workflow, [security-incident.md](../runbooks/security-incident.md)):
replace its trust policy with one that allows nobody, which stops new sessions, and revoke the sessions already issued
(IAM's "Revoke active sessions" on the role, which denies tokens issued before now). OIDC has no stored secret to
rotate. Once the cause is fixed, `tofu apply` restores the trust from the code.

### One-off tasks

OPS-13 and OPS-16's `admin` commands and OPS-10's launch status run as one-off tasks of platform-api's image, never in
a shell. Point kubectl at the environment's cluster as the operator role, then start the task:

```bash
aws eks update-kubeconfig --name nexgile-<env> --role-arn "$(tofu -chdir=infra/tofu/envs/<env> output -raw operator_role_id)"
```

```bash
bun infra/deploy/task.ts -- admin flags list
```

`infra/deploy/task.ts` reads platform-api's Deployment and starts a Job of the same pod with only the command changed:
no probe, port or hook, labelled `nexgile-platform-api-task` so the service never routes to it, and no connection
reaches it. It waits for the task (`--timeout`, 3,600 seconds at most), prints its log and exits 0 when the task
succeeded, 1 when it failed, was refused or timed out, and 2 for wrong usage. A finished task is removed a day later.

The cluster decides what runs, not the script. `api-service`'s admission policy (`task-policy.yaml.tftpl`) admits a
Job from the task groups only as platform-api's own pod (every pod and container field the same as the live
Deployment's, so the same image, identity, environment, secrets, volumes and nodes) with one of the group's commands,
run once and stopped within an hour, and refuses anything else with the reason. The operators' group
(`nexgile:operators`) may start `admin` with any arguments and `launch-status`; the launch-status role
(`nexgile:launch-status`) only `launch-status`. Neither may exec into a pod, read a Secret or change the Deployment.
The drift role (`nexgile:drift`) starts nothing: it only reads the objects OpenTofu keeps, for the nightly plan.

The policy names each PodSpec field of the clusters' Kubernetes version (1.37). Before raising
`cluster.kubernetes_version`, run `scripts/__tests__/task-policy.test.ts` against a kind cluster of the new version
(`NEXGILE_K8S_TESTS=1`, with kubectl pointing at it): it fails when the new version has a pod or container field the
policy does not check, or when the policy no longer type-checks.

Never delete the policy by hand: `tofu apply` changes it in place. The API server reads the Deployment through a cache,
which sees a deploy within seconds. Kubernetes 1.37 stops that cache when the last policy with a Deployment parameter
is deleted, and never starts it again. A policy created after that compares tasks with the Deployment as it was at
the deletion, and can keep doing so until the API server restarts (on EKS, when AWS upgrades or replaces the control
plane). So after the
next deploy every task is refused with `A task's container has the service's own image`. If a task is refused that
way and the policy's `metadata.creationTimestamp` is later than the cluster's `createdAt`, this is why.
`scripts/__tests__/task-policy.test.ts` keeps its policy between runs for the same reason, and stops with this cause
when the kind cluster's cache is stale.

### The break-glass alert

Taking `nexgile-break-glass` raises an alert on the topic `nexgile-<env>-break-glass` within a few minutes: an
EventBridge rule matches the role's AssumeRole calls in CloudTrail and sends who took it, from where, when and the
session name, to the ops email and to OPS-04's paging. Every later call the session makes goes to the log group
`/nexgile/<env>/break-glass` (kept 400 days), and an alarm on that log group alerts again once the session makes
calls. STS records
calls to its global endpoint in us-east-1, so outside us-east-1 the same rules run there and forward to the
environment's region. The rules need CloudTrail's management events, read-only ones included, which the organisation
trail (`envs/ops`) records. The operator role may not change or remove the rules (an explicit deny), and support only
reads. Following up an alert is [security-incident.md](../runbooks/security-incident.md)'s.

## Secrets

`secrets` creates one empty entry per name, readable only by the identities listed for it, and platform-api reads each
from a file (`<NAME>_FILE`, mounted under `/run/secrets/nexgile/`). In staging and production each entry has a replica in the
backup region (OPS-06), which Secrets Manager keeps in step with the value, its versions and its resource policy, so a
value is set once, in the environment's region. Values are set by a person, never by OpenTofu:

| Cloud | Entry | Set a value from a file |
|---|---|---|
| AWS | `nexgile/<env>/<NAME>` | `aws secretsmanager put-secret-value --secret-id nexgile/<env>/<NAME> --secret-string file://<file>` |
| GCP | `nexgile-<env>-<NAME>` | `gcloud secrets versions add nexgile-<env>-<NAME> --data-file=<file>` |
| Azure | `<name>` in lower case with `-` for `_`, in the environment's Key Vault | `az keyvault secret set --vault-name <vault> --name <name> --file <file>` |
| OCI | `nexgile-<env>-<NAME>` in the environment's vault | A new secret version in the console |

Write the value into a file only you can read (`umask 077`), never on the command line, where it would stay in the
shell's history, and delete the file afterwards. On Azure the vault's firewall answers only the addresses in `kms`'s
`allowed_cidrs` and the private subnets, so set the value from the deploy job, or apply with your own address added to
`allowed_cidrs` and take it out again with the next apply.

| Secret | Set by | Value | Rotate |
|---|---|---|---|
| `DATABASE_URL`, `DATABASE_SYSTEM_URL` | Engineer | `postgres://nexgile_app:…@<endpoint>:5432/nexgile?sslmode=verify-full`, and the same for `nexgile_system`. On AWS the database shows a certificate of Amazon's own authorities: the image brings them along (`infra/db/aws-database-authorities.pem`), and `NODE_EXTRA_CA_CERTS` names the file. An authority of your own is added to them, never put in their place | [Database passwords](#database-passwords) |
| `DATABASE_MIGRATOR_URL` | Engineer | The same for `nexgile_migrator`; only OPS-03's migration task reads it | [Database passwords](#database-passwords) |
| `PLATFORM_MASTER_KEY` | Engineer | `openssl rand -base64 32` | [secrets-and-keys.md](secrets-and-keys.md#rotating-the-master-key) |
| `PLATFORM_OIDC_CLIENT_SECRET` | Aryan, from the account server's owner | The account server's client secret for this environment | [Restart rotation](#a-restart-rotation), after the owner issues a new one; the owner revokes the old one afterwards |
| `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_WEBHOOK_SECRET`, `GITHUB_APP_CLIENT_SECRET` | Engineer, from the App's settings page on GitHub | As GitHub gives them | [github-app.md](github-app.md#rotating-the-key-and-secrets) |
| `PLATFORM_UNSUBSCRIBE_KEY` | Engineer | `openssl rand -base64 32` | Move the current key into `PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS`, set a new one, restart; keep an old key for as long as there are [signatures](../specs/signatures.md) sealed with it, else drop it 90 days later ([platform-api.md](platform-api.md)) |
| `PLATFORM_SMTP_URL`, and `PLATFORM_SMTP_MICROSOFT_CLIENT_SECRET` for [a mailbox of Microsoft 365](notifications.md#a-mailbox-of-microsoft-365) | Engineer, from the email provider | `smtps://<user>:<password>@<host>:465` | New credentials at the provider, [restart rotation](#a-restart-rotation), then revoke the old ones there |
| `PLATFORM_METRICS_TOKEN` | Engineer | `openssl rand -hex 32` | [Restart rotation](#a-restart-rotation), then restart the collector (`kubectl rollout restart daemonset/nexgile-otel-collector -n nexgile-observability`), which reads the same secret |
| `PLATFORM_OPERATOR_TOKEN` | Engineer | `openssl rand -hex 32` | [Restart rotation](#a-restart-rotation) |
| `INTERNAL_TLS_CERT`, `INTERNAL_TLS_KEY` | Engineer | A certificate for the internal listener's name and its key, from the environment's internal CA (OPS-11); the certificate file with its chain up to that CA. In [an installation for one customer](single-customer.md#6-the-secrets) one command makes the CA and the pair | Issue a new pair from the same CA, set both, [restart rotation](#a-restart-rotation). Runners trust the CA, not the certificate; the collector trusts the certificates in `INTERNAL_TLS_CERT` (OPS-04), so restart it too |
| `RUNNER_TLS_CA`, `RUNNER_TLS_CA_KEY` (only with `api.runner_image`) | Engineer | The environment's internal CA, the one that issued `INTERNAL_TLS_CERT`: its certificate (PEM), and its private key (PEM, unencrypted). platform-api signs each runner's certificate with the key, and runners trust the internal listener through the certificate ([runner-hosting.md](runner-hosting.md#the-runner-ca)). Only platform-api's role reads them | A new CA as [runner-hosting.md](runner-hosting.md#the-runner-ca) says: the certificate entry holds the new and the old certificate until the runners of the old one are gone, the key entry the new key; then a new `INTERNAL_TLS_CERT` pair from it. No restart: platform-api reads the files again when they change |
| `OKE_IMAGE_PULL_TOKEN` (OCI only; `runner-hosts` makes the entry, and nothing reads it but the person who writes the cluster's pull secret) | Engineer | The auth token of `nexgile-<env>-image-pull` ([One-time steps by cloud](#one-time-steps-by-cloud)) | Every 90 days: create a second token for the user (OCI allows two), set it here and write the Secret again in both namespaces as in the one-time step, check that a new runner starts, then delete the old token (`oci iam auth-token delete`) |
| `GRAFANA_CLOUD_OTLP_TOKEN` | Aryan, from the environment's Grafana Cloud stack (#580 D) | An access policy token with `metrics:write`, `logs:write` and `traces:write` only; only the collector reads it | A second token on the same policy, set it, restart the collector, then delete the old token in Grafana Cloud |
| `KNOWLEDGE_EXTRACT_TOKEN` (once SAG-02's extract service is applied) | Engineer | `openssl rand -hex 32` | Set it, then restart the extract service and platform-api together; extractions between the two restarts fail |
| `OBJECT_STORAGE_ACCESS_KEY_ID`, `OBJECT_STORAGE_SECRET_ACCESS_KEY` | Engineer, on OCI only: OCI's S3 Compatibility API takes no workload identity, and the other clouds don't use them | A Customer Secret Key of the user in `nexgile-<env>-api-storage` (`object-storage`'s `platform_api_identity`): its access key, and the secret OCI shows once when it creates the key ([one-time steps](#one-time-steps-by-cloud)) | A user holds two Customer Secret Keys at most: create a second one, set both secrets, [restart rotation](#a-restart-rotation), then delete the old key (`oci iam customer-secret-key delete --user-id <user> --customer-secret-key-id <old access key>`) |
| Error-tracking DSN (OPS-04 M2) | Engineer | From the error-tracking project | [Restart rotation](#a-restart-rotation) |
| The billing provider's key and webhook secret (PLT-16) | Aryan, when D9 picks a provider | | The provider's own procedure |

### A restart rotation

For a secret that platform-api reads only at start:

1. Set the new value (the table above).
2. Restart platform-api's deployment. It replaces one pod at a time and keeps the old pod until the new one is ready,
   so `/healthz` never fails:

   ```bash
   kubectl -n nexgile-platform-api rollout restart deployment/platform-api
   kubectl -n nexgile-platform-api rollout status deployment/platform-api
   ```

3. Revoke the old value where it was issued (a token: nothing to revoke once no pod has it).
4. Write the time of step 3 in the incident or change record.

While pods restart, old and new pods hold different values: an operator's request or a scrape that reaches an old pod
with the new token gets 401, and succeeds once the restart is done.

**Rotations with a previous value.** The master key, the webhook secret and the unsubscribe key are rotated with a
second value that platform-api also accepts (`PLATFORM_MASTER_KEYS_PREVIOUS`, `GITHUB_APP_WEBHOOK_SECRET_PREVIOUS`,
`PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS`). An empty secret file stops platform-api, so these are not in the environment's
list of secrets between rotations: the rotation adds the name to `secrets` and to `api-service`'s `secret_refs` in a
reviewed change, sets its value, restarts, and a second change removes it when the old value is no longer accepted.

### Database passwords

PostgreSQL keeps one password per role, so a role's open connections stay up but a new connection needs the new
password. Do this in a quiet hour, steps 2 to 4 within a minute:

1. Make a new password (`openssl rand -hex 24`) and the URL that holds it.
2. In psql as the admin user: `\password nexgile_app` (or `nexgile_system`, `nexgile_migrator`).
3. Set the URL's secret.
4. [Restart platform-api](#a-restart-rotation) (not needed for `nexgile_migrator`, which only the migration task uses).

## Egress addresses

**After apply.** Customers who allow-list Nexgile's addresses use these. They change only when an environment's
`network` is rebuilt, which is announced first.

| Environment | Addresses | Used by |
|---|---|---|
| production | after apply (`tofu -chdir=infra/tofu/envs/production output -json`, `nat_egress_ips`) | platform-api: webhooks, GitHub, email, AI providers |
| production, runners | after apply (`runner-hosts`'s `egress_ips`) | workspaces: Git, packages, the internet through RUN-09's gateway |
| staging | `3.146.162.29` (2026-12-16) | platform-api and the runners: lean staging leaves through one NAT gateway |

## Records

What OPS-02 asks to be written down here once known.

- **Internal listener:** TLS on every cloud, not `PLATFORM_INTERNAL_PLAINTEXT_OK` (D2, [Network rules](#network-rules)).
- **Break-glass alert:** **after apply**, on staging and then production: when the role was taken, and when the page and
  the email naming the person arrived (within five minutes, OPS-02 step 8).
  - Staging, 2026-12-16: `nexgile-break-glass` taken at 07:43:44 UTC (CloudTrail's event history shows the
    `AssumeRole`). **No page and no email:** in eight minutes neither EventBridge rule fired and the topic published
    nothing. Staging runs envs/ops without its trail for now (Aryan, 2026-12-16: no audit trail while staging is
    tested), and without a trail EventBridge gets no events from CloudTrail. The email subscription waited for its
    confirmation and no OPS-04 paging was subscribed. Check again once the trail is applied.
- **Database roles and `BYPASSRLS`:** no role needs `BYPASSRLS` (D7 in [ADR 0007](../adr/0007-database.md)): the
  migrator and the system role see every row through PLT-02's `platform_roles` policy. The admin user needs only
  `CREATEROLE`, plus `CREATEDB` when the application database does not exist yet. **After apply:** the provider's
  documented answer for its admin user and the output of `bootstrap-roles.sql` on staging.
  - Staging, 2026-12-16: the admin user `nexgile_admin` is RDS's master user, a member of `rds_superuser` and not a
    superuser (AWS, "Master user account privileges"); it has `CREATEROLE` and `CREATEDB`. `bootstrap-roles.sql` made
    the database and `nexgile_app`, `nexgile_migrator`, `nexgile_system` and `nexgile_backup`. All four log in and none
    is a superuser or has `BYPASSRLS` or replication. The first three logged in over TLS checked against the RDS
    bundle. `nexgile_backup` has no password while staging runs no dump.
