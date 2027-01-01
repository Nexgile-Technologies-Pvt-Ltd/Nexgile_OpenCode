# Tests of an installation on Azure (CTL-10) on mocked Azure and Kubernetes
# providers: no subscription. Run with `tofu init -backend=false` first. The
# customer, the subscription and the domains are made up (.example).

mock_provider "azurerm" {
  mock_data "azurerm_client_config" {
    defaults = {
      tenant_id       = "11111111-1111-1111-1111-111111111111"
      subscription_id = "22222222-2222-2222-2222-222222222222"
      object_id       = "33333333-3333-3333-3333-333333333333"
    }
  }
  mock_resource "azurerm_monitor_action_group" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Insights/actionGroups/nexgile-custshop1-watch"
    }
  }
  mock_data "azurerm_resource_group" {
    defaults = {
      id       = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1"
      location = "germanywestcentral"
    }
  }
  mock_resource "azurerm_key_vault" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.KeyVault/vaults/nxg-custshop1-kms-a1b2c"
    }
  }
  mock_resource "azurerm_key_vault_key" {
    defaults = {
      versionless_id = "https://nxg-custshop1-kms-a1b2c.vault.azure.net/keys/nexgile-custshop1-data"
    }
  }
  mock_resource "azurerm_public_ip" {
    defaults = {
      id         = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/publicIPAddresses/nat"
      ip_address = "198.51.100.30"
    }
  }
  mock_resource "azurerm_virtual_network" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/virtualNetworks/nexgile-custshop1"
    }
  }
  mock_resource "azurerm_subnet" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/virtualNetworks/nexgile-custshop1/subnets/mock"
    }
  }
  mock_resource "azurerm_network_security_group" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/networkSecurityGroups/mock"
    }
  }
  mock_resource "azurerm_nat_gateway" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/natGateways/mock"
    }
  }
  mock_data "azurerm_key_vault" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.KeyVault/vaults/nxg-custshop1-kms-a1b2c"
    }
  }
  mock_resource "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.ManagedIdentity/userAssignedIdentities/nexgile-custshop1-api-storage"
      principal_id = "55555555-5555-5555-5555-555555555555"
      client_id    = "66666666-6666-6666-6666-666666666666"
    }
  }
  mock_resource "azurerm_container_registry" {
    defaults = {
      login_server = "nexgilecustshop1a1b2c.azurecr.io"
    }
  }
  mock_resource "azurerm_key_vault_secret" {
    defaults = {
      resource_versionless_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.KeyVault/vaults/nxg-custshop1-kms-a1b2c/secrets/database-url"
      versionless_id          = "https://nxg-custshop1-kms-a1b2c.vault.azure.net/secrets/database-url"
    }
  }
  mock_resource "azurerm_storage_account" {
    defaults = {
      id                    = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Storage/storageAccounts/nexgilecustshop18a731"
      primary_blob_endpoint = "https://nexgilecustshop18a731.blob.core.windows.net/"
      primary_web_host      = "nexgilecustshop18a731.z13.web.core.windows.net"
    }
  }
  mock_resource "azurerm_storage_container" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Storage/storageAccounts/nexgilecustshop18a731/blobServices/default/containers/nexgile-custshop1-objects"
    }
  }
  mock_resource "azurerm_role_definition" {
    defaults = {
      role_definition_resource_id = "/subscriptions/22222222-2222-2222-2222-222222222222/providers/Microsoft.Authorization/roleDefinitions/77777777-7777-7777-7777-777777777777"
    }
  }
  mock_resource "azurerm_postgresql_flexible_server" {
    defaults = {
      id   = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.DBforPostgreSQL/flexibleServers/nexgile-custshop1-postgres"
      fqdn = "nexgile-custshop1-postgres.postgres.database.azure.com"
    }
  }
  mock_resource "azurerm_application_security_group" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/applicationSecurityGroups/nexgile-custshop1-platform-api"
    }
  }
  mock_resource "azurerm_private_dns_zone" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/privateDnsZones/privatelink.postgres.database.azure.com"
    }
  }
  mock_resource "azurerm_private_endpoint" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/privateEndpoints/nexgile-custshop1-postgres-endpoint"
    }
  }
  mock_resource "azurerm_dns_zone" {
    defaults = {
      id           = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/dnsZones/nexgile.shop.example"
      name_servers = ["ns1-01.azure-dns.com.", "ns2-01.azure-dns.net."]
    }
  }
  mock_resource "azurerm_cdn_frontdoor_profile" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Cdn/profiles/nexgile-custshop1"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_secret" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Cdn/profiles/nexgile-custshop1/secrets/previews"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_custom_domain" {
    defaults = {
      id               = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Cdn/profiles/nexgile-custshop1/customDomains/app-nexgile-shop-example"
      validation_token = "mock-validation-token"
    }
  }
  mock_data "azurerm_key_vault_key" {
    defaults = {
      id                      = "https://nxg-custshop1-kms-a1b2c.vault.azure.net/keys/data/0123456789abcdef0123456789abcdef"
      version                 = "0123456789abcdef0123456789abcdef"
      resource_versionless_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.KeyVault/vaults/nxg-custshop1-kms-a1b2c/keys/data"
    }
  }
  mock_data "azurerm_subnet" {
    defaults = {
      address_prefixes = ["10.60.0.0/20"]
    }
  }
  mock_resource "azurerm_disk_encryption_set" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Compute/diskEncryptionSets/nexgile-custshop1-aks-nodes"
    }
  }
  mock_resource "azurerm_kubernetes_cluster" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.ContainerService/managedClusters/nexgile-custshop1"
      kube_config = [{
        host                   = "https://nexgile-custshop1-1a2b3c4d.hcp.germanywestcentral.azmk8s.io:443"
        cluster_ca_certificate = "LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0t"
        client_certificate     = ""
        client_key             = ""
        password               = ""
        username               = "clusterUser_nexgile-custshop1_nexgile-custshop1"
      }]
    }
  }
  mock_data "azurerm_kubernetes_cluster" {
    defaults = {
      id                     = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.ContainerService/managedClusters/nexgile-custshop1"
      disk_encryption_set_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Compute/diskEncryptionSets/nexgile-custshop1-aks-disks"
      network_profile = [{
        dns_service_ip     = "10.0.0.10"
        docker_bridge_cidr = ""
        load_balancer_sku  = "standard"
        network_plugin     = "azure"
        network_policy     = "cilium"
        outbound_type      = "none"
        pod_cidr           = "10.244.0.0/16"
        service_cidr       = "10.0.0.0/16"
      }]
      kubelet_identity = [{
        client_id                 = "22222222-2222-2222-2222-222222222222"
        object_id                 = "11111111-1111-1111-1111-111111111111"
        user_assigned_identity_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1-aks-nodes/providers/Microsoft.ManagedIdentity/userAssignedIdentities/nexgile-custshop1-agentpool"
      }]
      oidc_issuer_enabled = true
      oidc_issuer_url     = "https://germanywestcentral.oic.prod-aks.azure.com/11111111-1111-1111-1111-111111111111/aaaaaaaa-0000-4000-8000-000000000000/"
      node_resource_group = "nexgile-custshop1-aks-nodes"
      agent_pool_profile = [{
        auto_scaling_enabled     = true
        count                    = 1
        max_count                = 3
        max_pods                 = 50
        min_count                = 1
        name                     = "system"
        node_labels              = {}
        node_public_ip_enabled   = false
        node_public_ip_prefix_id = ""
        node_taints              = ["CriticalAddonsOnly=true:NoSchedule"]
        orchestrator_version     = "1.37"
        os_disk_size_gb          = 64
        os_type                  = "Linux"
        tags                     = {}
        type                     = "VirtualMachineScaleSets"
        upgrade_settings         = []
        vm_size                  = "Standard_D4ds_v5"
        vnet_subnet_id           = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/virtualNetworks/nexgile-custshop1/subnets/nexgile-custshop1-private-1"
        zones                    = ["1", "2"]
      }]
      key_vault_secrets_provider = [{
        secret_identity          = []
        secret_rotation_enabled  = true
        secret_rotation_interval = "2m"
      }]
    }
  }
  mock_data "azurerm_user_assigned_identity" {
    defaults = {
      client_id    = "cccccccc-0000-4000-8000-000000000001"
      principal_id = "cccccccc-0000-4000-8000-000000000002"
    }
  }
  mock_data "azurerm_private_link_service" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1-aks-nodes/providers/Microsoft.Network/privateLinkServices/nexgile-custshop1-platform-api"
    }
  }
  mock_resource "azurerm_kubernetes_cluster_node_pool" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.ContainerService/managedClusters/nexgile-custshop1/agentPools/platform0b4e"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_endpoint" {
    defaults = {
      id        = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Cdn/profiles/nexgile-custshop1/afdEndpoints/nexgile-custshop1-web-static"
      host_name = "nexgile-custshop1-web-static-a1b2c3d4e5f6a7b8.z01.azurefd.net"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_origin_group" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Cdn/profiles/nexgile-custshop1/originGroups/nexgile-custshop1-web-static-site"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_origin" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Cdn/profiles/nexgile-custshop1/originGroups/nexgile-custshop1-web-static-site/origins/nexgile-custshop1-web-static-site"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_rule_set" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Cdn/profiles/nexgile-custshop1/ruleSets/nexgilecustshop1webstatic"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_rule" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Cdn/profiles/nexgile-custshop1/ruleSets/nexgilecustshop1webstatic/rules/root"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_route" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Cdn/profiles/nexgile-custshop1/afdEndpoints/nexgile-custshop1-web-static/routes/nexgile-custshop1-web-static-site"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_firewall_policy" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/frontDoorWebApplicationFirewallPolicies/nexgilecustshop1webstatic"
    }
  }
  mock_resource "azurerm_cdn_frontdoor_security_policy" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Cdn/profiles/nexgile-custshop1/securityPolicies/nexgile-custshop1-web-static"
    }
  }
  mock_data "azurerm_subscription" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222"
    }
  }
  mock_resource "azurerm_email_communication_service" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Communication/emailServices/nexgile-custabc12-mail"
    }
  }
  mock_resource "azurerm_email_communication_service_domain" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Communication/emailServices/nexgile-custabc12-mail/domains/mail.nexgile.shop.example"
      verification_records = [{
        domain = [{ name = "mail.nexgile.shop.example", type = "TXT", ttl = 3600, value = "ms-domain-verification=11111111-1111-1111-1111-111111111111" }]
        spf    = [{ name = "mail.nexgile.shop.example", type = "TXT", ttl = 3600, value = "v=spf1 include:spf.protection.outlook.com -all" }]
        dkim   = [{ name = "selector1-azurecomm-prod-net._domainkey", type = "CNAME", ttl = 3600, value = "selector1-azurecomm-prod-net._domainkey.azurecomm.net" }]
        dkim2  = [{ name = "selector2-azurecomm-prod-net._domainkey.mail.nexgile.shop.example", type = "CNAME", ttl = 3600, value = "selector2-azurecomm-prod-net._domainkey.azurecomm.net" }]
        dmarc  = []
      }]
    }
  }
  mock_resource "azurerm_communication_service" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custabc12/providers/Microsoft.Communication/communicationServices/nexgile-custabc12-messages"
    }
  }
  mock_resource "azurerm_resource_group" {
    defaults = {
      id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1"
    }
  }
}

mock_provider "kubernetes" {}

# A mocked provider gives every instance of a resource the same id; these get the
# ones that Azure would give them.
override_resource {
  target = module.installation.module.network.azurerm_subnet.private[0]
  values = { id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/virtualNetworks/nexgile-custshop1/subnets/nexgile-custshop1-private-1" }
}

override_resource {
  target = module.installation.module.network.azurerm_subnet.private[1]
  values = { id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/virtualNetworks/nexgile-custshop1/subnets/nexgile-custshop1-private-2" }
}

override_resource {
  target = module.installation.module.network.azurerm_subnet.runner[0]
  values = { id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/virtualNetworks/nexgile-custshop1/subnets/nexgile-custshop1-runner-1" }
}

override_resource {
  target = module.installation.module.network.azurerm_subnet.runner[1]
  values = { id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/virtualNetworks/nexgile-custshop1/subnets/nexgile-custshop1-runner-2" }
}

override_resource {
  target = module.installation.module.network.azurerm_subnet.public[0]
  values = { id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/virtualNetworks/nexgile-custshop1/subnets/nexgile-custshop1-public-1" }
}

override_resource {
  target = module.installation.module.network.azurerm_subnet.public[1]
  values = { id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Network/virtualNetworks/nexgile-custshop1/subnets/nexgile-custshop1-public-2" }
}

override_resource {
  target = module.installation.module.secrets.azurerm_key_vault_secret.this["INTERNAL_TLS_CERT"]
  values = { versionless_id = "https://nxg-custshop1-kms-a1b2c.vault.azure.net/secrets/internal-tls-cert", resource_versionless_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.KeyVault/vaults/nxg-custshop1-kms-a1b2c/secrets/internal-tls-cert" }
}
override_resource {
  target = module.installation.module.secrets.azurerm_key_vault_secret.this["INTERNAL_TLS_KEY"]
  values = { versionless_id = "https://nxg-custshop1-kms-a1b2c.vault.azure.net/secrets/internal-tls-key", resource_versionless_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.KeyVault/vaults/nxg-custshop1-kms-a1b2c/secrets/internal-tls-key" }
}
override_resource {
  target = module.installation.module.kms.azurerm_key_vault_key.this["workspace-secrets"]
  values = { versionless_id = "https://nxg-custshop1-kms-a1b2c.vault.azure.net/keys/nexgile-custshop1-workspace-secrets" }
}

variables {
  web_headers_files = {
    app    = "../../modules/cdn-static-site/azure/tests/fixtures/web/_headers.json"
    frames = "../../modules/cdn-static-site/azure/tests/fixtures/frames/_headers.json"
  }
  customer = {
    name               = "shop1"
    account            = "22222222-2222-2222-2222-222222222222"
    region             = "germanywestcentral"
    zones              = ["1", "2"]
    backup_region      = "germanynorth"
    domain             = "nexgile.shop.example"
    frames_domain      = "nexgile-shown.example"
    administrators     = ["33333333-3333-3333-3333-333333333333"]
    platform_image     = "nexgilecustshop1a1b2c.azurecr.io/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    runner_image       = "nexgilecustshop1a1b2c.azurecr.io/cloud-runner@sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
    sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
    monthly_budget_usd = 4000
    alert_recipients   = ["it@shop.example"]
  }
}

# The first apply: the base, before the images are in the registry, and before the
# cluster's Kubernetes API can be read. Nothing that it makes needs an image.
run "the_very_first_apply_makes_the_group_alone" {
  command = plan
  plan_options {
    target = [azurerm_resource_group.installation]
  }
  assert {
    condition     = azurerm_resource_group.installation.name == "nexgile-custshop1" && azurerm_resource_group.installation.location == "germanywestcentral"
    error_message = "Everything of the installation is in one group."
  }
}

run "the_first_apply_makes_the_base_without_an_image" {
  command = plan
  plan_options {
    target = [
      module.installation.module.budgets,
      module.installation.module.cluster,
      module.installation.module.registry,
      module.installation.module.secrets.azurerm_key_vault_secret.this,
      module.installation.module.dns.azurerm_dns_zone.this,
      module.installation.module.dns_frames.azurerm_dns_zone.this,
    ]
  }
  variables {
    customer = {
      name               = "shop1"
      account            = "22222222-2222-2222-2222-222222222222"
      region             = "germanywestcentral"
      zones              = ["1", "2"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["33333333-3333-3333-3333-333333333333"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
    }
  }
  assert {
    condition     = output.cluster.id == "nexgile-custshop1" && toset(keys(output.registry)) == toset(["platform-api", "cloud-runner"])
    error_message = "After the first apply it is known where the images go, and the cluster is there."
  }
}

# The settings are held as a file, so that platform-api's own test reads the same
# ones with its real configuration (apps/platform-api, single-customer.test.ts).
run "the_platform_starts_for_one_organisation_with_the_company_s_sign_in" {
  command = plan
  assert {
    condition     = jsonencode(output.settings) == jsonencode(jsondecode(file("tests/settings.json")))
    error_message = "The settings are no longer those of tests/settings.json: ${jsonencode(output.settings)}"
  }
  assert {
    condition     = output.settings["PLATFORM_SINGLE_ORG"] == "1" && output.settings["PLATFORM_EMAIL_SIGNIN"] == "0" && output.settings["PLATFORM_OIDC_ISSUER"] == "https://sign-in.shop.example"
    error_message = "One organisation, and only the company's sign-in."
  }
  assert {
    condition     = output.settings["PLATFORM_PUBLIC_URL"] == "https://app.nexgile.shop.example" && output.address == "https://app.nexgile.shop.example"
    error_message = "Links carry the customer's domain."
  }
}

run "runners_reach_the_platform_where_it_listens" {
  command = plan
  assert {
    condition     = output.settings["RUNNER_K8S_PLATFORM_URL"] == "https://${module.installation.platform_api.internal_address}"
    error_message = "RUNNER_K8S_PLATFORM_URL is the address of platform-api's internal listener."
  }
}

run "only_secrets_that_are_needed_are_asked_for" {
  command = plan
  assert {
    condition     = toset(keys(output.secrets_to_fill)) == toset(["DATABASE_URL", "DATABASE_SYSTEM_URL", "DATABASE_MIGRATOR_URL", "PLATFORM_UNSUBSCRIBE_KEY", "PLATFORM_METRICS_TOKEN", "PLATFORM_OPERATOR_TOKEN", "PLATFORM_SMTP_URL", "PLATFORM_OIDC_CLIENT_SECRET", "INTERNAL_TLS_CERT", "INTERNAL_TLS_KEY", "RUNNER_TLS_CA", "RUNNER_TLS_CA_KEY"])
    error_message = "Each secret that is named has to be filled in: platform-api does not start on an empty one."
  }
}

run "the_platform_wraps_its_keys_with_one_key_and_nothing_else" {
  command = plan
  assert {
    condition     = azurerm_role_assignment.wrap_keys.role_definition_name == "Key Vault Crypto User" && endswith(azurerm_role_assignment.wrap_keys.scope, "/providers/Microsoft.KeyVault/vaults/nxg-custshop1-kms-a1b2c/keys/nexgile-custshop1-workspace-secrets")
    error_message = "platform-api's identity may use the workspace-secrets key, and no other one."
  }
}

run "the_cloud_says_when_it_is_not_well" {
  command = plan
  assert {
    condition     = output.watched == tolist(["app-answers", "database-answers", "database-cpu", "database-storage", "failed-requests", "part-not-healthy"])
    error_message = "The cloud tells by email when the product does not answer or the database is not well."
  }
}

run "a_small_one_with_a_mail_server_and_a_proxy_of_its_own" {
  command = plan
  variables {
    customer = {
      name               = "b"
      account            = "22222222-2222-2222-2222-222222222222"
      region             = "eastus2"
      zones              = ["1", "2"]
      domain             = "code.bakery.co.uk"
      frames_domain      = "bakery-shown.co.uk"
      administrators     = ["33333333-3333-3333-3333-333333333333"]
      sign_in            = { issuer = "https://sign-in.bakery.co.uk", client_id = "nexgile" }
      platform_image     = "nexgilecustshop1a1b2c.azurecr.io/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      mail               = { service = "own", from = "Code <code@bakery.co.uk>" }
      monthly_budget_usd = 800
      alert_recipients   = ["it@bakery.co.uk"]
      telemetry_endpoint = "https://watch.bakery.co.uk"
      proxy              = { url = "http://proxy.bakery.co.uk:3128", direct = [".bakery.co.uk"] }
      settings           = { GITHUB_APP_ID = "1" }
      secrets            = ["GITHUB_APP_PRIVATE_KEY"]
      sizes              = { max_hosts = 2, max_open_workspaces = 14 }
    }
  }
  assert {
    condition     = output.mail == null && !contains(keys(output.settings), "RUNNER_IMAGE") && output.settings["PLATFORM_EMAIL_SIGNIN"] == "0" && output.settings["PLATFORM_EMAIL_FROM"] == "Code <code@bakery.co.uk>"
    error_message = "With a mail server of its own the cloud's is not made; the sign-in of the company stays the only one; without a runner image nothing of runners is set."
  }
  assert {
    condition     = output.settings["HTTPS_PROXY"] == "http://proxy.bakery.co.uk:3128" && endswith(output.settings["NO_PROXY"], ",10.60.0.0/16,.bakery.co.uk") && contains(split(",", output.settings["NO_PROXY"]), ".vault.azure.net") && output.settings["OTEL_EXPORTER_OTLP_ENDPOINT"] == "https://watch.bakery.co.uk"
    error_message = "What leaves goes through the company's proxy, and telemetry to the company's own place."
  }
  assert {
    condition     = output.settings["PLATFORM_MAX_RUNNING_RUNNERS"] == "14" && contains(keys(output.secrets_to_fill), "GITHUB_APP_PRIVATE_KEY")
    error_message = "Single sizes, further settings and secrets are taken from the customer's file."
  }
}

# Previews of apps (CTL-16) come with one line of the customer's file and a certificate. Without it
# there are none, and nothing else is another than before (settings.json above).
run "without_a_domain_for_them_there_are_no_previews" {
  command = plan
  assert {
    condition     = output.previews_address == null && toset(keys(output.name_servers)) == toset(["nexgile.shop.example", "nexgile-shown.example"]) && !contains(keys(output.settings), "PLATFORM_PREVIEWS_ADDRESS")
    error_message = "No third domain, and the platform says itself that there are no previews."
  }
}

run "previews_of_apps_on_a_domain_of_their_own" {
  command = plan

  # The provider says who Front Door is only where the profile has an identity.
  override_resource {
    target = module.installation.module.dns.azurerm_cdn_frontdoor_profile.this
    values = {
      id       = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Cdn/profiles/nexgile-custshop1"
      identity = { principal_id = "77777777-7777-7777-7777-777777777777" }
    }
  }

  variables {
    customer = {
      name                 = "shop1"
      account              = "22222222-2222-2222-2222-222222222222"
      region               = "germanywestcentral"
      zones                = ["1", "2"]
      backup_region        = "germanynorth"
      domain               = "nexgile.shop.example"
      frames_domain        = "nexgile-shown.example"
      administrators       = ["33333333-3333-3333-3333-333333333333"]
      platform_image       = "nexgilecustshop1a1b2c.azurecr.io/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      runner_image         = "nexgilecustshop1a1b2c.azurecr.io/cloud-runner@sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
      sign_in              = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd   = 4000
      alert_recipients     = ["it@shop.example"]
      previews_domain      = "shop-previews.example"
      previews_certificate = { key_vault_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/shop/providers/Microsoft.KeyVault/vaults/shop1-previews", name = "previews" }
    }
  }
  assert {
    condition     = output.previews_address == "https://shop-previews.example" && output.settings["PLATFORM_PREVIEWS_ADDRESS"] == output.previews_address
    error_message = "The edge answers where the platform says that the previews are."
  }
  assert {
    condition     = contains(keys(output.name_servers), "shop-previews.example") && length(output.name_servers) == 3
    error_message = "Whoever owns the domain is told where to delegate it to."
  }
  assert {
    condition     = { for k, v in output.settings : k => v if k != "PLATFORM_PREVIEWS_ADDRESS" } == { for k, v in jsondecode(file("tests/settings.json")) : k => v }
    error_message = "One setting more, and no other one changes."
  }
}

# The guide, "Previews of apps": the zone alone, so that its domain can be delegated
# before anybody waits for a certificate.
run "the_zone_of_the_previews_comes_first" {
  command = plan

  # The provider says who Front Door is only where the profile has an identity.
  override_resource {
    target = module.installation.module.dns.azurerm_cdn_frontdoor_profile.this
    values = {
      id       = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/nexgile-custshop1/providers/Microsoft.Cdn/profiles/nexgile-custshop1"
      identity = { principal_id = "77777777-7777-7777-7777-777777777777" }
    }
  }
  plan_options {
    target = [module.installation.module.dns_previews[0].azurerm_dns_zone.this]
  }
  variables {
    customer = {
      name                 = "shop1"
      account              = "22222222-2222-2222-2222-222222222222"
      region               = "germanywestcentral"
      zones                = ["1", "2"]
      backup_region        = "germanynorth"
      domain               = "nexgile.shop.example"
      frames_domain        = "nexgile-shown.example"
      administrators       = ["33333333-3333-3333-3333-333333333333"]
      platform_image       = "nexgilecustshop1a1b2c.azurecr.io/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      runner_image         = "nexgilecustshop1a1b2c.azurecr.io/cloud-runner@sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
      sign_in              = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd   = 4000
      alert_recipients     = ["it@shop.example"]
      previews_domain      = "shop-previews.example"
      previews_certificate = { key_vault_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/shop/providers/Microsoft.KeyVault/vaults/shop1-previews", name = "previews" }
    }
  }
}
