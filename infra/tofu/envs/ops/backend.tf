# State of the ops environment, in the bucket this environment creates. The first
# apply runs with local state (a backend_override.tf with a local backend, which
# git ignores); then `tofu init -migrate-state` moves it here
# (docs/cloud/infrastructure.md step 2).
# S3's own lock file (use_lockfile, OpenTofu 1.10+) replaces a lock table.

terraform {
  backend "s3" {
    bucket       = "nexgile-ops-tofu-state"
    key          = "ops/terraform.tfstate"
    region       = "us-east-2"
    encrypt      = true
    use_lockfile = true
  }
}
