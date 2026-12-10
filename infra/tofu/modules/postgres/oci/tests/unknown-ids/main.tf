# Feeds this folder what an environment's first apply feeds it: ids that exist
# only after apply. The plan must still know how many of each resource there
# are.

resource "terraform_data" "id" {
  for_each = toset(["subnet-a", "subnet-b", "client", "key"])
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
  source        = "../.."
  env           = "staging"
  instance_size = "PostgreSQL.VM.Standard.E5.Flex/2/16"
  storage_gb    = 50
  kms_key_id    = local.later["key"]
  subnet_ids    = [local.later["subnet-a"], local.later["subnet-b"]]
  allowed_from  = [local.later["client"]]
  backup_region = "us-phoenix-1"
  oci           = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
