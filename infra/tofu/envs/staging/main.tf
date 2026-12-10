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
  # Read only by OPS-03's migration task, never by the api-service.
  migration_secrets = ["DATABASE_MIGRATOR_URL"]
}

module "kms" {
  source = "../../modules/kms/${var.cloud}"
  env    = var.env
  # Where pods mount secrets: Azure's vault firewall admits these subnets and
  # the applier's own address (the other clouds ignore both).
  subnet_ids    = module.network.private_subnet_ids
  allowed_cidrs = var.key_store_allowed_cidrs
  tags          = local.tags
}

module "network" {
  source = "../../modules/network/${var.cloud}"
  env    = var.env
  cidr   = var.cidr
  zones  = var.zones
  tags   = local.tags
}

module "registry" {
  source     = "../../modules/registry/${var.cloud}"
  env        = var.env
  kms_key_id = module.kms.key_ids["data"]
  tags       = local.tags
}

module "secrets" {
  source     = "../../modules/secrets/${var.cloud}"
  env        = var.env
  names      = concat(keys(local.api_secrets), values(local.internal_tls_secrets), local.migration_secrets)
  kms_key_id = module.kms.key_ids["data"]
  # platform-api runs as object-storage's identity, which reads its own
  # secrets and nothing else; the migrator's waits for OPS-03's task.
  readers = { for name in concat(keys(local.api_secrets), values(local.internal_tls_secrets)) : name => [module.object_storage.platform_api_identity] }
  tags    = local.tags
}

module "object_storage" {
  source = "../../modules/object-storage/${var.cloud}"
  env    = var.env
  tags   = local.tags
  # The deploy job's own address, where a site's bucket has a firewall (Azure).
  allowed_cidrs = var.key_store_allowed_cidrs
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
    backups    = { versioning = true, kms_key_id = module.kms.key_ids["backups"] }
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
  env_vars = merge(var.api.settings, module.object_storage.driver_settings, {
    # PLT-19: required in staging and production; it fills the cloud's defaults.
    NEXGILE_CLOUD                  = var.cloud
    PLATFORM_PUBLIC_URL            = local.public_url
    PLATFORM_ALLOWED_ORIGINS       = local.public_url
    OBJECT_STORAGE_BUCKET          = module.object_storage.bucket_names["objects"]
    OBJECT_STORAGE_EXPORTS_BUCKET  = module.object_storage.bucket_names["exports"]
    OBJECT_STORAGE_PUBLIC_ENDPOINT = module.object_storage.public_endpoint
    GITHUB_API_URL                 = "https://api.github.com"
    PLATFORM_MAX_RUNNING_RUNNERS   = tostring(var.api.max_running_runners)
  })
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
  allowed_from   = [module.api.service_identity]
  tags           = local.tags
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
  tags               = local.tags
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
  tags               = local.tags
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
  alert_recipients      = [for r in var.alert_recipients : r if strcontains(r, "@")]
  data_key_id           = module.kms.key_ids["data"]
  database_id           = module.postgres.identifier
  restore_buckets       = [module.object_storage.bucket_names["objects"]]
  tags                  = local.tags
}
