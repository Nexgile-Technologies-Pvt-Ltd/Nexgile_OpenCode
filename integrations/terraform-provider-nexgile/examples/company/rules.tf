# How careful the agents are, by name.
locals {
  rules = {
    Normal  = { about = "For most of our work", mode = "guarded", approvals = ["push"], hosts = [] }
    Careful = { about = "For everything that has to do with money", mode = "ask", approvals = ["commands", "push", "web"], hosts = ["api.payments.example.com"] }
  }
}

resource "nexgile_rule_set" "all" {
  for_each    = local.rules
  name        = each.key
  description = each.value.about
  rules = {
    mode      = each.value.mode
    approvals = each.value.approvals
    network = {
      packages = true
      hosts    = each.value.hosts
    }
  }
}

resource "nexgile_rule_place" "repository" {
  for_each = var.repositories
  set_id   = nexgile_rule_set.all[each.value.rules].id
  place    = "repository"
  place_id = data.nexgile_repository.all[each.key].id
}

# From where the agents may load something, whatever the rules of a repository say.
resource "nexgile_network" "this" {
  allowed_hosts = ["packages.example.com", "*.docs.example.com"]
}

resource "nexgile_message_rule" "customers" {
  name = "No customer numbers"
  what = {
    kind    = "pattern"
    pattern = "KD-[0-9]{6}"
  }
  then = "hide"
}
