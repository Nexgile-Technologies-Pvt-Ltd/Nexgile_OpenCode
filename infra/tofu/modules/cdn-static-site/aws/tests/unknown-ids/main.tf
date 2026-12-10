# Feeds this folder what an environment's first apply feeds it: ids that exist
# only after apply (the bucket, the certificate, the API's internal load
# balancer). The plan must still know how many of each resource there are.
# api_origin_url is known at plan: on AWS api-service makes public_url from
# origin_host_name.

resource "terraform_data" "id" {
  for_each = toset(["bucket", "certificate", "load-balancer"])
}

locals {
  # A provider's computed id is unknown at plan, and OpenTofu does not even
  # know it is not null; jsondecode(jsonencode()) forgets that too.
  later = { for k, d in terraform_data.id : k => jsondecode(jsonencode(d.id)) }
}

module "this" {
  source         = "../.."
  env            = "staging"
  bucket         = "web-static"
  bucket_name    = local.later["bucket"]
  origin         = { host = local.later["bucket"] }
  host_name      = "app.staging.example.com"
  certificate_id = local.later["certificate"]
  headers_file   = "tests/fixtures/web/_headers.json"
  api_origin_url = "https://api-origin.staging.example.com"
  # api-service's load_balancer: known to be given, its ARN not yet.
  api_load_balancer = { id = local.later["load-balancer"] }
  api_edge = {
    rate_limit = { key = "client_ip", paths = "/*", requests = 1200, window_seconds = 60, status = 429, exempt_cidrs = ["198.51.100.0/24"] }
    max_body   = { bytes = 52428800, status = 413 }
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
