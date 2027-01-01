# State of one customer's installation. Every customer has a state of its own, in a
# bucket in the account that holds the installation, so nothing about one stands
# beside another's. The names are given to tofu init and written nowhere here:
#
#   tofu init -reconfigure -backend-config=customers/<name>.backend.hcl
#
# docs/cloud/single-customer.md makes the bucket (versioned, encrypted, private).
# S3's own lock file (use_lockfile) keeps two people from applying at once.

terraform {
  backend "s3" {
    key          = "installation/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
  }
}
