# Feeds this folder what an environment's first apply feeds it: ids that exist
# only after apply (the runner subnets, the data key, the
# registry's repository, platform-api's identity). The plan must still know
# how many of each resource there are.

resource "terraform_data" "id" {
  for_each = toset(["subnet-a", "subnet-b", "key", "platform"])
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
  source = "../.."
  env    = "staging"
  # cluster/oci's cluster_id is the cluster's name, known at plan.
  cluster_id   = "nexgile-staging"
  subnet_ids   = [local.later["subnet-a"], local.later["subnet-b"]]
  subnet_cidrs = ["10.20.96.0/22", "10.20.100.0/22"]
  host_size    = "128-vcpu-1024-gb"
  min_hosts    = 1
  max_hosts    = 4
  runtime = {
    isolation       = "microvm"
    user_namespaces = false
  }
  kms_key_id = local.later["key"]
  # The registry's URL is known at plan: it is made of the region key, namespace and name.
  image_repository   = "iad.ocir.io/axaxnpcrorw5/nexgile-staging/cloud-runner"
  ingress_identities = [local.later["platform"]]
  platform_internal = {
    address = "platform-api.nexgile-platform-api.svc.cluster.local"
    port    = 8081
  }
  egress = {
    nat_egress_ips = ["198.51.100.40"]
  }
  oci                = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
  denied_cidrs       = ["10.20.0.0/20", "10.20.16.0/20"]
  internal_dns_zones = ["cluster.local"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
