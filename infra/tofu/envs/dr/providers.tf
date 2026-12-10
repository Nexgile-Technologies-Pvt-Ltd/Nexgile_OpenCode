# Nexgile's own environments run on AWS (D2, ADR 0002). The person applying
# this environment brings the credentials of the nexgile-dr account; the
# provider refuses every other account, so the clean-up role is never made
# where it could delete an environment's own database.

provider "aws" {
  region              = var.region
  allowed_account_ids = [var.account_id]
}
