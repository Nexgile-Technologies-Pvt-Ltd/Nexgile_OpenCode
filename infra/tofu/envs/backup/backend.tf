# State of the backup environment, in the ops account's state bucket like
# every environment's (docs/cloud/infrastructure.md). S3's own lock file
# (use_lockfile, OpenTofu 1.10+) replaces a lock table.

terraform {
  backend "s3" {
    bucket       = "nexgile-ops-tofu-state"
    key          = "backup/terraform.tfstate"
    region       = "us-east-2"
    encrypt      = true
    use_lockfile = true
  }
}
