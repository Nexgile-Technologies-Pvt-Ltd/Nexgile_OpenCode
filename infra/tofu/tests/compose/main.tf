# Test fixture (OPS-02 M1): every module contract wired the way
# envs/<env>/main.tf will wire the provider implementations in M2, here on the
# contract stubs, so `tofu test` and `tofu plan` prove without a cloud account
# that the contracts fit together (each output feeds the next input). M2's
# environments copy this wiring and change only the `source` lines.

locals {
  tags        = { "nexgile:owner" = "platform", "nexgile:cost-center" = "cloud" }
  app_host    = "app.${var.domain}"
  frames_host = "frames.${var.frames_domain}"
  public_url  = "https://${local.app_host}"
  # The name the CDN reaches platform-api's load balancer by, with a
  # certificate in the environment's own region (on AWS an internal load
  # balancer behind a CloudFront VPC origin).
  api_origin_host = "api-origin.${var.domain}"

  # OPS-02 step 7: the secrets platform-api reads, mounted as <NAME>_FILE
  # except where the owning issue reads the variable itself (as = "env").
  api_secrets = {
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
  }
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
  # OPS-06: read only by the backup jobs.
  backup_secrets = ["DATABASE_BACKUP_URL", "OTEL_EXPORTER_OTLP_HEADERS"]
}

module "kms" {
  source = "../../modules/kms"
  env    = var.env
  # Where pods mount secrets: Azure's vault firewall admits these subnets (the
  # other clouds ignore them). An environment on Azure also passes its deploy
  # job's own address as allowed_cidrs.
  subnet_ids = module.network.private_subnet_ids
  # OPS-06: a replica of every key in the backup region.
  replica_region = "us-west-2"
  tags           = local.tags
}

module "network" {
  source = "../../modules/network"
  env    = var.env
  cidr   = var.cidr
  zones  = var.zones
  tags   = local.tags
}

module "registry" {
  source     = "../../modules/registry"
  env        = var.env
  kms_key_id = module.kms.key_ids["data"]
  tags       = local.tags
}

module "secrets" {
  source     = "../../modules/secrets"
  env        = var.env
  names      = concat(keys(local.api_secrets), values(local.internal_tls_secrets), local.migration_secrets, local.backup_secrets, local.collector_secrets)
  kms_key_id = module.kms.key_ids["data"]
  replica    = { region = "us-west-2", kms_key_id = module.kms.replica_key_ids["data"] }
  # platform-api runs as object-storage's identity, which reads its own
  # secrets and nothing else; the migrator's waits for OPS-03's task. The
  # backup jobs' secrets are read for them by their secret_reader. The
  # collector reads its own token and two of platform-api's (OPS-04).
  readers = merge(
    { for name in concat(keys(local.api_secrets), values(local.internal_tls_secrets)) : name => concat([module.object_storage.platform_api_principal], contains(local.collector_reads, name) ? [module.otel_collector.identity] : []) },
    { for name in local.collector_secrets : name => [module.otel_collector.identity] },
    { for name in local.backup_secrets : name => [module.backup_dump.secret_reader] },
  )
  tags = local.tags
}

module "object_storage" {
  source         = "../../modules/object-storage"
  env            = var.env
  tags           = local.tags
  replica_region = "us-west-2"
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
  }
}

module "api" {
  source        = "../../modules/api-service"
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
  env_vars = {
    # PLT-19: required in staging and production; it fills the cloud's defaults
    # (D2: staging and production start on AWS us-east-2).
    NEXGILE_CLOUD                  = "aws"
    PLATFORM_PUBLIC_URL            = local.public_url
    PLATFORM_ALLOWED_ORIGINS       = local.public_url
    OBJECT_STORAGE_BUCKET          = module.object_storage.bucket_names["objects"]
    OBJECT_STORAGE_EXPORTS_BUCKET  = module.object_storage.bucket_names["exports"]
    OBJECT_STORAGE_PUBLIC_ENDPOINT = module.object_storage.public_endpoint
    GITHUB_API_URL                 = "https://api.github.com"
    PLATFORM_MAX_RUNNING_RUNNERS   = tostring(var.api.max_running_runners)
    # OPS-04: request spans to the environment's collector, and the address
    # PLT-07 gives runners for theirs (RUN-12).
    NEXGILE_OTEL_ENABLED        = "1"
    OTEL_EXPORTER_OTLP_ENDPOINT = module.otel_collector.otlp_endpoint
    RUNNER_OTLP_ENDPOINT        = module.otel_collector.otlp_endpoint
  }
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
  source         = "../../modules/postgres"
  env            = var.env
  instance_size  = var.postgres.instance_size
  storage_gb     = var.postgres.storage_gb
  max_storage_gb = var.postgres.max_storage_gb
  ha             = var.postgres.ha
  kms_key_id     = module.kms.key_ids["data"]
  subnet_ids     = module.network.private_subnet_ids
  allowed_from   = [module.api.service_identity, module.backup_dump.network_identity]
  backup_region  = "us-west-2"
  tags           = local.tags
}

module "dns" {
  source                = "../../modules/dns-tls"
  env                   = var.env
  zone_name             = var.domain
  certificate_names     = [local.app_host, local.api_origin_host]
  cdn_certificate_names = [local.app_host]
  records               = [for r in module.cdn_app.dns_records : { name = "app", type = r.type, values = r.values }]
  tags                  = local.tags
}

module "dns_frames" {
  source                = "../../modules/dns-tls"
  env                   = var.env
  zone_name             = var.frames_domain
  certificate_names     = [local.frames_host]
  cdn_certificate_names = [local.frames_host]
  cdn_shared_with       = [module.dns.certificate_ids[local.app_host]]
  records               = [for r in module.cdn_frames.dns_records : { name = "frames", type = r.type, values = r.values }]
  tags                  = local.tags
}

module "cdn_app" {
  source         = "../../modules/cdn-static-site"
  env            = var.env
  bucket         = "web-static"
  bucket_name    = module.object_storage.bucket_names["web-static"]
  origin         = module.object_storage.cdn_origins["web-static"]
  host_name      = local.app_host
  certificate_id = module.dns.certificate_ids[local.app_host]
  headers_file   = "apps/web/dist/_headers.json"
  api_origin_url = module.api.public_url
  # Where only the CDN sees the client's address (AWS), it reaches the API's
  # load balancer from inside the network and enforces OPS-13's edge itself.
  api_load_balancer = module.api.load_balancer
  api_edge          = module.api.edge
  tags              = local.tags
}

module "cdn_frames" {
  source         = "../../modules/cdn-static-site"
  env            = var.env
  bucket         = "web-frames"
  bucket_name    = module.object_storage.bucket_names["web-frames"]
  origin         = module.object_storage.cdn_origins["web-frames"]
  host_name      = local.frames_host
  certificate_id = module.dns_frames.certificate_ids[local.frames_host]
  headers_file   = "apps/web/dist-frames/_headers.json"
  frames_only    = true
  tags           = local.tags
}

# D2: one managed Kubernetes cluster per environment, which platform-api and
# the runners share, each on node pools of its own.
module "cluster" {
  source              = "../../modules/cluster"
  env                 = var.env
  kubernetes_version  = var.cluster.kubernetes_version
  subnet_ids          = module.network.private_subnet_ids
  kms_key_id          = module.kms.key_ids["data"]
  admin_identities    = var.cluster.admin_identities
  deployer_identities = [module.ci_access.deploy_principal_id]
  # platform-api's, and the collector's, whose configuration and DaemonSet the
  # deploy applies with each release (OPS-04, apply.ts collector).
  deployer_namespaces = ["nexgile-platform-api", "nexgile-observability"]
  tags                = local.tags
}

# OPS-11: the runner hosts, in the runner subnets, reaching platform-api only
# on its internal listener and nothing else inside the network.
module "runner_hosts" {
  source             = "../../modules/runner-hosts"
  env                = var.env
  cluster_id         = module.cluster.cluster_id
  namespace          = module.cluster.namespaces.runners
  subnet_ids         = module.network.runner_subnet_ids
  subnet_cidrs       = module.network.runner_subnet_cidrs
  host_size          = var.runner_hosts.host_size
  min_hosts          = var.runner_hosts.min_hosts
  max_hosts          = var.runner_hosts.max_hosts
  warm_pool          = var.runner_hosts.warm_pool
  runtime            = { isolation = var.runner_hosts.isolation }
  kms_key_id         = module.kms.key_ids["data"]
  image_repository   = module.registry.repository_urls["cloud-runner"]
  ingress_identities = [module.api.service_identity]
  platform_internal = {
    address = split(":", module.api.internal_address)[0]
    port    = tonumber(split(":", module.api.internal_address)[1])
  }
  egress             = { nat_egress_ips = module.network.nat_egress_ips }
  denied_cidrs       = module.network.private_subnet_cidrs
  internal_dns_zones = ["${var.env}.internal.stub.invalid"]
  # OPS-04: runners send their telemetry to the collector on their own node.
  otlp_collector = { address = module.otel_collector.otlp_host, port = module.otel_collector.otlp_port }
  tags           = local.tags
}

# OPS-04 step 2: the collector's identity, namespace and secrets. The deploy
# applies its configuration and DaemonSet (infra/observability/apply.ts).
module "otel_collector" {
  source     = "../../modules/otel-collector"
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
  source             = "../../modules/budgets"
  env                = var.env
  monthly_budget_usd = var.monthly_budget_usd
  alert_recipients   = var.alert_recipients
  tags               = local.tags
}

module "ci_access" {
  source             = "../../modules/ci-access"
  env                = var.env
  github_environment = var.env
  tags               = local.tags
}

# OPS-06 step 6: the daily dump at 02:00 UTC to the backup account's bucket.
module "backup_dump" {
  source     = "../../modules/scheduled-job"
  env        = var.env
  name       = "backup-dump"
  image      = replace(var.api.image, "/platform-api@", "/cloud-backup@")
  command    = ["bun", "/app/dump-job.js"]
  schedule   = "0 2 * * *"
  subnet_ids = module.network.private_subnet_ids
  env_vars = {
    NEXGILE_ENV      = var.env
    BACKUP_BUCKET    = "nexgile-${var.env}-backups"
    BACKUP_S3_REGION = "us-west-2"
    BACKUP_WORK_DIR  = "/scratch"
  }
  secret_refs = { for name in local.backup_secrets : name => module.secrets.secret_refs[name] }
  permissions = [{ sid = "WriteDumps", actions = ["s3:PutObject", "s3:AbortMultipartUpload"], resources = ["arn:aws:s3:::nexgile-${var.env}-backups/dumps/*"] }]
  tags        = local.tags
}

# OPS-02 step 8: the operator and read-only support roles (Aryan names the
# people, #580; until then only the launch-status role starts a task), the
# one-off tasks each group may start, and the alert when someone takes the
# break-glass role. The alert goes by email; OPS-04's paging subscribes to its
# topic by hand, so only the recipients with an @ are passed.
module "access" {
  source                = "../../modules/access"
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

output "app_url" {
  description = "The web app's origin."
  value       = local.public_url
}

output "api_environment" {
  description = "What platform-api starts with: plain settings and secret file paths."
  value       = module.api.environment
}

output "api_edge" {
  description = "What the edge refuses before platform-api (OPS-13)."
  value       = module.api.edge
}

output "cdn_routes" {
  description = "Paths the app host routes to platform-api."
  value       = module.cdn_app.routes
}

output "database_allowed_from" {
  description = "Identities that may connect to PostgreSQL."
  value       = module.postgres.publicly_accessible ? [] : [module.api.service_identity]
}

output "nat_egress_ips" {
  description = "Addresses to publish for customers who allow-list."
  value       = module.network.nat_egress_ips
}

output "cluster_id" {
  description = "The cluster platform-api and the runners share."
  value       = module.cluster.cluster_id
}

output "deploy_subject" {
  description = "OIDC subject the deploy role trusts."
  value       = module.ci_access.oidc_subject
}

output "budget_alerts" {
  description = "Budget alerts."
  value       = module.budgets.alerts
}

output "runner_network_rules" {
  description = "What a runner may reach (OPS-11 step 5)."
  value       = module.runner_hosts.network_rules
}

output "runner_subnet_ids" {
  description = "Subnets the runners run in."
  value       = module.network.runner_subnet_ids
}

output "private_subnet_cidrs" {
  description = "Subnets of the database and platform-api."
  value       = module.network.private_subnet_cidrs
}
