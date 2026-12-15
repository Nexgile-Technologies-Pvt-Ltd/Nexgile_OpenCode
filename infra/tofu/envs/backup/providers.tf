# Nexgile's own environments run on AWS (D2, ADR 0002). The person applying
# this environment brings the credentials of the nexgile-backup account; the
# provider refuses every other account, so a dump bucket is never made in an
# environment's own account.

provider "aws" {
  region              = var.region
  allowed_account_ids = [var.account_id]
}
