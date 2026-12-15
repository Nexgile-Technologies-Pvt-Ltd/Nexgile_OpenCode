# Azure implementation of the network module (OPS-02 M2): one virtual network in
# the environment's resource group (nexgile-<env>, made by the environment's
# root with its region); per zone a private, a public and a runner subnet; one
# zonal NAT gateway with its own static address per zone, for that zone's private
# and runner subnets; a subnet delegated to AKS for the cluster's API server
# (API Server VNet Integration); and a network security group per tier that
# denies all inbound and outbound traffic at the lowest priority. Rules that
# open a path come from the modules that need them.

data "azurerm_resource_group" "env" {
  name = "nexgile-${var.env}"
}

locals {
  rg       = data.azurerm_resource_group.env.name
  location = data.azurerm_resource_group.env.location
  # Azure zone numbers: the last character of each zone name ("eastus2-1" -> "1").
  zone_numbers = [for z in var.zones : substr(z, length(z) - 1, 1)]

  # The API server's subnet: the first /28 of the range's last block, which no
  # subnet of the contract uses (six zones at most). AKS needs a /28 or more.
  aks_api_block       = cidrsubnet(var.cidr, 4, 15)
  aks_api_subnet_cidr = cidrsubnet(local.aks_api_block, 28 - tonumber(split("/", local.aks_api_block)[1]), 0)
}

# The cluster's API server is projected into this subnet (cluster/azure), so it
# has a private address in the network whether or not it also has a public one.
# Its name is fixed, so cluster/azure derives its id from a private subnet's.
resource "azurerm_subnet" "aks_api" {
  name                            = "nexgile-${var.env}-aks-api"
  resource_group_name             = local.rg
  virtual_network_name            = azurerm_virtual_network.this.name
  address_prefixes                = [local.aks_api_subnet_cidr]
  default_outbound_access_enabled = false

  delegation {
    name = "aks-api-server"
    service_delegation {
      name    = "Microsoft.ContainerService/managedClusters"
      actions = ["Microsoft.Network/virtualNetworks/subnets/join/action"]
    }
  }
}

resource "azurerm_virtual_network" "this" {
  name                = "nexgile-${var.env}"
  resource_group_name = local.rg
  location            = local.location
  address_space       = [var.cidr]
  tags                = local.tags
}

resource "azurerm_subnet" "private" {
  count                           = length(var.zones)
  name                            = "nexgile-${var.env}-private-${var.zones[count.index]}"
  resource_group_name             = local.rg
  virtual_network_name            = azurerm_virtual_network.this.name
  address_prefixes                = [local.private_subnet_cidrs[count.index]]
  default_outbound_access_enabled = false
  # Private endpoints (the database's) sit here, and the tier's rules apply to them.
  private_endpoint_network_policies = "Enabled"
  # A Private Link Service's NAT addresses (api-service/azure's, which the CDN
  # reaches the API through) need this off; it changes nothing else here.
  private_link_service_network_policies_enabled = false
  # Key Vault's firewall (kms/azure) admits these subnets through the service
  # endpoint, so AKS can mount secrets in pods here; each service's own
  # security rule opens the way out to it.
  service_endpoint {
    service = "Microsoft.KeyVault"
  }

  # Whatever is given private_subnet_ids (the cluster) finds the API server's
  # subnet already there.
  depends_on = [azurerm_subnet.aks_api]
}

resource "azurerm_subnet" "public" {
  count                           = length(var.zones)
  name                            = "nexgile-${var.env}-public-${var.zones[count.index]}"
  resource_group_name             = local.rg
  virtual_network_name            = azurerm_virtual_network.this.name
  address_prefixes                = [local.public_subnet_cidrs[count.index]]
  default_outbound_access_enabled = false
}

resource "azurerm_subnet" "runner" {
  count                           = length(var.zones)
  name                            = "nexgile-${var.env}-runner-${var.zones[count.index]}"
  resource_group_name             = local.rg
  virtual_network_name            = azurerm_virtual_network.this.name
  address_prefixes                = [local.runner_subnet_cidrs[count.index]]
  default_outbound_access_enabled = false
}

resource "azurerm_network_security_group" "tier" {
  for_each            = toset(["private", "public", "runner", "aks-api"])
  name                = "nexgile-${var.env}-${each.key}"
  resource_group_name = local.rg
  location            = local.location
  tags                = local.tags

  security_rule {
    name                       = "deny-all-inbound"
    priority                   = 4096
    direction                  = "Inbound"
    access                     = "Deny"
    protocol                   = "*"
    source_port_range          = "*"
    destination_port_range     = "*"
    source_address_prefix      = "*"
    destination_address_prefix = "*"
  }

  security_rule {
    name                       = "deny-all-outbound"
    priority                   = 4096
    direction                  = "Outbound"
    access                     = "Deny"
    protocol                   = "*"
    source_port_range          = "*"
    destination_port_range     = "*"
    source_address_prefix      = "*"
    destination_address_prefix = "*"
  }
}

resource "azurerm_subnet_network_security_group_association" "private" {
  count                     = length(var.zones)
  subnet_id                 = azurerm_subnet.private[count.index].id
  network_security_group_id = azurerm_network_security_group.tier["private"].id
}

resource "azurerm_subnet_network_security_group_association" "public" {
  count                     = length(var.zones)
  subnet_id                 = azurerm_subnet.public[count.index].id
  network_security_group_id = azurerm_network_security_group.tier["public"].id
}

resource "azurerm_subnet_network_security_group_association" "aks_api" {
  subnet_id                 = azurerm_subnet.aks_api.id
  network_security_group_id = azurerm_network_security_group.tier["aks-api"].id
}

resource "azurerm_subnet_network_security_group_association" "runner" {
  count                     = length(var.zones)
  subnet_id                 = azurerm_subnet.runner[count.index].id
  network_security_group_id = azurerm_network_security_group.tier["runner"].id
}

# One zonal NAT gateway and address per zone, each zone's subnets on their
# own; with nat_gateways = "one", the first zone's gateway serves every subnet.
resource "azurerm_public_ip" "nat" {
  count               = local.nat_count
  name                = "nexgile-${var.env}-nat-${var.zones[count.index]}"
  resource_group_name = local.rg
  location            = local.location
  allocation_method   = "Static"
  sku                 = "Standard"
  zones               = [local.zone_numbers[count.index]]
  tags                = local.tags
}

resource "azurerm_nat_gateway" "this" {
  count               = local.nat_count
  name                = "nexgile-${var.env}-nat-${var.zones[count.index]}"
  resource_group_name = local.rg
  location            = local.location
  sku_name            = "Standard"
  zones               = [local.zone_numbers[count.index]]
  tags                = local.tags
}

resource "azurerm_nat_gateway_public_ip_association" "this" {
  count                = local.nat_count
  nat_gateway_id       = azurerm_nat_gateway.this[count.index].id
  public_ip_address_id = azurerm_public_ip.nat[count.index].id
}

resource "azurerm_subnet_nat_gateway_association" "private" {
  count          = length(var.zones)
  subnet_id      = azurerm_subnet.private[count.index].id
  nat_gateway_id = azurerm_nat_gateway.this[min(count.index, local.nat_count - 1)].id
}

resource "azurerm_subnet_nat_gateway_association" "runner" {
  count          = length(var.zones)
  subnet_id      = azurerm_subnet.runner[count.index].id
  nat_gateway_id = azurerm_nat_gateway.this[min(count.index, local.nat_count - 1)].id
}

locals {
  outputs = {
    network_id         = azurerm_virtual_network.this.id
    private_subnet_ids = azurerm_subnet.private[*].id
    public_subnet_ids  = azurerm_subnet.public[*].id
    runner_subnet_ids  = azurerm_subnet.runner[*].id
    nat_egress_ips     = azurerm_public_ip.nat[*].ip_address
  }
}
