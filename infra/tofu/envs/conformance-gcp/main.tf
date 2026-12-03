# The GCP conformance environment (OPS-17 step 1): what staging is built from,
# on Google Cloud, small, applied, tested and destroyed by
# .github/workflows/cloud-conformance.yml. env is conf<run>, so every name is
# the run's own, every resource says nexgile:env = conformance, and nothing
# blocks the destroy (modules' contracts). The services (api-service,
# runner-hosts) and the CDN join when their GCP folders exist.

locals {
  env = "conf${var.run}"
  # The clean-up job deletes what a run left once nexgile:expires has passed.
  tags = merge(var.tags, { "nexgile:expires" = var.expires_at })

  # The secrets platform-api reads (OPS-02 step 7), as staging names them, so
  # the contract suites meet the same layout.
  secret_names = [
    "DATABASE_URL", "DATABASE_SYSTEM_URL", "DATABASE_MIGRATOR_URL", "PLATFORM_OIDC_CLIENT_SECRET",
    "PLATFORM_MASTER_KEY", "PLATFORM_UNSUBSCRIBE_KEY", "PLATFORM_METRICS_TOKEN", "PLATFORM_OPERATOR_TOKEN",
    "INTERNAL_TLS_CERT", "INTERNAL_TLS_KEY",
  ]
  platform_api = "serviceAccount:${module.object_storage.platform_api_identity}"
}

module "kms" {
  source = "../../modules/kms/${var.cloud}"
  env    = local.env
  # The shortest window: a run's key versions go a week after its destroy.
  deletion_window_days = 7
  tags                 = local.tags
}

module "network" {
  source = "../../modules/network/${var.cloud}"
  env    = local.env
  cidr   = var.cidr
  zones  = var.zones
  tags   = local.tags
}

module "registry" {
  source     = "../../modules/registry/${var.cloud}"
  env        = local.env
  kms_key_id = module.kms.key_ids["data"]
  tags       = local.tags
}

module "secrets" {
  source     = "../../modules/secrets/${var.cloud}"
  env        = local.env
  names      = local.secret_names
  kms_key_id = module.kms.key_ids["data"]
  readers    = { for n in local.secret_names : n => [local.platform_api] if n != "DATABASE_MIGRATOR_URL" }
  tags       = local.tags
}

module "object_storage" {
  source = "../../modules/object-storage/${var.cloud}"
  env    = local.env
  tags   = local.tags
  buckets = {
    objects = {
      versioning = true
      kms_key_id = module.kms.key_ids["data"]
      lifecycle  = { noncurrent_expire_days = 35 }
    }
    exports = {
      versioning = false
      kms_key_id = module.kms.key_ids["data"]
      lifecycle  = { expire_days = 8 }
    }
    backups = { versioning = true, kms_key_id = module.kms.key_ids["backups"] }
  }
}

module "postgres" {
  source              = "../../modules/postgres/${var.cloud}"
  env                 = local.env
  instance_size       = "db-custom-1-3840"
  storage_gb          = 20
  ha                  = false
  deletion_protection = false
  kms_key_id          = module.kms.key_ids["data"]
  subnet_ids          = module.network.private_subnet_ids
  allowed_from        = [local.platform_api]
  tags                = local.tags
}

module "cluster" {
  source              = "../../modules/cluster/${var.cloud}"
  env                 = local.env
  kubernetes_version  = "1.37"
  subnet_ids          = module.network.private_subnet_ids
  runner_subnet_ids   = module.network.runner_subnet_ids
  kms_key_id          = module.kms.key_ids["data"]
  admin_identities    = var.admin_identities
  deployer_identities = []
  api_allowed_cidrs   = var.api_allowed_cidrs
  tags                = local.tags
}

module "budgets" {
  source             = "../../modules/budgets/${var.cloud}"
  env                = local.env
  monthly_budget_usd = var.monthly_budget_usd
  alert_recipients   = var.alert_recipients
  tags               = local.tags
}
