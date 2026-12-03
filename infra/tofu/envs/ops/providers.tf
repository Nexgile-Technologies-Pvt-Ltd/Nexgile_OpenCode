# Nexgile's own environments run on AWS (D2, ADR 0002). The person or the deploy
# role applying this environment brings the credentials of the nexgile-ops
# account; nothing here names a key.

provider "aws" {
  region = var.region
}
