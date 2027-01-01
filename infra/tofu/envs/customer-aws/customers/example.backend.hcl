# Where the state of one customer's installation is. Copy it to <name>.backend.hcl
# beside it, which Git ignores.
#
#   tofu init -reconfigure -backend-config=customers/<name>.backend.hcl

bucket = "nexgile-custshop1-tofu-state"
region = "eu-central-1"
