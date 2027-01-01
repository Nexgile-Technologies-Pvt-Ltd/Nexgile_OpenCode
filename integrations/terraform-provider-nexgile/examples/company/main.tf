# A whole company: people, groups, roles, budgets, rules, secrets, environments and an automation.
# Each part is a file of its own, so that a review sees what it is about.

terraform {
  required_version = ">= 1.11"
  required_providers {
    nexgile = {
      source = "nexgile-technologies-pvt-ltd/nexgile"
    }
  }
}

# The address, the organisation and the token come from NEXGILE_URL, NEXGILE_ORG and NEXGILE_TOKEN.
provider "nexgile" {}

data "nexgile_organization" "this" {}

output "organization" {
  description = "The organisation that these files belong to."
  value       = data.nexgile_organization.this.name
}
