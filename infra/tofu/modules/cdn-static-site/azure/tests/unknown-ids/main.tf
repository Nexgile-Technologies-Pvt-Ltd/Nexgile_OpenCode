# Feeds this folder what an environment's first apply feeds it: ids that exist
# only after apply (the site's account, the custom domain, the API's Private
# Link Service). The plan must still know how many of each resource there are.

resource "terraform_data" "id" {
  for_each = toset(["host", "account", "domain", "load-balancer"])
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
  bucket_name    = "nexgile-staging-web-static"
  origin         = { host = local.later["host"], private_link_target_id = local.later["account"] }
  host_name      = "app.staging.example.com"
  certificate_id = local.later["domain"]
  headers_file   = "tests/fixtures/web/_headers.json"
  api_origin_url = "https://platform-api.nexgile-staging.svc.cluster.local"
  # api-service's load_balancer: known to be given, its id not yet.
  api_load_balancer = { id = local.later["load-balancer"] }
  path_routes       = [{ path_pattern = "/hooks/*", origin_url = "https://hooks.staging.example.com" }]
  api_edge = {
    rate_limit = { key = "client_ip", paths = "/*", requests = 1200, window_seconds = 60, status = 429, exempt_cidrs = ["198.51.100.0/24"] }
    max_body   = { bytes = 52428800, status = 413 }
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}
