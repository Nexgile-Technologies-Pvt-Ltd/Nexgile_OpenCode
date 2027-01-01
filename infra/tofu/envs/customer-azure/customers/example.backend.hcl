# Where the state of one customer's installation is. Copy it to <name>.backend.hcl
# beside it, which Git ignores.
#
#   tofu init -reconfigure -backend-config=customers/<name>.backend.hcl

subscription_id      = "22222222-2222-2222-2222-222222222222"
resource_group_name  = "nexgile-custshop1-state"
storage_account_name = "nexgilecustshop1state"
