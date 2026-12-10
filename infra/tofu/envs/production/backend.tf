# State of the production environment, in the bucket envs/ops creates, under
# production/terraform.tfstate. S3's own lock file (use_lockfile, OpenTofu 1.10+)
# replaces a lock table.
#
# The bucket is in the nexgile-ops account and this environment in
# nexgile-production (D2), so the backend and the provider sign in to different
# accounts. `tofu init` takes the ops account's sign-in for the backend, for
# example an IAM Identity Center profile: `tofu init -backend-config=profile=<ops profile>`.
# The aws provider then uses the production account's (AWS_PROFILE), and refuses
# any other account (providers.tf). Neither profile name nor account id is
# written here.

terraform {
  backend "s3" {
    bucket       = "nexgile-ops-tofu-state"
    key          = "production/terraform.tfstate"
    region       = "us-east-2"
    encrypt      = true
    use_lockfile = true
  }
}
