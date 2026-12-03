# infra/tofu

Infrastructure as code for the staging and production environments of Cloud and Specs (OPS-02, #416), written for [OpenTofu](https://opentofu.org) (Mozilla Public License 2.0). The OpenTofu version is pinned in [`versions.tf`](versions.tf) (1.13.10); every module carries the same `required_version`.

Runner hosts, workspace volumes and the runner egress path are OPS-11; deploy pipelines and the nightly drift check are OPS-03; the observability backend is OPS-04; backups are OPS-06.

## Status

| Milestone | What | State |
|---|---|---|
| M1 | Module contracts with `tofu test` on stubs, no cloud account | Done |
| M2 | Provider folders for AWS, GCP, Azure and OCI (D2, [ADR 0002](../../docs/adr/0002-runner-hosting.md)), `envs/ops` and `envs/staging` base (the database role bootstrap below is ready) | In progress. Part 1 is done: `aws` folders for `network`, `kms`, `secrets`, `registry`, `object-storage`, `postgres` and `dns-tls`, and `envs/ops`, all tested on a mocked provider. Part 2a is done: `aws` for `budgets` and `ci-access`. Part 3 is done: `gcp` for the same nine modules. Part 4 is done for Azure, except `object-storage`, which waits on a decision on #416: `azure` for `network`, `kms`, `secrets`, `registry`, `postgres`, `dns-tls`, `budgets` and `ci-access`. Part 5 is done for OCI, except `object-storage` and `ci-access`, which wait on #416: `oci` for `network`, `kms`, `secrets`, `registry`, `postgres`, `dns-tls` (without certificates, also on #416) and `budgets`, and every contract's `oci` input. Next: part 2b, `aws` for `cdn-static-site`, `api-service` and `runner-hosts`, and `envs/staging`. Applying waits on Aryan's AWS accounts (#378) |
| M3 | `api-service` and `cdn-static-site` applied on staging | Waits on M2, PLT-01's image and WEB-01's build |
| M4 | `envs/production`, `ci-access`, budgets, `docs/cloud/infrastructure.md` | Waits on M3 |
| OPS-11 M1 | The `runner-hosts` contract and the runner subnets of `network` ([runner-hosting.md](../../docs/cloud/runner-hosting.md)) | Done; its provider folder waits on D2 like the others |

## Layout

```
infra/tofu/
  versions.tf                 # the pinned OpenTofu version
  modules/<name>/
    variables.tf              # contract: inputs, types and validation rules
    outputs.tf                # contract: outputs, all from local.outputs or contract locals
    contract.tf               # contract: provider-neutral locals (tags, names, plans, records, routes)
    versions.tf               # required_version (and, in a provider folder, required_providers)
    stub.tf                   # placeholder local.outputs, used only by the contract tests
    tests/contract.tftest.hcl # tofu test on the stub: validation, defaults, outputs
    <cloud>/                  # M2: one implementation per cloud of D2 (aws, gcp, azure, oci), with its own tests/<cloud>.tftest.hcl
  tests/compose/              # every contract wired as envs/<env> will wire it, with staging and production tfvars
  envs/ops/                   # M2: state bucket, the organisation's CloudTrail trail and its audit bucket
  envs/staging/  envs/production/   # M2 and M4
```

**The cloud is a setting (D2).** Each environment's `terraform.tfvars` sets `cloud = "aws" | "gcp" | "azure" | "oci"`, and every module call reads `source = "../../modules/<name>/${var.cloud}"` (OpenTofu evaluates variables in `source` early, since 1.8). A module with no folder for the chosen cloud fails `tofu init` with `Unreadable module directory` and its path. The OCI provider cannot tell a module its tenancy, compartment or region, so every contract also takes `oci = { tenancy_id, compartment_id, region }`, which an OCI environment sets and every other cloud leaves null and ignores. Nexgile's own environments run on AWS in `us-east-2`, with backups in `us-west-2`. An environment's `providers.tf` and `backend.tf` belong to its cloud: `envs/ops`, `envs/staging` and `envs/production` use the `aws` provider and an S3 backend.

**Providers, pinned exactly in each folder's `versions.tf`:** `hashicorp/aws` 6.73.0, `hashicorp/google` 8.12.0, `hashicorp/azurerm` 5.14.0, `oracle/oci` 9.14.0.

**Where the clouds differ inside a module**, beyond the contract:
- **Key rotation:** Cloud KMS keys rotate every 90 days on GCP (the contract's floor is yearly; trivy GCP-0065 asks for 90). AWS keys rotate yearly.
- **Database access on GCP:** Cloud SQL's private address sits in a peered network that VPC firewall rules do not filter. So `allowed_from` lists IAM members that get `cloudsql.client` and connect through the Cloud SQL connector.
- **Database admin password:** on AWS, RDS manages it in Secrets Manager. On GCP, `admin_secret_ref` is an empty Secret Manager secret that the engineer fills after setting the password.
- **Cloud SQL service agent:** it must exist before an instance with a customer-managed key is created, so the engineer runs `gcloud beta services identity create --service=sqladmin.googleapis.com` once per project.
- **Secrets:** on AWS an entry's policy denies everyone but its readers and the break-glass role. On GCP, IAM grants only to named members, so each reader gets `secretAccessor` on its own secret alone.
- **The deploy identity:** on AWS it is an IAM role with an explicit deny list. On GCP it is a service account, federated from GitHub through Workload Identity, and the same list is an IAM deny policy on the project. On Azure it is a managed identity with a federated credential. Azure RBAC has no deny statement, so that identity gets only narrow grants, each on one resource: AcrPush on the registry, Blob Data Contributor on the web-static container, and a custom role that may only purge Front Door and fetch the cluster's user credentials.
- **Azure's resource group and names:** every Azure folder works in the environment's resource group `nexgile-<env>`, which the environment's root creates in its region. Key Vault, Container Registry and storage account names are global, so they end with five characters derived from the subscription. Each environment has its own subscription (ADR 0002).
- **Keys and secrets on Azure:** one Key Vault per environment holds the keys (RSA-HSM, yearly rotation, expiry 30 days after a missed one, purge protection) behind a firewall that admits trusted Azure services only. Key Vault encrypts secrets itself, so the `secrets` entries live in the vault that holds `kms_key_id`'s key. Key Vault has no empty secret, so each entry starts with the write-only placeholder `unset`, which never reaches state. `key_ids` and `secret_refs` are versionless ids.
- **Database on Azure:** a flexible server reached only through a private endpoint in the first private subnet. `allowed_from` lists application security groups, which get one rule each way on 5432 in the private tier. The admin password is an ephemeral value (the `random` provider) written to the server and to `admin_secret_ref` as write-only attributes, so it never reaches state. `citext` is allowed in `azure.extensions`. Azure has fixed storage sizes, so `storage_gb` rounds up to the next one. `ca_bundle` holds DigiCert Global Root G2 and Microsoft RSA Root Certificate Authority 2017.
- **Image tags on Azure:** Container Registry cannot refuse a re-pushed tag for the whole registry. Every deploy pins images by digest, and the push identity (AcrPush) cannot lock or unlock tags.
- **Certificates on Azure:** Azure's managed public certificates belong to Front Door custom domains. So `dns-tls` creates the environment's Front Door profile, one custom domain per certificate name and its `_dnsauth` record, and `certificate_ids` are those domains. The azurerm provider cannot turn on DNSSEC, so the engineer signs the zone with `az network dns dnssec-config create`.
- **Budgets on Azure:** one budget sends at most five alerts. The on-call recipient is an Azure Monitor action group id.
- **OCI's network:** subnets are regional, so each spans every availability domain and `zones` only names them (many OCI regions have one availability domain). There is one NAT gateway, with one reserved address, and a service gateway takes private subnets to Oracle services. Every subnet's security list allows nothing, and the VCN's default list, which admits SSH from anywhere, is emptied as well; modules add network security groups.
- **Keys and secrets on OCI:** one virtual private vault per environment, because OCI rotates keys automatically only there; AES-256 HSM keys rotate every 365 days. OCI keeps a deleted key for its default 30 days, which is at least any `deletion_window_days` allowed. Secrets live in that vault with the data key, start with the placeholder `unset`, and readers are dynamic groups that may read only their own secrets' bundles.
- **Registry on OCI:** one private repository per image (`nexgile-<env>/<image>`), with immutable tags and Vulnerability Scanning. Container Registry takes no customer key, so `kms_key_id` has no setting there. URLs use the region key: `<key>.ocir.io/<namespace>/...`.
- **Database on OCI:** OCI Database with PostgreSQL, regionally durable storage with the data key, a second instance when `ha` is set, and `citext` enabled through `oci.admin_enabled_extensions`. Vault generates the admin password into `admin_secret_ref`, and the database reads it from there. `allowed_from` lists network security groups. Storage grows on its own, and there is no delete lock: the deploy identity has no right to delete the database. The policy statements for the PostgreSQL service are to be checked when M3 applies.
- **DNS on OCI:** the zone is signed with DNSSEC. OCI issues no public certificates, so `certificate_names` must stay empty there until #416 decides how to get them.
- **Budgets on OCI:** the budget lives in the tenancy and targets the environment's compartment. Alerts go to email addresses only, so the on-call channel is given as its email integration address.

**State.** `envs/ops` creates `nexgile-ops-tofu-state` (versioned, encrypted with the ops data key, old versions kept a year). Every environment keeps its state there under `<env>/terraform.tfstate`, locked with S3's own lock file (`use_lockfile = true`, OpenTofu 1.10+), so no lock table is needed. The first apply of `envs/ops` runs with local state (`tofu init -backend=false`); `tofu init -migrate-state` then moves that state into the bucket it created.

**Audit log.** `envs/ops` also creates one CloudTrail trail for the whole AWS Organization: every region, global services and log file validation. The trail writes to `nexgile-ops-audit-logs` with its own rotated key, and the files are kept 400 days. Only CloudTrail may write there, and only the break-glass role may delete. An organisation trail needs the ops account to be CloudTrail's delegated administrator, which is set once from the management account (Aryan).

**The composition.** `tests/compose/` wires all eleven contracts the way `envs/<env>/main.tf` will (network into postgres and api-service, kms keys into every encrypted resource, secrets into api-service as `<NAME>_FILE`, the API load balancer into the CDN, certificates into the CDN), with `staging.tfvars` and `production.tfvars` that set the same variables. `tofu test -var-file=<env>.tfvars` there proves the outputs fit the inputs without a cloud account, and M2's environments copy this wiring with provider `source` lines.

**The contract rule.** A module's contract is its `variables.tf`, `outputs.tf` and `contract.tf`. A provider implementation (`modules/<name>/<provider>/`) keeps those three files byte for byte, adds its resources and a `local.outputs` with the same keys as `stub.tf`, and has no `stub.tf`. Environments call the provider folder; switching provider changes only `source` lines. `scripts/__tests__/tofu-modules.test.ts` enforces the copies.

## Modules

| Module | Inputs (OPS-02 step 2) | Outputs | Rules the contract enforces |
|---|---|---|---|
| `network` | `env`, `cidr`, `zones` | `network_id`, `private_subnet_ids`, `public_subnet_ids`, `runner_subnet_ids`, `nat_egress_ips`, subnet ranges | Private /16 to /20 range; two to six zones; private, public and runner subnets (OPS-11) never overlap |
| `postgres` | `env`, `engine_version`, `instance_size`, `storage_gb`, `ha`, `pitr_enabled`, `kms_key_id`, `subnet_ids`, `allowed_from` | `endpoint`, `port`, `admin_secret_ref`, `ca_bundle` | PostgreSQL 16 only; point-in-time recovery always on; standby and deletion protection required in production; no public address; never open to `0.0.0.0/0` |
| `object-storage` | `buckets` (`versioning`, `lifecycle`, `cors`, `kms_key_id`, `public = false`) | `bucket_names`, `bucket_settings`, `endpoint`, `public_endpoint`, `platform_api_identity` | No public bucket; every bucket encrypted; PLT-17 step 10: `objects` versioned with 35 days of old versions and `PUT` only from browsers, `exports` unversioned, 8-day expiry, `PUT` and `GET`; https origins only |
| `kms` | `purposes` | `key_ids`, `key_aliases` | Keys for `data`, `workspace-secrets` and `backups`; rotation always on |
| `registry` | `repositories`, `immutable_tags`, `scan_on_push` | `repository_urls` | Immutable tags and scan on push always on; encrypted |
| `dns-tls` | `zone_name`, `records`, `certificate_names`, `email` | `zone_id`, `name_servers`, `certificate_ids`, `records` | SPF, DKIM and DMARC (`p=quarantine` at first) built from the email provider's values; certificates only inside the zone |
| `cdn-static-site` | `bucket`, `host_name`, `certificate_id`, `headers_file`, `path_routes` (and `api_origin_url`) | `cdn_host_name`, `routes`, documents, TLS version | `/api/*` (WebSockets), `/mcp` and `/.well-known/*` except `security.txt` go to platform-api, never cached, with `Cookie`, `Authorization`, `Origin`, `Idempotency-Key` and `Sec-Fetch-*` passed; hashed `/assets/*` cached for a year (`immutable`) and the document `no-cache` (FND-08 step 6); the frames origin (WEB-13) serves `frame.html` and its kit under `/kit/` (kept an hour) and nothing else, never sets a cookie (`Set-Cookie` removed), and must be on its own registrable domain (the composition refuses one under the app's); TLS 1.2 or later |
| `secrets` | `names` | `secret_refs`, `secret_paths` | Names only, never values; no wildcard reader |
| `api-service` | `image`, `cpu`, `memory_mb`, `min_instances`, `max_instances`, `health_path`, `env_vars`, `secret_refs`, `lb_idle_timeout_seconds`, `internal_port`, `internal_allowed_subnet_ids`, `edge_rate_limit_per_minute`, `edge_max_body_mb`, `edge_allowed_cidrs` | `public_url`, `internal_address`, `service_identity`, `environment`, `secret_mounts`, `edge` | Image pinned by digest; two instances in production; secrets only as references (mounted as `<NAME>_FILE`), and a secret-looking name or value in `env_vars` is refused; the internal listener is never open to the internet; the edge (OPS-13) refuses more than 1,200 requests per minute from one IP (429) and bodies over 50 MB (413) before platform-api, neither looser, and only staging may exempt load-test generators and, during their window, the penetration testers (`edge_allowed_cidrs`, /24 or narrower; OPS-08, OPS-15) |
| `budgets` | `monthly_budget_usd`, `actual_thresholds`, `forecast_thresholds`, `alert_recipients` | `alerts` | The budget is required (no default); alerts at 50, 80 and 100 percent of actual and 100 percent of forecast |
| `runner-hosts` (OPS-11) | `subnet_ids`, `subnet_cidrs`, `host_size`, `min_hosts`, `max_hosts`, `runtime`, `warm_pool`, `resource_classes`, `volume_default_gb`, `volume_max_gb`, `kms_key_id`, `image_repository`, `ingress_identities`, `platform_internal`, `otlp_collector`, `egress`, `denied_cidrs`, `metadata_hosts`, `internal_dns_zones` | `host_pool_id`, `runtime_class_name`, `runner_identity`, `volume_storage_class`, `egress_ips`, `network_rules`, `runner_settings`, `volume_policy` | A sandboxed runtime or microVM, never a plain container, with user namespaces; two hosts and two zones in production; PLT-07's resource classes (a test keeps them equal); volumes encrypted, 10 GB default and at most 50 GB; only platform-api reaches a runner; a runner reaches only the egress gateway, the internal listener and the collector; link-local, metadata, the private subnets, other runners and port 25 always denied ([runner-hosting.md](../../docs/cloud/runner-hosting.md)) |
| `ci-access` | `repository`, `github_environment` | `deploy_role_id`, `oidc_issuer`, `oidc_subject`, `launch_status_role_id`, `launch_status_oidc_subject` | GitHub Actions OIDC, no stored keys; the role trusts exactly `repo:<owner>/<name>:environment:<env>`, so a staging job can never get the production role. OPS-10's launch-status role trusts only `<env>-launch-status` and may only start the platform-api task `scripts/launch-status.ts` and read its output |

Every module also takes `env` and `tags`: `tags` must set `nexgile:owner` and `nexgile:cost-center`, and the module adds `nexgile:env` and `nexgile:service` (OPS-02 step 10).

## Test

```bash
bun test ./scripts/__tests__/tofu-modules.test.ts        # static checks; plus tofu fmt, validate and test when OpenTofu 1.13.10 is installed
NEXGILE_TOFU_TESTS=1 bun test ./scripts/__tests__/tofu-modules.test.ts   # same, but a missing tofu fails instead of skipping
tofu -chdir=infra/tofu/modules/postgres init -backend=false && tofu -chdir=infra/tofu/modules/postgres test
tofu -chdir=infra/tofu/modules/postgres/aws init -backend=false && tofu -chdir=infra/tofu/modules/postgres/aws test   # a provider folder, on a mocked provider
tofu -chdir=infra/tofu/envs/ops init -backend=false && tofu -chdir=infra/tofu/envs/ops test                           # an environment with its terraform.tfvars, mocked
trivy config --severity HIGH,CRITICAL infra/tofu                                                                     # the IaC scan CI runs (security.yml)
tofu fmt -check -recursive infra/tofu
```

## Database roles

Before the first migration in an environment, the engineer applying it runs [`infra/db/bootstrap-roles.sql`](../db/bootstrap-roles.sql) with the `postgres` module's admin credentials, then sets the three passwords from the secret manager with psql's `\password`. The script also creates the application database (`nexgile`, or `-v dbname=<name>`) and lets only `nexgile_migrator` create objects in its `public` schema; since PostgreSQL 15 nobody else may, so without that grant the first migration fails with `permission denied for schema public`. It also creates the `citext` extension, which the migrator may not (on Azure, `azure.extensions` must allow it). No role gets `BYPASSRLS` or `SUPERUSER` (D7 in ADR 0007): the migrator and the system role see every row through the `platform_roles` policy of PLT-02's migration 0049, so the admin user needs only `CREATEROLE`, plus `CREATEDB` when the application database does not exist yet (if a cloud's admin user may not create databases, let the module create it and the script skips that step). No cloud's admin user is a superuser, and none needs to be. The script stops with an error naming the role if one of the three already has `BYPASSRLS`, `SUPERUSER` or `REPLICATION` and the admin is not a superuser that may remove it. `bun test ./scripts/__tests__/bootstrap-roles.test.ts` checks it, and with `NEXGILE_BOOTSTRAP_ROLES_DB_URL` set to the superuser URL of a disposable PostgreSQL 16 server it also runs it there (first run, re-run, attribute reset, passwords kept, PLT-02's migrations run as `nexgile_migrator` with `assertAppRole` accepting `nexgile_app`, the same migration failing without the schema grant, and a `CREATEROLE` `CREATEDB` admin that is not a superuser running the whole flow, after which `nexgile_system` sees every organisation and `nexgile_app` only its own).

`tofu init` writes a `.terraform/` folder into the module; the Bun test sets `TF_DATA_DIR` to a temporary folder instead, and `.gitignore` here keeps state and working files out of the repository. No secret value is ever an input: secrets are created as empty entries and set by a person in the secret manager.
