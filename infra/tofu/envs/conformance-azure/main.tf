# The Azure conformance environment (OPS-17 step 1): what staging is built
# from, on Azure, small, applied, tested and destroyed by
# .github/workflows/cloud-conformance.yml. env is conf<run>, so every name is
# the run's own, every resource says nexgile:env = conformance, and nothing
# blocks the destroy (modules' contracts). object-storage, the CDN and the
# services (api-service, runner-hosts) join when their Azure folders exist
# (#416).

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
}

# The environment's resource group, which every Azure folder works in
# (nexgile-<env>). The folders find it by name, so each module waits for it.
resource "azurerm_resource_group" "env" {
  name     = "nexgile-${local.env}"
  location = var.location
  tags     = merge(local.tags, { "nexgile:env" = "conformance" })
}

# Until api-service has an Azure folder (#416), the run makes the identity
# platform-api would run as and the application security group its nodes
# would join, so the secrets' grants and the database's rule are applied for
# real.
resource "azurerm_user_assigned_identity" "platform_api" {
  name                = "nexgile-${local.env}-platform-api"
  resource_group_name = azurerm_resource_group.env.name
  location            = azurerm_resource_group.env.location
  tags                = azurerm_resource_group.env.tags
}

resource "azurerm_application_security_group" "platform_api" {
  name                = "nexgile-${local.env}-platform-api"
  resource_group_name = azurerm_resource_group.env.name
  location            = azurerm_resource_group.env.location
  tags                = azurerm_resource_group.env.tags
}

module "kms" {
  source = "../../modules/kms/${var.cloud}"
  env    = local.env
  # Key Vault's shortest retention: a run's vault name is free a week after
  # its destroy.
  deletion_window_days = 7
  # The vault's firewall admits the job, which creates the keys and secret
  # entries, and the private subnets, where pods mount secrets.
  allowed_cidrs = var.deployer_cidrs
  subnet_ids    = module.network.private_subnet_ids
  tags          = local.tags
  depends_on    = [azurerm_resource_group.env]
}

module "network" {
  source     = "../../modules/network/${var.cloud}"
  env        = local.env
  cidr       = var.cidr
  zones      = var.zones
  tags       = local.tags
  depends_on = [azurerm_resource_group.env]
}

module "registry" {
  source     = "../../modules/registry/${var.cloud}"
  env        = local.env
  kms_key_id = module.kms.key_ids["data"]
  tags       = local.tags
  depends_on = [azurerm_resource_group.env]
}

module "secrets" {
  source     = "../../modules/secrets/${var.cloud}"
  env        = local.env
  names      = local.secret_names
  kms_key_id = module.kms.key_ids["data"]
  readers    = { for n in local.secret_names : n => [azurerm_user_assigned_identity.platform_api.principal_id] if n != "DATABASE_MIGRATOR_URL" }
  tags       = local.tags
  depends_on = [azurerm_resource_group.env]
}

module "postgres" {
  source              = "../../modules/postgres/${var.cloud}"
  env                 = local.env
  instance_size       = "GP_Standard_D2ds_v5"
  storage_gb          = 32
  ha                  = false
  deletion_protection = false
  kms_key_id          = module.kms.key_ids["data"]
  subnet_ids          = module.network.private_subnet_ids
  allowed_from        = [azurerm_application_security_group.platform_api.id]
  tags                = local.tags
  # The database's rules go into network's security group, found by name.
  depends_on = [azurerm_resource_group.env, module.network]
}

module "cluster" {
  source              = "../../modules/cluster/${var.cloud}"
  env                 = local.env
  kubernetes_version  = "1.37"
  subnet_ids          = module.network.private_subnet_ids
  kms_key_id          = module.kms.key_ids["data"]
  admin_identities    = var.admin_identities
  deployer_identities = []
  api_allowed_cidrs   = var.api_allowed_cidrs
  tags                = local.tags
  # The cluster reads network's API server subnet and security groups by name,
  # and grants its kubelets AcrPull on registry's registry, also by name.
  depends_on = [azurerm_resource_group.env, module.network, module.registry]
}

module "budgets" {
  source             = "../../modules/budgets/${var.cloud}"
  env                = local.env
  monthly_budget_usd = var.monthly_budget_usd
  alert_recipients   = var.alert_recipients
  tags               = local.tags
}
