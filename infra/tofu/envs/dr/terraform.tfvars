# The DR account of Nexgile's own environments (D2: AWS, in the backup region
# us-west-2), where the monthly production drills restore their copies. The
# value left null is Aryan's (#580 A); the plan stops until it is set.
cloud      = "aws"
region     = "us-west-2"
account_id = null # nexgile-dr's account id
repository = "Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode"
tags = {
  "nexgile:owner"       = "platform"
  "nexgile:cost-center" = "ops"
}
