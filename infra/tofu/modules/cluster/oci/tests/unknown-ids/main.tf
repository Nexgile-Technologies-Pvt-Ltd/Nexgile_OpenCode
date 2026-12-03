# Feeds this folder what an environment's first apply feeds it: ids that exist
# only after apply (the network's subnets, the data key, ci-access's deploy
# identity). The plan must still know how many of each resource there are.

resource "terraform_data" "id" {
  for_each = toset(["subnet-a", "subnet-b", "key", "deployer"])
}

locals {
  # A provider's computed id is unknown at plan, and OpenTofu does not even
  # know it is not null; jsondecode(jsonencode()) forgets that too.
  later = { for k, d in terraform_data.id : k => jsondecode(jsonencode(d.id)) }
}

# The OCI provider is not HashiCorp's, so this folder names it too.
terraform {
  required_providers {
    oci = {
      source = "oracle/oci"
    }
  }
}

module "this" {
  source              = "../.."
  env                 = "staging"
  kubernetes_version  = "1.37"
  subnet_ids          = [local.later["subnet-a"], local.later["subnet-b"]]
  kms_key_id          = local.later["key"]
  admin_identities    = ["ocid1.group.oc1..aaaaaaaaengineers"]
  deployer_identities = [local.later["deployer"]]
  oci                 = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
