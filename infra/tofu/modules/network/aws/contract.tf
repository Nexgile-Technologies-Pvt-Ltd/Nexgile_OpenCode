# Provider-neutral part of the network module: the subnet plan and the tags.
# Every provider implementation keeps this file byte for byte.

locals {
  # An OPS-17 conformance run (env conf<run>) is applied, tested and destroyed
  # by a workflow: its resources say conformance, and nothing blocks a destroy.
  conformance = can(regex("^conf[a-z0-9]{1,6}$", var.env))

  # Sixteen equal blocks of the range: private subnets in blocks 0 to 5, public
  # subnets in blocks 8 to 13, so the two never overlap and leave room to grow.
  private_subnet_cidrs = [for i, zone in var.zones : cidrsubnet(var.cidr, 4, i)]
  public_subnet_cidrs  = [for i, zone in var.zones : cidrsubnet(var.cidr, 4, i + 8)]

  # Runner subnets (OPS-11): blocks 6 and 7, which neither of the above uses,
  # split in eight and one per zone (a /22 each for a /16 range). Runners share
  # no subnet with the database or platform-api.
  runner_subnet_cidrs = [for i, zone in var.zones : cidrsubnet(var.cidr, 6, 24 + i)]

  # How many NAT gateways (and fixed egress addresses) the network has, and
  # which one zone i's subnets leave through: their own, or the first.
  nat_count = var.nat_gateways == "one" ? 1 : length(var.zones)

  tags = merge(var.tags, {
    "nexgile:env"     = local.conformance ? "conformance" : var.env
    "nexgile:service" = "network"
  })
}
