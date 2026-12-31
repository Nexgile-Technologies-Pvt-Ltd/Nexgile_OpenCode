resource "nexgile_rule_set" "careful" {
  name        = "Careful"
  description = "For everything that has to do with money"

  rules = {
    mode      = "ask"
    approvals = ["commands", "push"]
    network = {
      packages = true
      hosts    = ["api.example.com"]
    }
    sharing = "org"
  }
}
