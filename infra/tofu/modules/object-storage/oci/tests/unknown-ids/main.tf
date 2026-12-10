# Feeds this folder what an environment's first apply feeds it: ids that exist
# only after apply (the keys). The plan must still know how many of each resource
# there are.

resource "terraform_data" "id" {
  for_each = toset(["data", "backups"])
}

locals {
  # A provider's computed id is unknown at plan, and OpenTofu does not even
  # know it is not null; jsondecode(jsonencode()) forgets that too.
  later = { for k, d in terraform_data.id : k => jsondecode(jsonencode(d.id)) }
}

terraform {
  required_providers {
    oci = {
      source = "oracle/oci"
    }
  }
}

module "this" {
  source = "../.."
  env    = "staging"
  oci    = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
  buckets = {
    objects = {
      versioning = true
      kms_key_id = local.later["data"]
      lifecycle  = { noncurrent_expire_days = 35 }
    }
    exports = {
      versioning = false
      kms_key_id = local.later["data"]
      lifecycle  = { expire_days = 8 }
    }
    web-static = { versioning = true, kms_key_id = local.later["data"] }
    backups    = { versioning = true, kms_key_id = local.later["backups"] }
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
