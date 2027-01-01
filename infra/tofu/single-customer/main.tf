# The whole product for one customer (CTL-10): the same modules as envs/staging
# and envs/production, wired the same way, in one cloud account that is the
# customer's or ours. envs/customer-aws and envs/customer-azure call this folder
# and add what only their cloud has; one small file for each customer says the
# rest. docs/cloud/single-customer.md is the guide for whoever builds one.
#
# What the hosted product has and an installation has not: access and ci-access
# (our own people's and our own deploy's roles), otel-collector (our Grafana
# Cloud), and the dump into our own backup account. The customer's people work
# on the cluster as customer.administrators, and the database's own daily
# snapshots and point-in-time recovery are its backup.

locals {
  c    = var.customer
  env  = "cust${local.c.name}"
  tags = { "nexgile:owner" = "platform", "nexgile:cost-center" = local.c.cost_center }

  app_host    = "app.${local.c.domain}"
  frames_host = "frames.${local.c.frames_domain}"
  public_url  = "https://${local.app_host}"
  # Every name below the previews' domain; none without one.
  previews_hosts = local.c.previews_domain == null ? [] : ["*.${local.c.previews_domain}"]
  # The name the CDN reaches platform-api's load balancer by, with a
  # certificate in the installation's own region.
  api_origin_host = "api-origin.${local.c.domain}"

  # What fits how many people (docs/cloud/capacity-and-cost.md measured it): a
  # host of 16 processors holds 15 open workspaces of the standard size, one of 8
  # holds 7. small has one NAT gateway and no standby database: a zone that fails
  # takes it away until the cloud brings it back, which costs half.
  sizes_by_cloud = {
    aws   = { small = "db.m7g.large", medium = "db.m7g.xlarge", large = "db.m7g.2xlarge" }
    azure = { small = "GP_Standard_D2ds_v5", medium = "GP_Standard_D4ds_v5", large = "GP_Standard_D8ds_v5" }
  }
  sizes_by_people = {
    small = {
      nat_gateways = "one", database_gb = 50, database_max_gb = 200, database_standby = false,
      platform_cpu = 1, platform_memory_mb = 2048, platform_min = 2, platform_max = 3,
      host         = "8-vcpu-32-gb", min_hosts = 1, max_hosts = 4, max_open_workspaces = 28,
    }
    medium = {
      nat_gateways = "per-zone", database_gb = 100, database_max_gb = 500, database_standby = true,
      platform_cpu = 1, platform_memory_mb = 2048, platform_min = 2, platform_max = 6,
      host         = "16-vcpu-64-gb", min_hosts = 2, max_hosts = 10, max_open_workspaces = 150,
    }
    large = {
      nat_gateways = "per-zone", database_gb = 200, database_max_gb = 1000, database_standby = true,
      platform_cpu = 2, platform_memory_mb = 4096, platform_min = 3, platform_max = 10,
      host         = "16-vcpu-64-gb", min_hosts = 2, max_hosts = 40, max_open_workspaces = 600,
    }
  }
  size = merge(
    local.sizes_by_people[local.c.size],
    { database = local.sizes_by_cloud[var.cloud][local.c.size] },
    { for k, v in local.c.sizes : k => v if v != null },
  )

  # How each cloud keeps one workspace from the next (D2, #437, #570).
  runtime = {
    aws   = { isolation = "microvm", runtime_class = "isolated-sandbox", user_namespaces = false }
    azure = { isolation = "microvm", runtime_class = "kata-vm-isolation", user_namespaces = false }
  }
  internal_dns_zones = {
    aws   = ["cluster.local", local.c.region == "us-east-1" ? "ec2.internal" : "${local.c.region}.compute.internal"]
    azure = ["cluster.local", "internal.cloudapp.net"]
  }

  # Azure keeps the second copy of the keys and secrets itself once it offers it
  # to us (OPS-06, #580 D); the database's and the files' it has today.
  key_copies = local.c.backup_region != null && var.cloud == "aws"

  # The secrets that platform-api reads, each mounted as a file. It does not
  # start on an empty one, so only those that this installation needs are named.
  api_secrets = toset(concat(
    ["DATABASE_URL", "DATABASE_SYSTEM_URL", "PLATFORM_OIDC_CLIENT_SECRET", "PLATFORM_UNSUBSCRIBE_KEY", "PLATFORM_METRICS_TOKEN", "PLATFORM_OPERATOR_TOKEN"],
    local.c.mail.service == "none" ? [] : ["PLATFORM_SMTP_URL"],
    local.c.runner_image == null ? [] : ["RUNNER_TLS_CA", "RUNNER_TLS_CA_KEY"],
    local.c.secrets,
  ))
  # Read by other programs than platform-api: the internal listener's
  # certificate, and the role that changes the schema when a version is new.
  internal_tls_secrets = { cert = "INTERNAL_TLS_CERT", key = "INTERNAL_TLS_KEY" }
  migration_secrets    = ["DATABASE_MIGRATOR_URL"]

  # platform-api's internal listener as a runner pod reaches it. module.api
  # cannot read it from its own output; the tests hold the two equal.
  api_internal_url = "https://platform-api.nexgile-platform-api.svc.cluster.local:8081"

  mail_from = coalesce(local.c.mail.from, "Nexgile <no-reply@${local.c.domain}>")

  # One proxy for everything that leaves. What is inside the installation and
  # the cloud's own services are reached straight.
  proxy_settings = local.c.proxy == null ? {} : {
    HTTPS_PROXY = local.c.proxy.url
    HTTP_PROXY  = local.c.proxy.url
    NO_PROXY = join(",", distinct(concat(
      ["localhost", "127.0.0.1", "::1", ".svc", ".cluster.local", "169.254.169.254", "169.254.170.23"],
      { aws = [".amazonaws.com"], azure = [".vault.azure.net", ".blob.core.windows.net"] }[var.cloud],
      [local.c.cidr],
      local.c.proxy.direct,
    )))
  }

  settings = merge(
    # A database at AWS is certified by AWS's own authority, which no program
    # trusts by itself (sslmode=verify-full refuses it without this). Before the
    # settings of the customer: a company with an authority of its own names a
    # file with both (docs/cloud/single-customer.md#the-network-of-the-company).
    var.cloud == "aws" ? { NODE_EXTRA_CA_CERTS = "/app/infra/db/aws-database-authorities.pem" } : {},
    local.c.settings,
    module.object_storage.driver_settings,
    module.object_storage.replica == null ? {} : {
      OBJECT_STORAGE_REPLICA_BUCKET   = module.object_storage.replica.bucket
      OBJECT_STORAGE_REPLICA_ENDPOINT = module.object_storage.replica.endpoint
      OBJECT_STORAGE_REPLICA_REGION   = module.object_storage.replica.region
    },
    {
      PLATFORM_SINGLE_ORG            = "1"
      NEXGILE_CLOUD                  = var.cloud
      PLATFORM_PUBLIC_URL            = local.public_url
      PLATFORM_ALLOWED_ORIGINS       = local.public_url
      PLATFORM_KMS_KEY_ID            = module.kms.key_ids["workspace-secrets"]
      PLATFORM_MAX_RUNNING_RUNNERS   = tostring(local.size.max_open_workspaces)
      OBJECT_STORAGE_BUCKET          = module.object_storage.bucket_names["objects"]
      OBJECT_STORAGE_EXPORTS_BUCKET  = module.object_storage.bucket_names["exports"]
      OBJECT_STORAGE_PUBLIC_ENDPOINT = module.object_storage.public_endpoint
      PLATFORM_EMAIL_FROM            = local.mail_from
      PLATFORM_EMAIL_PROVIDER        = local.c.mail.service == "none" ? "none" : "smtp"
    },
    local.c.previews_domain == null ? {} : { PLATFORM_PREVIEWS_ADDRESS = "https://${local.c.previews_domain}" },
    # The company's sign-in, and no other way in beside it.
    {
      PLATFORM_OIDC_ISSUER    = local.c.sign_in.issuer
      PLATFORM_OIDC_CLIENT_ID = local.c.sign_in.client_id
      PLATFORM_EMAIL_SIGNIN   = "0"
    },
    local.c.telemetry_endpoint == null ? { NEXGILE_OTEL_ENABLED = "0" } : {
      NEXGILE_OTEL_ENABLED                                      = "1"
      OTEL_EXPORTER_OTLP_ENDPOINT                               = local.c.telemetry_endpoint
    },
    local.c.runner_image == null ? {} : {
      RUNNER_IMAGE             = local.c.runner_image
      RUNNER_K8S_NAMESPACE     = module.cluster.namespaces.runners
      RUNNER_K8S_REGION        = local.c.region
      RUNNER_K8S_VOLUME_KEY_ID = module.kms.key_ids["data"]
      RUNNER_K8S_PLATFORM_URL  = local.api_internal_url
    },
    local.proxy_settings,
  )
}

module "kms" {
  source         = "../modules/kms/${var.cloud}"
  env            = local.env
  subnet_ids     = module.network.private_subnet_ids
  allowed_cidrs  = local.c.administrator_addresses
  replica_region = local.key_copies ? local.c.backup_region : null
  tags           = local.tags
}

module "network" {
  source       = "../modules/network/${var.cloud}"
  env          = local.env
  cidr         = local.c.cidr
  zones        = local.c.zones
  nat_gateways = local.size.nat_gateways
  tags         = local.tags
}

module "registry" {
  source       = "../modules/registry/${var.cloud}"
  env          = local.env
  repositories = ["platform-api", "cloud-runner"]
  kms_key_id   = module.kms.key_ids["data"]
  tags         = local.tags
}

module "secrets" {
  source     = "../modules/secrets/${var.cloud}"
  env        = local.env
  names      = concat(sort(tolist(local.api_secrets)), values(local.internal_tls_secrets), local.migration_secrets)
  kms_key_id = module.kms.key_ids["data"]
  replica    = local.key_copies ? { region = local.c.backup_region, kms_key_id = lookup(module.kms.replica_key_ids, "data", null) } : null
  # platform-api's identity reads its own secrets and no other; the migrator's
  # is given to the one task that changes the schema.
  readers = { for name in concat(sort(tolist(local.api_secrets)), values(local.internal_tls_secrets)) : name => [module.object_storage.platform_api_principal] }
  tags    = local.tags
}

module "object_storage" {
  source         = "../modules/object-storage/${var.cloud}"
  env            = local.env
  allowed_cidrs  = local.c.administrator_addresses
  replica_region = local.c.backup_region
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
  tags = local.tags
}

module "api" {
  source                      = "../modules/api-service/${var.cloud}"
  env                         = local.env
  cluster_id                  = module.cluster.cluster_id
  identity                    = { id = module.object_storage.platform_api_identity }
  image                       = local.c.platform_image
  cpu                         = local.size.platform_cpu
  memory_mb                   = local.size.platform_memory_mb
  min_instances               = local.size.platform_min
  max_instances               = local.size.platform_max
  subnet_ids                  = module.network.private_subnet_ids
  internal_allowed_subnet_ids = module.network.runner_subnet_ids
  origin_host_name            = local.api_origin_host
  certificate_id              = module.dns.certificate_ids[local.api_origin_host]
  env_vars                    = local.settings
  secret_refs                 = { for name in local.api_secrets : name => { ref = module.secrets.secret_refs[name], as = "file" } }
  internal_tls = {
    cert_ref = module.secrets.secret_refs[local.internal_tls_secrets.cert]
    key_ref  = module.secrets.secret_refs[local.internal_tls_secrets.key]
  }
  tags = local.tags
}

module "postgres" {
  source                  = "../modules/postgres/${var.cloud}"
  env                     = local.env
  instance_size           = local.size.database
  storage_gb              = local.size.database_gb
  max_storage_gb          = local.size.database_max_gb
  ha                      = local.size.database_standby
  kms_key_id              = module.kms.key_ids["data"]
  subnet_ids              = module.network.private_subnet_ids
  allowed_from            = [module.api.service_identity]
  backup_region           = local.c.backup_region
  pitr_retention_days     = 14
  snapshot_retention_days = 35
  tags                    = local.tags
}

module "dns" {
  source                = "../modules/dns-tls/${var.cloud}"
  env                   = local.env
  zone_name             = local.c.domain
  certificate_names     = [local.app_host, local.api_origin_host]
  cdn_certificate_names = [local.app_host]
  cdn_own_certificates  = local.c.previews_certificate == null ? {} : { for host in local.previews_hosts : host => local.c.previews_certificate }
  records               = [for r in module.cdn_app.dns_records : { name = "app", type = r.type, values = r.values }]
  tags                  = local.tags
}

module "dns_frames" {
  source                = "../modules/dns-tls/${var.cloud}"
  env                   = local.env
  zone_name             = local.c.frames_domain
  certificate_names     = [local.frames_host]
  cdn_certificate_names = [local.frames_host]
  cdn_shared_with       = [module.dns.certificate_ids[local.app_host]]
  records               = [for r in module.cdn_frames.dns_records : { name = "frames", type = r.type, values = r.values }]
  tags                  = local.tags
}

module "dns_previews" {
  source                = "../modules/dns-tls/${var.cloud}"
  count                 = length(local.previews_hosts)
  env                   = local.env
  zone_name             = local.c.previews_domain
  certificate_names     = local.previews_hosts
  cdn_certificate_names = local.previews_hosts
  cdn_shared_with       = [module.dns.certificate_ids[local.app_host]]
  own_certificate_ids   = module.dns.cdn_own_certificate_ids
  records               = [for r in module.previews[0].dns_records : { name = "*", type = r.type, values = r.values }]
  tags                  = local.tags
}

module "mail" {
  source        = "../modules/mail/${var.cloud}"
  count         = local.c.mail.service == "cloud" ? 1 : 0
  env           = local.env
  domain        = local.c.domain
  zone_name     = local.c.domain
  zone_id       = module.dns.zone_id
  reports_to    = local.c.mail.reports_to
  data_location = local.c.mail.data_location
  tags          = local.tags
}

module "cdn_app" {
  source            = "../modules/cdn-static-site/${var.cloud}"
  env               = local.env
  bucket            = "web-static"
  bucket_name       = module.object_storage.bucket_names["web-static"]
  origin            = module.object_storage.cdn_origins["web-static"]
  host_name         = local.app_host
  certificate_id    = module.dns.certificate_ids[local.app_host]
  headers_file      = var.web_headers_files.app
  api_origin_url    = module.api.public_url
  api_load_balancer = module.api.load_balancer
  api_edge          = module.api.edge
  tags              = local.tags
}

module "cdn_frames" {
  source         = "../modules/cdn-static-site/${var.cloud}"
  env            = local.env
  bucket         = "web-frames"
  bucket_name    = module.object_storage.bucket_names["web-frames"]
  origin         = module.object_storage.cdn_origins["web-frames"]
  host_name      = local.frames_host
  certificate_id = module.dns_frames.certificate_ids[local.frames_host]
  headers_file   = var.web_headers_files.frames
  frames_only    = true
  tags           = local.tags
}

# Previews of apps (docs/cloud/previews.md): every name below their domain leads
# to platform-api, which knows whose app it is and who may see it.
module "previews" {
  source            = "../modules/previews/${var.cloud}"
  count             = length(local.previews_hosts)
  env               = local.env
  domain            = local.c.previews_domain
  certificate_id    = module.dns_previews[0].certificate_ids[local.previews_hosts[0]]
  api_origin_url    = module.api.public_url
  api_load_balancer = module.api.load_balancer
  api_cdn_origin_id = module.cdn_app.api_cdn_origin_id
  tags              = local.tags
}

module "cluster" {
  source             = "../modules/cluster/${var.cloud}"
  env                = local.env
  kubernetes_version = "1.37"
  subnet_ids         = module.network.private_subnet_ids
  kms_key_id         = module.kms.key_ids["data"]
  admin_identities   = local.c.administrators
  api_allowed_cidrs  = local.c.administrator_addresses
  tags               = local.tags
}

module "runner_hosts" {
  source             = "../modules/runner-hosts/${var.cloud}"
  env                = local.env
  cluster_id         = module.cluster.cluster_id
  namespace          = module.cluster.namespaces.runners
  subnet_ids         = module.network.runner_subnet_ids
  subnet_cidrs       = module.network.runner_subnet_cidrs
  host_size          = local.size.host
  min_hosts          = local.size.min_hosts
  max_hosts          = local.size.max_hosts
  runtime            = local.runtime[var.cloud]
  kms_key_id         = module.kms.key_ids["data"]
  image_repository   = module.registry.repository_urls["cloud-runner"]
  ingress_identities = [module.api.service_identity]
  platform_internal = {
    address = split(":", module.api.internal_address)[0]
    port    = tonumber(split(":", module.api.internal_address)[1])
  }
  egress             = { nat_egress_ips = module.network.nat_egress_ips }
  denied_cidrs       = module.network.private_subnet_cidrs
  internal_dns_zones = local.internal_dns_zones[var.cloud]
  tags               = local.tags
}

# What the cloud itself sees, told by email. The product's own metrics go to
# telemetry_endpoint, when the customer has one.
module "watch" {
  source              = "../modules/watch/${var.cloud}"
  env                 = local.env
  alert_recipients    = [for r in local.c.alert_recipients : r if strcontains(r, "@")]
  app_host            = local.app_host
  cdn_certificate_id  = module.dns.certificate_ids[local.app_host]
  database_id         = module.postgres.identifier
  database_storage_gb = local.size.database_gb
  tags                = local.tags
}

module "budgets" {
  source             = "../modules/budgets/${var.cloud}"
  env                = local.env
  monthly_budget_usd = local.c.monthly_budget_usd
  alert_recipients   = local.c.alert_recipients
  tags               = local.tags
}
