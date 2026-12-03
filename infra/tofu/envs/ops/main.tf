# The ops environment (OPS-02 step 1): OpenTofu state for every environment and
# the audit log of every account. Modules come from modules/<name>/<cloud>/.

locals {
  env = "ops"
}

module "kms" {
  source = "../../modules/kms/${var.cloud}"
  env    = local.env
  tags   = var.tags
}

# One versioned bucket holds every environment's state (keys <env>/terraform.tfstate);
# old versions are kept a year, so a bad apply can be rolled back.
module "state" {
  source = "../../modules/object-storage/${var.cloud}"
  env    = local.env
  tags   = var.tags
  buckets = {
    tofu-state = {
      versioning = true
      kms_key_id = module.kms.key_ids["data"]
      lifecycle  = { noncurrent_expire_days = 365 }
    }
  }
}
