# Feeds this folder what an environment's first apply feeds it: ids that exist
# only after apply (the bucket's origin, the host's certificate, the API's
# private load balancer). The plan must still know how many of each resource
# there are. The origin is unknown here, so the site's refusal waits for
# apply and the rest of the edge is planned.

resource "terraform_data" "id" {
  for_each = toset(["host", "certificate", "load-balancer"])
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
  source         = "../.."
  env            = "staging"
  bucket         = "web-static"
  bucket_name    = "nexgile-staging-web-static"
  origin         = { host = local.later["host"] }
  host_name      = "app.staging.example.com"
  certificate_id = local.later["certificate"]
  headers_file   = "apps/web/dist/_headers.json"
  api_origin_url = "https://api-origin.staging.example.com"
  # api-service's load_balancer: known to be given, its id not yet.
  api_load_balancer = { id = local.later["load-balancer"] }
  api_edge = {
    rate_limit = { key = "client_ip", paths = "/*", requests = 1200, window_seconds = 60, status = 429, exempt_cidrs = ["198.51.100.0/24"] }
    max_body   = { bytes = 52428800, status = 413 }
  }
  oci = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

# The frames host: no API, no firewall.
module "frames" {
  source         = "../.."
  env            = "staging"
  bucket         = "web-frames"
  bucket_name    = "nexgile-staging-web-frames"
  origin         = { host = local.later["host"] }
  host_name      = "frames.staging.example-frames.com"
  certificate_id = local.later["certificate"]
  headers_file   = "apps/web/dist-frames/_headers.json"
  frames_only    = true
  oci            = { tenancy_id = "ocid1.tenancy.oc1..aaaaaaaatenancy", compartment_id = "ocid1.compartment.oc1..aaaaaaaastaging", region = "us-ashburn-1" }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
