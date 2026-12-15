# The backup account of Nexgile's own environments (D2: AWS, us-west-2). The
# values left null or empty are Aryan's (#580 A and E); the plan stops until
# each is set.
cloud      = "aws"
region     = "us-west-2"
account_id = null # nexgile-backup's account id
tags = {
  "nexgile:owner"       = "platform"
  "nexgile:cost-center" = "ops"
}

environments = {
  staging    = { account_id = null } # nexgile-staging's account id
  production = { account_id = null } # nexgile-production's account id
}

# The two people who may read the dumps for a restore (#580 E).
operator_principals = []
