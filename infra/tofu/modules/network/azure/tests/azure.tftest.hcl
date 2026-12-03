# Tests of the Azure network folder (OPS-02 M2) on a mocked provider.

mock_provider "azurerm" {
  mock_data "azurerm_resource_group" {
    defaults = {
      location = "eastus2"
    }
  }
  mock_resource "azurerm_public_ip" {
    defaults = {
      id         = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/publicIPAddresses/nat"
      ip_address = "198.51.100.30"
    }
  }
  mock_resource "azurerm_virtual_network" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging"
    }
  }
  mock_resource "azurerm_subnet" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/mock"
    }
  }
  mock_resource "azurerm_network_security_group" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/networkSecurityGroups/mock"
    }
  }
  mock_resource "azurerm_nat_gateway" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/natGateways/mock"
    }
  }
}

variables {
  env   = "staging"
  cidr  = "10.20.0.0/16"
  zones = ["eastus2-1", "eastus2-2"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "subnets_follow_the_contract_plan" {
  command = plan
  assert {
    condition     = azurerm_virtual_network.this.address_space == toset(["10.20.0.0/16"]) && azurerm_virtual_network.this.location == "eastus2"
    error_message = "One network with the contract's range, in the environment's region."
  }
  assert {
    condition     = [for s in azurerm_subnet.private : one(s.address_prefixes)] == ["10.20.0.0/20", "10.20.16.0/20"] && [for s in azurerm_subnet.runner : one(s.address_prefixes)] == ["10.20.96.0/22", "10.20.100.0/22"]
    error_message = "Private and runner subnets use the contract's blocks."
  }
  assert {
    condition     = alltrue([for s in concat(azurerm_subnet.private, azurerm_subnet.public, azurerm_subnet.runner) : !s.default_outbound_access_enabled])
    error_message = "No subnet gets Azure's implicit outbound access."
  }
  assert {
    condition     = alltrue([for s in azurerm_subnet.private : s.private_endpoint_network_policies == "Enabled"])
    error_message = "Network rules apply to private endpoints in private subnets."
  }
}

run "egress_is_zonal_nat_and_the_rest_is_denied" {
  command = plan
  assert {
    condition     = length(azurerm_nat_gateway.this) == 2 && [for p in azurerm_public_ip.nat : one(p.zones)] == ["1", "2"]
    error_message = "One NAT gateway and one static address per zone."
  }
  assert {
    condition     = length(azurerm_subnet_nat_gateway_association.private) == 2 && length(azurerm_subnet_nat_gateway_association.runner) == 2
    error_message = "Private and runner subnets leave through their zone's NAT."
  }
  assert {
    condition     = alltrue([for g in azurerm_network_security_group.tier : length([for r in g.security_rule : r if r.access == "Deny" && r.priority == 4096]) == 2])
    error_message = "Every tier denies all inbound and outbound traffic at the lowest priority."
  }
}

run "outputs_come_from_the_resources" {
  command = apply
  assert {
    condition     = output.nat_egress_ips == ["198.51.100.30", "198.51.100.30"] && length(output.runner_subnet_ids) == 2
    error_message = "nat_egress_ips are the NAT gateways' static addresses."
  }
}
