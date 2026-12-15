# Contract tests of the network module (OPS-02 M1): no cloud account needed.

variables {
  env   = "staging"
  cidr  = "10.20.0.0/16"
  zones = ["zone-a", "zone-b"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "two_zones_give_one_private_and_one_public_subnet_each" {
  command = plan

  assert {
    condition     = length(output.private_subnet_ids) == 2 && length(output.public_subnet_ids) == 2
    error_message = "Expected one private and one public subnet per zone."
  }
  assert {
    condition     = output.private_subnet_cidrs == ["10.20.0.0/20", "10.20.16.0/20"]
    error_message = "Private subnets must be the first blocks of the range."
  }
  assert {
    condition     = output.public_subnet_cidrs == ["10.20.128.0/20", "10.20.144.0/20"]
    error_message = "Public subnets must start in the upper half of the range."
  }
  assert {
    condition     = length(setintersection(toset(output.private_subnet_cidrs), toset(output.public_subnet_cidrs))) == 0
    error_message = "Private and public subnets must not overlap."
  }
  assert {
    condition     = output.runner_subnet_cidrs == ["10.20.96.0/22", "10.20.100.0/22"] && length(output.runner_subnet_ids) == 2
    error_message = "Runner subnets must be /22 blocks from block 6 of the range, one per zone."
  }
  assert {
    condition     = length(output.nat_egress_ips) == 2 && output.network_id != ""
    error_message = "Every output of the contract must be present."
  }
}

run "tags_carry_env_service_owner_and_cost_center" {
  command = plan

  assert {
    condition = (
      output.tags["nexgile:env"] == "staging" &&
      output.tags["nexgile:service"] == "network" &&
      output.tags["nexgile:owner"] == "platform" &&
      output.tags["nexgile:cost-center"] == "cloud"
    )
    error_message = "Every resource must carry the four nexgile: tags."
  }
}

run "module_sets_env_tag_even_if_caller_passes_another" {
  command = plan
  variables {
    tags = {
      "nexgile:owner"       = "platform"
      "nexgile:cost-center" = "cloud"
      "nexgile:env"         = "production"
    }
  }

  assert {
    condition     = output.tags["nexgile:env"] == "staging"
    error_message = "nexgile:env must come from var.env."
  }
}

run "six_zones_fit_without_overlap" {
  command = plan
  variables {
    cidr  = "10.30.0.0/20"
    zones = ["a", "b", "c", "d", "e", "f"]
  }

  assert {
    condition     = length(distinct(concat(output.private_subnet_cidrs, output.public_subnet_cidrs, output.runner_subnet_cidrs))) == 18
    error_message = "Eighteen distinct subnets expected for six zones."
  }
  # No runner subnet overlaps a private or public one: the first and last
  # address of every runner subnet lies outside every other subnet.
  assert {
    condition = alltrue(flatten([for r in output.runner_subnet_cidrs : [
      for o in concat(output.private_subnet_cidrs, output.public_subnet_cidrs) : (
        parseint(join("", [for p in split(".", cidrhost(r, 0)) : format("%03d", tonumber(p))]), 10) > parseint(join("", [for p in split(".", cidrhost(o, -1)) : format("%03d", tonumber(p))]), 10) ||
        parseint(join("", [for p in split(".", cidrhost(r, -1)) : format("%03d", tonumber(p))]), 10) < parseint(join("", [for p in split(".", cidrhost(o, 0)) : format("%03d", tonumber(p))]), 10)
      )
    ]]))
    error_message = "Runner subnets must not overlap the private or public subnets."
  }
}

run "one_zone_is_refused" {
  command = plan
  variables {
    zones = ["zone-a"]
  }
  expect_failures = [var.zones]
}

run "duplicate_zones_are_refused" {
  command = plan
  variables {
    zones = ["zone-a", "zone-a"]
  }
  expect_failures = [var.zones]
}

run "seven_zones_are_refused" {
  command = plan
  variables {
    zones = ["a", "b", "c", "d", "e", "f", "g"]
  }
  expect_failures = [var.zones]
}

run "public_range_is_refused" {
  command = plan
  variables {
    cidr = "8.8.0.0/16"
  }
  expect_failures = [var.cidr]
}

run "range_too_small_is_refused" {
  command = plan
  variables {
    cidr = "10.20.0.0/24"
  }
  expect_failures = [var.cidr]
}

run "malformed_range_is_refused" {
  command = plan
  variables {
    cidr = "10.20.0.0"
  }
  expect_failures = [var.cidr]
}

run "one_nat_gateway_gives_one_egress_address" {
  command = plan
  variables {
    nat_gateways = "one"
  }

  assert {
    condition     = length(output.nat_egress_ips) == 1 && length(output.private_subnet_ids) == 2 && length(output.runner_subnet_ids) == 2
    error_message = "With nat_gateways = one, every zone keeps its subnets and they share one fixed egress address."
  }
}

run "production_keeps_a_nat_gateway_per_zone" {
  command = plan
  variables {
    env          = "production"
    nat_gateways = "one"
  }
  expect_failures = [var.nat_gateways]
}

run "an_unknown_nat_choice_is_refused" {
  command = plan
  variables {
    nat_gateways = "none"
  }
  expect_failures = [var.nat_gateways]
}

run "unknown_env_is_refused" {
  command = plan
  variables {
    env = "dev"
  }
  expect_failures = [var.env]
}

run "missing_owner_tag_is_refused" {
  command = plan
  variables {
    tags = { "nexgile:cost-center" = "cloud" }
  }
  expect_failures = [var.tags]
}

run "a_conformance_run_says_conformance" {
  command = plan
  variables {
    env = "confab12cd"
  }

  assert {
    condition     = local.conformance && local.tags["nexgile:env"] == "conformance"
    error_message = "An OPS-17 conformance run (env conf<run>) tags its resources nexgile:env = conformance."
  }
}

run "a_conformance_env_without_its_run_is_refused" {
  command = plan
  variables {
    env = "conf"
  }
  expect_failures = [var.env]
}

run "a_conformance_env_longer_than_production_is_refused" {
  command = plan
  variables {
    env = "conformance"
  }
  expect_failures = [var.env]
}
