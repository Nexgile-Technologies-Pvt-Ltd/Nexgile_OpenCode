# The ops environment of Nexgile's own deployment (D2: AWS, us-east-2).
cloud         = "aws"
region        = "us-east-2"
backup_region = "us-west-2"
tags = {
  "nexgile:owner"       = "platform"
  "nexgile:cost-center" = "ops"
}
