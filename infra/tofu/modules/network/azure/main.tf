# Azure implementation of the network module (OPS-02 M2): one virtual network in
# the environment's resource group (nexgile-<env>, made by the environment's
# root with its region); per zone a private, a public and a runner subnet; one
# zonal NAT gateway with its own static address per zone, for that zone's private
# and runner subnets; and a network security group per tier that denies all
# inbound and outbound traffic at the lowest priority. Rules that open a path
# come from the modules that need them.

data "azurerm_resource_group" "env" {
  name = "nexgile-${var.env}"
}

locals {
  rg       = data.azurerm_resource_group.env.name
  location = data.azurerm_resource_group.env.location
  # Azure zone numbers: the last character of each zone name ("eastus2-1" -> "1").
  zone_numbers = [for z in var.zones : substr(z, length(z) - 1, 1)]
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
  for_each            = toset(["private", "public", "runner"])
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

resource "azurerm_subnet_network_security_group_association" "runner" {
  count                     = length(var.zones)
  subnet_id                 = azurerm_subnet.runner[count.index].id
  network_security_group_id = azurerm_network_security_group.tier["runner"].id
}

resource "azurerm_public_ip" "nat" {
  count               = length(var.zones)
  name                = "nexgile-${var.env}-nat-${var.zones[count.index]}"
  resource_group_name = local.rg
  location            = local.location
  allocation_method   = "Static"
  sku                 = "Standard"
  zones               = [local.zone_numbers[count.index]]
  tags                = local.tags
}

resource "azurerm_nat_gateway" "this" {
  count               = length(var.zones)
  name                = "nexgile-${var.env}-nat-${var.zones[count.index]}"
  resource_group_name = local.rg
  location            = local.location
  sku_name            = "Standard"
  zones               = [local.zone_numbers[count.index]]
  tags                = local.tags
}

resource "azurerm_nat_gateway_public_ip_association" "this" {
  count                = length(var.zones)
  nat_gateway_id       = azurerm_nat_gateway.this[count.index].id
  public_ip_address_id = azurerm_public_ip.nat[count.index].id
}

resource "azurerm_subnet_nat_gateway_association" "private" {
  count          = length(var.zones)
  subnet_id      = azurerm_subnet.private[count.index].id
  nat_gateway_id = azurerm_nat_gateway.this[count.index].id
}

resource "azurerm_subnet_nat_gateway_association" "runner" {
  count          = length(var.zones)
  subnet_id      = azurerm_subnet.runner[count.index].id
  nat_gateway_id = azurerm_nat_gateway.this[count.index].id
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
