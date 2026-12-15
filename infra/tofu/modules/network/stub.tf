# Contract stub: placeholder outputs computed from the inputs alone, so
# `tofu test` checks the contract without a cloud account. A provider
# implementation (modules/network/<provider>/, OPS-02 M2) replaces this file
# with its resources and its own local.outputs.

locals {
  outputs = {
    network_id         = "stub-${var.env}-network"
    private_subnet_ids = [for zone in var.zones : "stub-${var.env}-private-${zone}"]
    public_subnet_ids  = [for zone in var.zones : "stub-${var.env}-public-${zone}"]
    runner_subnet_ids  = [for zone in var.zones : "stub-${var.env}-runner-${zone}"]
    # One NAT address per NAT gateway, from the documentation range 192.0.2.0/24.
    nat_egress_ips = [for i in range(local.nat_count) : cidrhost("192.0.2.0/24", i + 10)]
  }
}
