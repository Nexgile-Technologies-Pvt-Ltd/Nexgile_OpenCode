# An environment of Cloud and Specs (OPS-02): the wiring of tests/compose, with
# each module's folder for var.cloud. envs/production calls the same modules;
# only terraform.tfvars differs. The first apply creates the cluster before the
# objects inside it, and waits on Aryan's values, the DNS delegation and the
# secrets a person fills in (README, "Applying an environment").

locals {
  tags        = var.tags
  app_host    = "app.${var.domain}"
  frames_host = "frames.${var.frames_domain}"
  public_url  = "https://${local.app_host}"
  # The name the CDN reaches platform-api's load balancer by, with a
  # certificate in the environment's own region (on AWS an internal load
  # balancer behind a CloudFront VPC origin).
  api_origin_host = "api-origin.${var.domain}"

  # OPS-02 step 7: the secrets platform-api reads, mounted as <NAME>_FILE
  # except where the owning issue reads the variable itself (as = "env").
  api_secrets = merge({
    DATABASE_URL                = "file"
    DATABASE_SYSTEM_URL         = "file"
    PLATFORM_OIDC_CLIENT_SECRET = "file"
    GITHUB_APP_PRIVATE_KEY      = "file"
    GITHUB_APP_WEBHOOK_SECRET   = "file"
    GITHUB_APP_CLIENT_SECRET    = "file"
    PLATFORM_MASTER_KEY         = "file"
    PLATFORM_UNSUBSCRIBE_KEY    = "file"
    PLATFORM_SMTP_URL           = "file"
    PLATFORM_METRICS_TOKEN      = "file"
    PLATFORM_OPERATOR_TOKEN     = "file"
  }, local.runner_secrets)
  # OPS-11: the environment's internal CA, which issued INTERNAL_TLS_CERT and
  # signs each runner's RPC certificate (docs/cloud/runner-hosting.md, "The
  # runner CA"): its certificate (RUNNER_TLS_CA_FILE, which runners trust the
  # internal listener with) and its key (RUNNER_TLS_CA_KEY_FILE). Only with
  # a runner image: platform-api does not start on an empty secret, so an
  # environment that runs no workspace has neither entry.
  runner_secrets = var.api.runner_image == null ? tomap({}) : tomap({
    RUNNER_TLS_CA     = "file"
    RUNNER_TLS_CA_KEY = "file"
  })
  # platform-api's internal listener as a runner pod reaches it (the runner's
  # NEXGILE_PLATFORM_URL): api-service's internal_address, which module.api
  # cannot read from its own output. The tests hold the two equal.
  api_internal_url = "https://platform-api.nexgile-platform-api.svc.cluster.local:8081"
  # D2: the internal listener's certificate and key (PEM), issued by the
  # environment's internal CA and filled in by hand like the others.
  internal_tls_secrets = { cert = "INTERNAL_TLS_CERT", key = "INTERNAL_TLS_KEY" }
  # OPS-04: the collector's Grafana Cloud OTLP token (#580 D), and the two of
  # platform-api's it also reads: the metrics token it scrapes /metrics with
  # and the internal listener's certificate, which it trusts.
  collector_secrets = ["GRAFANA_CLOUD_OTLP_TOKEN"]
  collector_reads   = ["PLATFORM_METRICS_TOKEN", "INTERNAL_TLS_CERT"]
  # Read only by OPS-03's migration task, never by the api-service.
  migration_secrets = ["DATABASE_MIGRATOR_URL"]
  # OPS-06: read only by the backup jobs (the dump role's URL, and the
  # collector's headers).
  backup_secrets = var.backups.dump || var.backups.dr_drill ? ["DATABASE_BACKUP_URL", "OTEL_EXPORTER_OTLP_HEADERS"] : []
  backup_bucket  = "nexgile-${var.env}-backups"
  backup_settings = merge({
    NEXGILE_ENV = var.env
    }, var.backups.otlp_endpoint == null ? {} : {
    OTEL_EXPORTER_OTLP_ENDPOINT = var.backups.otlp_endpoint
  })

  # What the DR drill workflow's role may do to the database (infra/dr/
  # providers/aws.ts): restore it into nexgile-<env>-drill-*, in its own
  # subnet group and parameter group, and delete only such an instance that
  # carries the nexgile:drill tag. None without the drill (staging only).
  database_arn = "arn:aws:rds:${var.region}:${coalesce(var.account_id, "000000000000")}:db:${module.postgres.identifier}"
  drill_arns   = "arn:aws:rds:${var.region}:${coalesce(var.account_id, "000000000000")}:db:${module.postgres.identifier}-drill-*"
  dr_drill_restore_permissions = var.backups.dr_drill ? [
    {
      sid        = "SeeTheDatabase"
      effect     = "Allow"
      actions    = ["rds:DescribeDBInstances", "rds:DescribeDBInstanceAutomatedBackups", "rds:DescribeDBSnapshots", "rds:ListTagsForResource"]
      resources  = [local.database_arn, local.drill_arns, "arn:aws:rds:${var.region}:${coalesce(var.account_id, "000000000000")}:auto-backup:*", "arn:aws:rds:${var.region}:${coalesce(var.account_id, "000000000000")}:snapshot:*"]
      conditions = []
    },
    {
      sid     = "RestoreIntoADrillInstance"
      effect  = "Allow"
      actions = ["rds:RestoreDBInstanceToPointInTime", "rds:AddTagsToResource"]
      resources = [
        local.database_arn,
        local.drill_arns,
        "arn:aws:rds:${var.region}:${coalesce(var.account_id, "000000000000")}:subgrp:${module.postgres.identifier}",
        "arn:aws:rds:${var.region}:${coalesce(var.account_id, "000000000000")}:pg:${module.postgres.identifier}-16",
        "arn:aws:rds:${var.region}:${coalesce(var.account_id, "000000000000")}:og:default:postgres-16",
      ]
      conditions = []
    },
    {
      sid        = "DeleteOnlyADrillInstance"
      effect     = "Allow"
      actions    = ["rds:DeleteDBInstance"]
      resources  = [local.drill_arns]
      conditions = [{ test = "StringEquals", variable = "rds:db-tag/nexgile:drill", values = ["true"] }]
    },
    {
      sid        = "UseTheDataKeyThroughRds"
      effect     = "Allow"
      actions    = ["kms:CreateGrant", "kms:Decrypt", "kms:DescribeKey", "kms:GenerateDataKeyWithoutPlaintext", "kms:ReEncryptFrom", "kms:ReEncryptTo"]
      resources  = [module.kms.key_ids["data"]]
      conditions = [{ test = "StringEquals", variable = "kms:ViaService", values = ["rds.${var.region}.amazonaws.com"] }]
    },
  ] : []
}

module "kms" {
  source = "../../modules/kms/${var.cloud}"
  env    = var.env
  # Where pods mount secrets: Azure's vault firewall admits these subnets and
  # the applier's own address (the other clouds ignore both).
  subnet_ids    = module.network.private_subnet_ids
  allowed_cidrs = var.key_store_allowed_cidrs
  # OPS-06: every key has a replica in the backup region, so what it encrypts
  # (the secrets' copies, PLT-09's organisation keys in the database's copy)
  # stays readable when this region is lost (docs/runbooks/region-failover.md).
  # None in staging without backups (backups.copies).
  replica_region = var.backups.copies ? var.backup_region : null
  tags           = local.tags
}

module "network" {
  source       = "../../modules/network/${var.cloud}"
  env          = var.env
  cidr         = var.cidr
  zones        = var.zones
  nat_gateways = var.nat_gateways
  tags         = local.tags
}

module "registry" {
  source       = "../../modules/registry/${var.cloud}"
  env          = var.env
  repositories = ["platform-api", "cloud-runner", "cloud-backup"]
  kms_key_id   = module.kms.key_ids["data"]
  tags         = local.tags
}

module "secrets" {
  source     = "../../modules/secrets/${var.cloud}"
  env        = var.env
  names      = concat(keys(local.api_secrets), values(local.internal_tls_secrets), local.migration_secrets, local.backup_secrets, local.collector_secrets)
  kms_key_id = module.kms.key_ids["data"]
  # OPS-06: each secret's copy in the backup region, under the data key's
  # replica (none in staging without backups).
  replica = var.backups.copies ? { region = var.backup_region, kms_key_id = lookup(module.kms.replica_key_ids, "data", null) } : null
  # platform-api runs as object-storage's identity, which reads its own
  # secrets and nothing else; the migrator's waits for OPS-03's task. The
  # backup jobs' secrets are read by ECS for them (their secret_reader). The
  # collector reads its own token and two of platform-api's (OPS-04).
  readers = merge(
    { for name in concat(keys(local.api_secrets), values(local.internal_tls_secrets)) : name => concat([module.object_storage.platform_api_principal], contains(local.collector_reads, name) ? [module.otel_collector.identity] : []) },
    { for name in local.collector_secrets : name => [module.otel_collector.identity] },
    { for name in local.backup_secrets : name => concat([for d in module.backup_dump : d.secret_reader], [for d in module.dr_drill : d.secret_reader]) },
  )
  tags = local.tags
}

module "object_storage" {
  source = "../../modules/object-storage/${var.cloud}"
  env    = var.env
  tags   = local.tags
  # The deploy job's own address, where a site's bucket has a firewall (Azure).
  allowed_cidrs = var.key_store_allowed_cidrs
  # OPS-06 step 5: objects is copied to the backup region (docs/cloud/backups.md),
  # except in staging without backups.
  replica_region = var.backups.copies ? var.backup_region : null
  buckets = {
    objects = {
      versioning = true
      kms_key_id = module.kms.key_ids["data"]
      lifecycle  = { noncurrent_expire_days = 35 }
      cors       = [{ allowed_methods = ["PUT"], allowed_origins = [local.public_url], allowed_headers = ["content-type"] }]
    }
    exports = {
      versioning = false
      kms_key_id = module.kms.key_ids["data"]
      lifecycle  = { expire_days = 8 }
      cors       = [{ allowed_methods = ["PUT", "GET"], allowed_origins = [local.public_url], allowed_headers = ["content-type"] }]
    }
    web-static = { versioning = true, kms_key_id = module.kms.key_ids["data"] }
    web-frames = { versioning = true, kms_key_id = module.kms.key_ids["data"] }
    # The dumps' bucket nexgile-<env>-backups is in the backup account
    # (envs/backup, OPS-06 step 4), not here.
  }
}

module "api" {
  source        = "../../modules/api-service/${var.cloud}"
  env           = var.env
  cluster_id    = module.cluster.cluster_id
  identity      = { id = module.object_storage.platform_api_identity }
  image         = var.api.image
  cpu           = var.api.cpu
  memory_mb     = var.api.memory_mb
  min_instances = var.api.min_instances
  max_instances = var.api.max_instances
  subnet_ids    = module.network.private_subnet_ids
  # Runners reach the internal listener for PLT-15's runner API (OPS-11).
  internal_allowed_subnet_ids = module.network.runner_subnet_ids
  edge_allowed_cidrs          = var.api.edge_allowed_cidrs
  origin_host_name            = local.api_origin_host
  certificate_id              = module.dns.certificate_ids[local.api_origin_host]
  # driver_settings: what the cloud's storage driver needs besides the buckets
  # (the region on AWS, the account on Azure).
  # replica: OPS-06's copy of objects in the backup region, where PLT-17's
  # deletion hooks repeat every deletion (none where the bucket keeps its own
  # second copy).
  env_vars = merge(var.api.settings, module.object_storage.driver_settings, module.object_storage.replica == null ? tomap({}) : tomap({
    OBJECT_STORAGE_REPLICA_BUCKET   = module.object_storage.replica.bucket
    OBJECT_STORAGE_REPLICA_ENDPOINT = module.object_storage.replica.endpoint
    OBJECT_STORAGE_REPLICA_REGION   = module.object_storage.replica.region
    }), {
    # PLT-19: required in staging and production; it fills the cloud's defaults.
    NEXGILE_CLOUD                  = var.cloud
    PLATFORM_PUBLIC_URL            = local.public_url
    PLATFORM_ALLOWED_ORIGINS       = local.public_url
    OBJECT_STORAGE_BUCKET          = module.object_storage.bucket_names["objects"]
    OBJECT_STORAGE_EXPORTS_BUCKET  = module.object_storage.bucket_names["exports"]
    OBJECT_STORAGE_PUBLIC_ENDPOINT = module.object_storage.public_endpoint
    GITHUB_API_URL                 = "https://api.github.com"
    PLATFORM_MAX_RUNNING_RUNNERS   = tostring(var.api.max_running_runners)
    }, var.cloud == "aws" ? tomap({
      # A database at AWS is certified by AWS's own authority, which no program
      # trusts by itself (sslmode=verify-full refuses it without this).
      NODE_EXTRA_CA_CERTS = "/app/infra/db/aws-database-authorities.pem"
      }) : tomap({}), var.telemetry ? tomap({
      # OPS-04: request spans to the environment's collector, and the address
      # PLT-07 gives runners for theirs (RUN-12).
      NEXGILE_OTEL_ENABLED        = "1"
      OTEL_EXPORTER_OTLP_ENDPOINT = module.otel_collector.otlp_endpoint
      RUNNER_OTLP_ENDPOINT        = module.otel_collector.otlp_endpoint
      }) : tomap({}), var.api.runner_image == null ? tomap({}) : tomap({
      # OPS-11: the kubernetes runner provider (docs/cloud/runner-hosting.md,
      # "The kubernetes binding"). One of these set is what turns it on
      # (config.ts); the namespace, Service, classes and host pool keep
      # platform-api's defaults, which are runner-hosts' names.
      RUNNER_IMAGE             = var.api.runner_image
      RUNNER_K8S_NAMESPACE     = module.cluster.namespaces.runners
      RUNNER_K8S_REGION        = var.region
      RUNNER_K8S_VOLUME_KEY_ID = module.kms.key_ids["data"]
      RUNNER_K8S_PLATFORM_URL  = local.api_internal_url
      }), var.api.runner_image != null && coalesce(var.runner_hosts.runtime.guest_user_namespaces, false) ? tomap({
      # #437: the binding writes the pod runner-hosts' admission policy admits
      # with runtime.guest_user_namespaces, and no other.
      RUNNER_K8S_GUEST_USER_NAMESPACES = "on"
  }) : tomap({}))
  secret_refs = { for name, as in local.api_secrets : name => { ref = module.secrets.secret_refs[name], as = as } }
  internal_tls = {
    cert_ref = module.secrets.secret_refs[local.internal_tls_secrets.cert]
    key_ref  = module.secrets.secret_refs[local.internal_tls_secrets.key]
  }
  # Who may start which one-off task of the image (infra/deploy/task.ts).
  task_commands = module.access.task_commands
  tags          = local.tags
}

module "postgres" {
  source         = "../../modules/postgres/${var.cloud}"
  env            = var.env
  instance_size  = var.postgres.instance_size
  storage_gb     = var.postgres.storage_gb
  max_storage_gb = var.postgres.max_storage_gb
  ha             = var.postgres.ha
  kms_key_id     = module.kms.key_ids["data"]
  subnet_ids     = module.network.private_subnet_ids
  # platform-api, the daily dump and the staging drill (which restores next
  # to it, in the same subnets and groups).
  allowed_from = concat([module.api.service_identity], [for d in module.backup_dump : d.network_identity], [for d in module.dr_drill : d.network_identity])
  # OPS-06: 14 days of point-in-time recovery, daily snapshots kept 35 days,
  # copies in the backup region (docs/cloud/backups.md). Staging without
  # backups keeps the 1-day minimum, no snapshot and no copy.
  backup_region           = var.backups.copies ? var.backup_region : null
  pitr_retention_days     = var.backups.snapshots ? 14 : 1
  snapshot_retention_days = var.backups.snapshots ? 35 : 0
  tags                    = local.tags
}

module "dns" {
  source                = "../../modules/dns-tls/${var.cloud}"
  env                   = var.env
  zone_name             = var.domain
  certificate_names     = [local.app_host, local.api_origin_host]
  cdn_certificate_names = [local.app_host]
  records               = [for r in module.cdn_app.dns_records : { name = "app", type = r.type, values = r.values }]
  tags                  = local.tags
}

module "dns_frames" {
  source                = "../../modules/dns-tls/${var.cloud}"
  env                   = var.env
  zone_name             = var.frames_domain
  certificate_names     = [local.frames_host]
  cdn_certificate_names = [local.frames_host]
  cdn_shared_with       = [module.dns.certificate_ids[local.app_host]]
  records               = [for r in module.cdn_frames.dns_records : { name = "frames", type = r.type, values = r.values }]
  tags                  = local.tags
}

# Each CDN takes its origin's address from object-storage rather than reading
# the bucket at plan, so the first apply plans before the bucket exists.
module "cdn_app" {
  source         = "../../modules/cdn-static-site/${var.cloud}"
  env            = var.env
  bucket         = "web-static"
  bucket_name    = module.object_storage.bucket_names["web-static"]
  origin         = module.object_storage.cdn_origins["web-static"]
  host_name      = local.app_host
  certificate_id = module.dns.certificate_ids[local.app_host]
  headers_file   = var.web_headers_files.app
  api_origin_url = module.api.public_url
  # Where only the CDN sees the client's address (AWS), it reaches the API's
  # load balancer from inside the network and enforces OPS-13's edge itself.
  api_load_balancer = module.api.load_balancer
  api_edge          = module.api.edge
  tags              = local.tags
}

module "cdn_frames" {
  source         = "../../modules/cdn-static-site/${var.cloud}"
  env            = var.env
  bucket         = "web-frames"
  bucket_name    = module.object_storage.bucket_names["web-frames"]
  origin         = module.object_storage.cdn_origins["web-frames"]
  host_name      = local.frames_host
  certificate_id = module.dns_frames.certificate_ids[local.frames_host]
  headers_file   = var.web_headers_files.frames
  frames_only    = true
  tags           = local.tags
}

# D2: one managed Kubernetes cluster per environment, which platform-api and
# the runners share, each on node pools of its own.
module "cluster" {
  source              = "../../modules/cluster/${var.cloud}"
  env                 = var.env
  kubernetes_version  = var.cluster.kubernetes_version
  subnet_ids          = module.network.private_subnet_ids
  kms_key_id          = module.kms.key_ids["data"]
  admin_identities    = var.cluster.admin_identities
  deployer_identities = [module.ci_access.deploy_principal_id]
  # platform-api's, and the collector's, whose configuration and DaemonSet the
  # deploy applies with each release (OPS-04, apply.ts collector).
  deployer_namespaces = ["nexgile-platform-api", "nexgile-observability"]
  api_allowed_cidrs   = var.cluster_api_allowed_cidrs
  tags                = local.tags
}

# OPS-11: the runner hosts, in the runner subnets, reaching platform-api only
# on its internal listener and nothing else inside the network.
module "runner_hosts" {
  source             = "../../modules/runner-hosts/${var.cloud}"
  env                = var.env
  cluster_id         = module.cluster.cluster_id
  namespace          = module.cluster.namespaces.runners
  subnet_ids         = module.network.runner_subnet_ids
  subnet_cidrs       = module.network.runner_subnet_cidrs
  host_size          = var.runner_hosts.host_size
  min_hosts          = var.runner_hosts.min_hosts
  max_hosts          = var.runner_hosts.max_hosts
  warm_pool          = var.runner_hosts.warm_pool
  runtime            = var.runner_hosts.runtime
  kms_key_id         = module.kms.key_ids["data"]
  image_repository   = module.registry.repository_urls["cloud-runner"]
  ingress_identities = [module.api.service_identity]
  platform_internal = {
    address = split(":", module.api.internal_address)[0]
    port    = tonumber(split(":", module.api.internal_address)[1])
  }
  egress             = { nat_egress_ips = module.network.nat_egress_ips }
  denied_cidrs       = module.network.private_subnet_cidrs
  internal_dns_zones = var.runner_hosts.internal_dns_zones
  # OPS-04: runners send their telemetry to the collector on their own node.
  otlp_collector = var.telemetry ? { address = module.otel_collector.otlp_host, port = module.otel_collector.otlp_port } : null
  tags           = local.tags
}

# OPS-04 step 2: the collector's identity, namespace and secrets. The deploy
# applies its configuration and DaemonSet (infra/observability/apply.ts).
module "otel_collector" {
  source     = "../../modules/otel-collector/${var.cloud}"
  env        = var.env
  cluster_id = module.cluster.cluster_id
  secret_refs = {
    otlp_token        = module.secrets.secret_refs["GRAFANA_CLOUD_OTLP_TOKEN"]
    metrics_token     = module.secrets.secret_refs["PLATFORM_METRICS_TOKEN"]
    internal_tls_cert = module.secrets.secret_refs[local.internal_tls_secrets.cert]
  }
  tags = local.tags
}

module "budgets" {
  source             = "../../modules/budgets/${var.cloud}"
  env                = var.env
  monthly_budget_usd = var.monthly_budget_usd
  alert_recipients   = var.alert_recipients
  tags               = local.tags
}

module "ci_access" {
  source             = "../../modules/ci-access/${var.cloud}"
  env                = var.env
  github_environment = var.env
  # OPS-06: the staging DR drill workflow may restore the database into a
  # drill instance and delete it, start the drill's check job and read its
  # log, and nothing else.
  dr_drill_permissions = concat(local.dr_drill_restore_permissions, flatten([for d in module.dr_drill : d.starter_permissions]))
  tags                 = local.tags
}

# OPS-06 step 6: the daily dump of the platform database, at 02:00 UTC, by
# the read-only role nexgile_backup, to nexgile-<env>-backups in the backup
# account (envs/backup), whose policy lets this job's role write and nothing
# else (docs/cloud/backups.md).
module "backup_dump" {
  source          = "../../modules/scheduled-job/${var.cloud}"
  count           = var.backups.dump ? 1 : 0
  env             = var.env
  name            = "backup-dump"
  image           = var.backups.image
  command         = ["bun", "/app/dump-job.js"]
  schedule        = "0 2 * * *"
  scratch_gb      = min(200, max(50, var.postgres.storage_gb))
  timeout_minutes = 180
  subnet_ids      = module.network.private_subnet_ids
  env_vars = merge(local.backup_settings, {
    BACKUP_BUCKET    = local.backup_bucket
    BACKUP_S3_REGION = var.backup_region
    BACKUP_WORK_DIR  = "/scratch"
  })
  secret_refs = { for name in local.backup_secrets : name => module.secrets.secret_refs[name] }
  permissions = [
    {
      sid       = "WriteDumps"
      actions   = ["s3:PutObject", "s3:AbortMultipartUpload"]
      resources = ["arn:aws:s3:::${local.backup_bucket}/dumps/*"]
    },
    {
      # After each dump: is the bucket still versioned and locked?
      sid       = "ReadTheBucketsProtection"
      actions   = ["s3:GetBucketVersioning", "s3:GetBucketObjectLockConfiguration"]
      resources = ["arn:aws:s3:::${local.backup_bucket}"]
    },
    {
      # A multipart upload under the backup account's key (SSE-KMS).
      sid       = "EncryptDumps"
      actions   = ["kms:GenerateDataKey", "kms:Decrypt"]
      resources = ["arn:aws:kms:${var.backup_region}:*:key/*"]
      conditions = [
        { test = "StringEquals", variable = "kms:ViaService", values = ["s3.${var.backup_region}.amazonaws.com"] },
        { test = "StringEquals", variable = "kms:EncryptionContext:aws:s3:arn", values = ["arn:aws:s3:::${local.backup_bucket}"] },
      ]
    },
  ]
  tags = local.tags
}

# OPS-06 step 10: staging's weekly DR drill. Its workflow (#580 F), signed
# in with ci_access's dr-drill role, restores the database to a point in time
# into nexgile-staging-drill-<time> (infra/dr/restore-db.ts), starts this job
# in the private subnets to check the copy with verify-db as nexgile_backup
# and report the timings (infra/dr/drill.ts), then deletes the copy. The job
# itself has no AWS rights: it reads its two secrets and reaches the copy.
module "dr_drill" {
  source          = "../../modules/scheduled-job/${var.cloud}"
  count           = var.backups.dr_drill ? 1 : 0
  env             = var.env
  name            = "dr-drill"
  image           = var.backups.image
  command         = ["bun", "/app/drill.js"]
  schedule        = null
  timeout_minutes = 60
  scratch_gb      = 21
  subnet_ids      = module.network.private_subnet_ids
  env_vars        = local.backup_settings
  secret_refs     = { for name in local.backup_secrets : name => module.secrets.secret_refs[name] }
  tags            = local.tags
}

# OPS-02 step 8: the operator and read-only support roles (Aryan names the
# people, #580; until then only the launch-status role starts a task), the
# one-off tasks each group may start, and the alert when someone takes the
# break-glass role. The alert goes by email; OPS-04's paging subscribes to its
# topic by hand, so only the recipients with an @ are passed.
module "access" {
  source                = "../../modules/access/${var.cloud}"
  env                   = var.env
  cluster_id            = module.cluster.cluster_id
  operator_principals   = var.access.operator_principals
  support_principals    = var.access.support_principals
  launch_status_role_id = module.ci_access.launch_status_role_id
  drift_role_id         = module.ci_access.drift_role_id
  alert_recipients      = [for r in var.alert_recipients : r if strcontains(r, "@")]
  data_key_id           = module.kms.key_ids["data"]
  database_id           = module.postgres.identifier
  restore_buckets       = [module.object_storage.bucket_names["objects"]]
  tags                  = local.tags
}
