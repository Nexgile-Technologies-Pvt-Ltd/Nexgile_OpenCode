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
    condition     = alltrue([for s in azurerm_subnet.private : s.private_endpoint_network_policies == "Enabled" && !s.private_link_service_network_policies_enabled])
    error_message = "Network rules apply to private endpoints in private subnets, and a Private Link Service (the API's) may take NAT addresses there."
  }
  assert {
    condition     = alltrue([for s in azurerm_subnet.private : [for e in s.service_endpoint : e.service] == ["Microsoft.KeyVault"]]) && alltrue([for s in concat(azurerm_subnet.public, azurerm_subnet.runner) : length(s.service_endpoint) == 0])
    error_message = "Only the private subnets have Key Vault's service endpoint, which kms/azure's firewall admits (runner subnets never reach the vault)."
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

run "one_nat_gateway_serves_every_subnet" {
  command = apply
  variables {
    nat_gateways = "one"
  }

  assert {
    condition     = length(azurerm_nat_gateway.this) == 1 && length(azurerm_public_ip.nat) == 1 && length(output.nat_egress_ips) == 1
    error_message = "With nat_gateways = one, the network has one NAT gateway and one fixed address."
  }
  assert {
    condition     = length(azurerm_subnet_nat_gateway_association.private) == 2 && length(azurerm_subnet_nat_gateway_association.runner) == 2 && alltrue([for a in concat(azurerm_subnet_nat_gateway_association.private, azurerm_subnet_nat_gateway_association.runner) : a.nat_gateway_id == azurerm_nat_gateway.this[0].id])
    error_message = "Every zone's private and runner subnets leave through the one NAT gateway."
  }
}

run "outputs_come_from_the_resources" {
  command = apply
  assert {
    condition     = output.nat_egress_ips == ["198.51.100.30", "198.51.100.30"] && length(output.runner_subnet_ids) == 2
    error_message = "nat_egress_ips are the NAT gateways' static addresses."
  }
}

run "the_api_server_subnet_is_delegated_to_aks_and_closed" {
  command = plan

  assert {
    condition     = azurerm_subnet.aks_api.name == "nexgile-staging-aks-api" && azurerm_subnet.aks_api.address_prefixes == tolist(["10.20.240.0/28"]) && !azurerm_subnet.aks_api.default_outbound_access_enabled
    error_message = "The API server's subnet is the first /28 of the network's last /20, with no implicit outbound access."
  }
  assert {
    condition     = alltrue([for c in concat(local.private_subnet_cidrs, local.public_subnet_cidrs, local.runner_subnet_cidrs) : !(cidrhost(c, 0) == cidrhost("${cidrhost(one(azurerm_subnet.aks_api.address_prefixes), 0)}/${split("/", c)[1]}", 0))])
    error_message = "The API server's subnet overlaps no subnet of the contract."
  }
  assert {
    condition     = one(azurerm_subnet.aks_api.delegation).name == "aks-api-server" && one(one(azurerm_subnet.aks_api.delegation).service_delegation).name == "Microsoft.ContainerService/managedClusters"
    error_message = "The subnet is delegated to AKS, as API Server VNet Integration requires."
  }
  assert {
    condition     = length([for r in azurerm_network_security_group.tier["aks-api"].security_rule : r if r.access == "Deny" && r.priority == 4096]) == 2 && azurerm_network_security_group.tier["aks-api"].name == "nexgile-staging-aks-api"
    error_message = "The API server's subnet has its own security group, which denies everything until cluster/azure opens the paths AKS needs."
  }
}

run "a_smaller_network_keeps_the_api_server_subnet_outside_the_others" {
  command = plan
  variables {
    env   = "production"
    cidr  = "10.30.0.0/20"
    zones = ["zone-1", "zone-2", "zone-3", "zone-4", "zone-5", "zone-6"]
  }

  assert {
    condition     = azurerm_subnet.aks_api.address_prefixes == tolist(["10.30.15.0/28"])
    error_message = "In a /20 the API server's subnet is the first /28 of the last /24."
  }
  assert {
    condition     = alltrue([for c in concat(local.private_subnet_cidrs, local.public_subnet_cidrs, local.runner_subnet_cidrs) : !(cidrhost(c, 0) == cidrhost("${cidrhost(one(azurerm_subnet.aks_api.address_prefixes), 0)}/${split("/", c)[1]}", 0))])
    error_message = "Even with six zones, the API server's subnet overlaps no other subnet."
  }
}
