# The Oracle Cloud conformance environment (OPS-17 step 1): what staging is
# built from, on OCI, small, applied, tested and destroyed by
# .github/workflows/cloud-conformance.yml. env is conf<run>, so every name is
# the run's own, every resource says nexgile:env = conformance (nexgile_env as
# a freeform tag), and nothing blocks the destroy (modules' contracts). The
# runs share the conformance compartment; a destroyed run's vault waits there
# for its deletion window. object-storage, the CDN and the services
# (api-service, runner-hosts) join when their OCI folders exist (#416).
# ci-access never joins: its contract takes staging or production only, and its
# identity domain trust, users and deny policy need rights a run is not given.

locals {
  env = "conf${var.run}"
  # The clean-up job deletes what a run left once nexgile:expires has passed.
  tags     = merge(var.tags, { "nexgile:expires" = var.expires_at })
  freeform = { for k, v in merge(local.tags, { "nexgile:env" = "conformance" }) : replace(k, "/[^A-Za-z0-9_-]/", "_") => v }

  # The secrets platform-api reads (OPS-02 step 7), as staging names them, so
  # the contract suites meet the same layout.
  secret_names = [
    "DATABASE_URL", "DATABASE_SYSTEM_URL", "DATABASE_MIGRATOR_URL", "PLATFORM_OIDC_CLIENT_SECRET",
    "PLATFORM_MASTER_KEY", "PLATFORM_UNSUBSCRIBE_KEY", "PLATFORM_METRICS_TOKEN", "PLATFORM_OPERATOR_TOKEN",
    "INTERNAL_TLS_CERT", "INTERNAL_TLS_KEY",
  ]
}

# Until api-service has an OCI folder (#416), the run makes the dynamic group
# platform-api's nodes would belong to and the network security group they
# would join, so the secrets' grants and the database's rules are applied for
# real. The group holds the instances in the conformance compartment.
resource "oci_identity_dynamic_group" "platform_api" {
  compartment_id = var.oci.tenancy_id
  name           = "nexgile-${local.env}-platform-api"
  description    = "Stand-in for platform-api's nodes in conformance run ${var.run} (OPS-17)."
  matching_rule  = "ALL {instance.compartment.id = '${var.oci.compartment_id}'}"
  freeform_tags  = local.freeform
}

resource "oci_core_network_security_group" "platform_api" {
  compartment_id = var.oci.compartment_id
  vcn_id         = module.network.network_id
  display_name   = "nexgile-${local.env}-platform-api"
  freeform_tags  = local.freeform
}

module "kms" {
  source = "../../modules/kms/${var.cloud}"
  env    = local.env
  # The shortest window: a run's vault and keys go a week after its destroy.
  deletion_window_days = 7
  oci                  = var.oci
  tags                 = local.tags
}

module "network" {
  source = "../../modules/network/${var.cloud}"
  env    = local.env
  cidr   = var.cidr
  zones  = var.zones
  oci    = var.oci
  tags   = local.tags
}

module "registry" {
  source     = "../../modules/registry/${var.cloud}"
  env        = local.env
  kms_key_id = module.kms.key_ids["data"]
  oci        = var.oci
  tags       = local.tags
}

module "secrets" {
  source     = "../../modules/secrets/${var.cloud}"
  env        = local.env
  names      = local.secret_names
  kms_key_id = module.kms.key_ids["data"]
  readers    = { for n in local.secret_names : n => [oci_identity_dynamic_group.platform_api.name] if n != "DATABASE_MIGRATOR_URL" }
  oci        = var.oci
  tags       = local.tags
  # The secrets find the run's vault by name.
  depends_on = [module.kms]
}

module "postgres" {
  source              = "../../modules/postgres/${var.cloud}"
  env                 = local.env
  instance_size       = "PostgreSQL.VM.Standard.E5.Flex/2/16"
  storage_gb          = 50
  ha                  = false
  deletion_protection = false
  kms_key_id          = module.kms.key_ids["data"]
  subnet_ids          = module.network.private_subnet_ids
  allowed_from        = [oci_core_network_security_group.platform_api.id]
  oci                 = var.oci
  tags                = local.tags
  # The admin password's secret goes into the run's vault, found by name.
  depends_on = [module.kms]
}

module "cluster" {
  source              = "../../modules/cluster/${var.cloud}"
  env                 = local.env
  kubernetes_version  = "1.37"
  subnet_ids          = module.network.private_subnet_ids
  kms_key_id          = module.kms.key_ids["data"]
  admin_identities    = var.admin_identities
  deployer_identities = []
  oci                 = var.oci
  tags                = local.tags
}

module "budgets" {
  source             = "../../modules/budgets/${var.cloud}"
  env                = local.env
  monthly_budget_usd = var.monthly_budget_usd
  alert_recipients   = var.alert_recipients
  oci                = var.oci
  tags               = local.tags
}
