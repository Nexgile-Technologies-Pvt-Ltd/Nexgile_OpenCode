# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation (OPS-02 M2) replaces this file with its resources.

locals {
  outputs = {
    endpoint               = "https://storage.stub.invalid"
    public_endpoint        = "https://storage.stub.invalid"
    platform_api_identity  = "stub-identity:${var.env}:platform-api-storage"
    platform_api_principal = "stub-identity:${var.env}:platform-api-storage"
    driver_settings        = { OBJECT_STORAGE_REGION = "stub-region" }
    cdn_origins            = { for k in keys(var.buckets) : k => { host = "${local.bucket_names[k]}.stub.invalid", private_link_target_id = "" } if contains(["web-static", "web-frames"], k) }
    replica                = var.replica_region == null || !contains(keys(var.buckets), "objects") ? null : { bucket = local.replica_name, endpoint = "https://storage.stub.invalid", region = var.replica_region }
  }
}
