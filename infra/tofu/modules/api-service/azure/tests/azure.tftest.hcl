# Tests of the Azure api-service folder (OPS-02 M2) on mocked azurerm and
# kubernetes providers: no subscription, no cluster. The default variables are
# platform-api in staging, with object-storage's identity.

mock_provider "azurerm" {
  mock_data "azurerm_client_config" {
    defaults = {
      tenant_id       = "11111111-1111-1111-1111-111111111111"
      subscription_id = "00000000-0000-0000-0000-000000000000"
      object_id       = "33333333-3333-3333-3333-333333333333"
    }
  }
  mock_data "azurerm_resource_group" {
    defaults = {
      location = "eastus2"
    }
  }
  mock_data "azurerm_kubernetes_cluster" {
    defaults = {
      id                  = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.ContainerService/managedClusters/nexgile-staging"
      oidc_issuer_enabled = true
      oidc_issuer_url     = "https://eastus2.oic.prod-aks.azure.com/11111111-1111-1111-1111-111111111111/aaaaaaaa-0000-4000-8000-000000000000/"
      node_resource_group = "nexgile-staging-aks-nodes"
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
        vnet_subnet_id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-staging-private-1"
        zones                    = ["1", "2"]
      }]
      key_vault_secrets_provider = [{
        secret_identity          = []
        secret_rotation_enabled  = true
        secret_rotation_interval = "2m"
      }]
    }
  }
  mock_data "azurerm_subnet" {
    defaults = {
      address_prefixes = ["10.20.0.0/20"]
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
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging-aks-nodes/providers/Microsoft.Network/privateLinkServices/nexgile-staging-platform-api"
    }
  }
  mock_resource "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.ManagedIdentity/userAssignedIdentities/nexgile-staging-own"
      client_id    = "dddddddd-0000-4000-8000-000000000001"
      principal_id = "dddddddd-0000-4000-8000-000000000002"
    }
  }
  mock_resource "azurerm_application_security_group" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/applicationSecurityGroups/nexgile-staging-platform-api"
    }
  }
  mock_resource "azurerm_kubernetes_cluster_node_pool" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.ContainerService/managedClusters/nexgile-staging/agentPools/platform0b4e"
    }
  }
}

mock_provider "kubernetes" {}

variables {
  env           = "staging"
  cluster_id    = "nexgile-staging"
  image         = "nexgilestaging1a2b3.azurecr.io/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  cpu           = 1
  memory_mb     = 2048
  min_instances = 1
  max_instances = 4
  subnet_ids = [
    "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-staging-private-1",
    "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-staging-private-2",
  ]
  identity = { id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.ManagedIdentity/userAssignedIdentities/nexgile-staging-platform-api" }
  env_vars = {
    PLATFORM_PUBLIC_URL = "https://app.staging.example.com"
  }
  secret_refs = {
    DATABASE_URL            = { ref = "https://nxg-staging-kms-a1b2c.vault.azure.net/secrets/database-url" }
    PLATFORM_OPERATOR_TOKEN = { ref = "https://nxg-staging-kms-a1b2c.vault.azure.net/secrets/platform-operator-token" }
  }
  internal_allowed_subnet_ids = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-staging-runner-1"]
  internal_tls = {
    cert_ref = "https://nxg-staging-kms-a1b2c.vault.azure.net/secrets/internal-tls-cert"
    key_ref  = "https://nxg-staging-kms-a1b2c.vault.azure.net/secrets/internal-tls-key"
  }
  edge_allowed_cidrs = ["198.51.100.0/24"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "the_service_gets_a_node_pool_of_its_own" {
  command = plan

  assert {
    condition     = azurerm_kubernetes_cluster_node_pool.service.name == "platform${substr(sha1("platform-api"), 0, 4)}" && can(regex("^[a-z][a-z0-9]{0,11}$", azurerm_kubernetes_cluster_node_pool.service.name)) && can(regex("^[a-z][a-z0-9]{0,11}$", azurerm_kubernetes_cluster_node_pool.service.temporary_name_for_rotation))
    error_message = "The pool's name, and the one it takes while rotating, are AKS's: lower-case letters and digits, at most 12."
  }
  assert {
    condition     = azurerm_kubernetes_cluster_node_pool.service.kubernetes_cluster_id == "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.ContainerService/managedClusters/nexgile-staging" && azurerm_kubernetes_cluster_node_pool.service.mode == "User"
    error_message = "A user pool of the environment's cluster."
  }
  assert {
    condition     = azurerm_kubernetes_cluster_node_pool.service.vm_size == "Standard_D2ds_v5" && azurerm_kubernetes_cluster_node_pool.service.os_sku == "AzureLinux"
    error_message = "One vCPU and 2 GB fit a D2ds_v5 with room for AKS's agents, on Azure Linux."
  }
  assert {
    condition     = azurerm_kubernetes_cluster_node_pool.service.auto_scaling_enabled && azurerm_kubernetes_cluster_node_pool.service.min_count == 1 && azurerm_kubernetes_cluster_node_pool.service.max_count == 5
    error_message = "As many hosts as instances, and one more for a rollout."
  }
  assert {
    condition     = azurerm_kubernetes_cluster_node_pool.service.vnet_subnet_id == var.subnet_ids[0] && azurerm_kubernetes_cluster_node_pool.service.zones == toset(["1", "2"]) && !azurerm_kubernetes_cluster_node_pool.service.node_public_ip_enabled
    error_message = "In the first private subnet, across the subnets' zones, with private addresses only."
  }
  assert {
    condition     = azurerm_kubernetes_cluster_node_pool.service.node_labels["nexgile.com/host-pool"] == "platform-api" && azurerm_kubernetes_cluster_node_pool.service.node_taints == tolist(["nexgile.com/host-pool=platform-api:NoSchedule"])
    error_message = "The pool carries the service's host-pool label and taint, so nothing else lands there."
  }
  assert {
    condition     = one(azurerm_kubernetes_cluster_node_pool.service.node_network_profile).application_security_group_ids == tolist([azurerm_application_security_group.service.id]) && azurerm_application_security_group.service.name == "nexgile-staging-platform-api"
    error_message = "The nodes carry the service's application security group."
  }
}

run "it_runs_as_its_workload_identity_and_mounts_its_secrets" {
  command = plan

  assert {
    condition     = length(azurerm_user_assigned_identity.service) == 0 && azurerm_federated_identity_credential.this.user_assigned_identity_id == var.identity.id
    error_message = "With object-storage's identity given, the module makes none and federates that one."
  }
  assert {
    condition     = azurerm_federated_identity_credential.this.issuer == "https://eastus2.oic.prod-aks.azure.com/11111111-1111-1111-1111-111111111111/aaaaaaaa-0000-4000-8000-000000000000/" && azurerm_federated_identity_credential.this.subject == "system:serviceaccount:nexgile-platform-api:platform-api" && azurerm_federated_identity_credential.this.audience == tolist(["api://AzureADTokenExchange"])
    error_message = "Only the service's Kubernetes service account, by the cluster's issuer, gets tokens for the identity."
  }
  assert {
    condition     = kubernetes_service_account_v1.this.metadata[0].annotations["azure.workload.identity/client-id"] == "cccccccc-0000-4000-8000-000000000001" && kubernetes_deployment_v1.this.spec[0].template[0].metadata[0].labels["azure.workload.identity/use"] == "true"
    error_message = "The Kubernetes service account names the identity, and the pods get its token for their own Azure calls."
  }
  assert {
    condition     = toset(keys(azurerm_role_assignment.secrets)) == toset(["DATABASE_URL", "PLATFORM_OPERATOR_TOKEN", "INTERNAL_TLS_CERT", "INTERNAL_TLS_KEY"]) && alltrue([for a in azurerm_role_assignment.secrets : a.role_definition_name == "Key Vault Secrets User" && a.principal_id == "cccccccc-0000-4000-8000-000000000002"])
    error_message = "The identity may read each of its secrets and the internal listener's certificate and key, one grant each."
  }
  assert {
    condition     = azurerm_role_assignment.secrets["DATABASE_URL"].scope == "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.KeyVault/vaults/nxg-staging-kms-a1b2c/secrets/database-url"
    error_message = "Each grant is on its secret alone, never the vault."
  }
  assert {
    condition = (
      kubernetes_manifest.secrets[0].manifest.spec.provider == "azure" &&
      kubernetes_manifest.secrets[0].manifest.spec.parameters.usePodIdentity == "false" &&
      kubernetes_manifest.secrets[0].manifest.spec.parameters.clientID == "cccccccc-0000-4000-8000-000000000001" &&
      kubernetes_manifest.secrets[0].manifest.spec.parameters.keyvaultName == "nxg-staging-kms-a1b2c" &&
      kubernetes_manifest.secrets[0].manifest.spec.parameters.tenantId == "11111111-1111-1111-1111-111111111111"
    )
    error_message = "Azure's provider reads the vault with the service's workload identity."
  }
  assert {
    condition = toset([for o in yamldecode(kubernetes_manifest.secrets[0].manifest.spec.parameters.objects).array : yamldecode(o)]) == toset([
      { objectName = "database-url", objectType = "secret", objectAlias = "DATABASE_URL" },
      { objectName = "platform-operator-token", objectType = "secret", objectAlias = "PLATFORM_OPERATOR_TOKEN" },
      { objectName = "internal-tls-cert", objectType = "secret", objectAlias = "INTERNAL_TLS_CERT" },
      { objectName = "internal-tls-key", objectType = "secret", objectAlias = "INTERNAL_TLS_KEY" },
    ])
    error_message = "Each secret's current version is mounted under its contract name."
  }
  assert {
    condition     = one(kubernetes_deployment_v1.this.spec[0].template[0].spec[0].volume[1].csi).driver == "secrets-store.csi.k8s.io" && one(kubernetes_deployment_v1.this.spec[0].template[0].spec[0].volume[1].csi).volume_attributes["secretProviderClass"] == "platform-api" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].volume_mount[1].mount_path == "/run/secrets/nexgile"
    error_message = "The secrets are files under /run/secrets/nexgile, through the CSI driver."
  }
  assert {
    condition     = { for e in kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].env : e.name => e.value } == output.environment && output.environment["DATABASE_URL_FILE"] == "/run/secrets/nexgile/DATABASE_URL" && output.environment["PLATFORM_INTERNAL_TLS_KEY"] == "/run/secrets/nexgile/INTERNAL_TLS_KEY"
    error_message = "The container starts with exactly the contract's environment."
  }
  assert {
    condition     = kubernetes_namespace_v1.this.metadata[0].labels["pod-security.kubernetes.io/enforce"] == "restricted"
    error_message = "The namespace enforces the restricted Pod Security Standard."
  }
}

run "the_pods_are_locked_down_and_spread" {
  command = plan

  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].security_context[0].run_as_user == "1000" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].security_context[0].seccomp_profile[0].type == "RuntimeDefault"
    error_message = "The image's user 1000 and the runtime's seccomp profile."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].security_context[0].read_only_root_filesystem && !kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].security_context[0].allow_privilege_escalation && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].security_context[0].capabilities[0].drop == tolist(["ALL"])
    error_message = "A read-only root, no privilege escalation, no capabilities."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].node_selector["nexgile.com/host-pool"] == "platform-api" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].toleration[0].value == "platform-api" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].topology_spread_constraint[0].topology_key == "topology.kubernetes.io/zone"
    error_message = "On the service's own pool, spread over the zones."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].readiness_probe[0].http_get[0].path == "/readyz" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].liveness_probe[0].http_get[0].path == "/healthz"
    error_message = "The contract's probes."
  }
  assert {
    condition     = kubernetes_horizontal_pod_autoscaler_v2.this.spec[0].min_replicas == 1 && kubernetes_horizontal_pod_autoscaler_v2.this.spec[0].max_replicas == 4 && kubernetes_pod_disruption_budget_v1.this.spec[0].max_unavailable == "1"
    error_message = "min_instances to max_instances, one instance down at a time."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].image == var.image && kubernetes_deployment_v1.this.spec[0].template[0].metadata[0].labels["app.kubernetes.io/name"] == "nexgile-platform-api"
    error_message = "The image by digest, and the label RUN-09 and runner-hosts select platform-api's pods by."
  }
}

run "the_cdn_reaches_it_through_a_private_link_service" {
  command = plan

  assert {
    condition     = kubernetes_service_v1.public[0].spec[0].type == "LoadBalancer" && kubernetes_service_v1.public[0].spec[0].external_traffic_policy == "Local" && kubernetes_service_v1.public[0].spec[0].port[0].port == 8080 && kubernetes_service_v1.public[0].spec[0].selector == tomap({ "app.kubernetes.io/name" = "nexgile-platform-api" })
    error_message = "A load balancer of the public listener, sending traffic only to nodes with a ready pod."
  }
  assert {
    condition = kubernetes_service_v1.public[0].metadata[0].annotations == tomap({
      "service.beta.kubernetes.io/azure-load-balancer-internal"        = "true"
      "service.beta.kubernetes.io/azure-load-balancer-internal-subnet" = "nexgile-staging-private-1"
      "service.beta.kubernetes.io/azure-pls-create"                    = "true"
      "service.beta.kubernetes.io/azure-pls-name"                      = "nexgile-staging-platform-api"
      "service.beta.kubernetes.io/azure-pls-ip-configuration-subnet"   = "nexgile-staging-private-1"
    })
    error_message = "An internal load balancer in the pool's subnet, with a Private Link Service named for the service there; no public address."
  }
  assert {
    condition     = data.azurerm_private_link_service.this[0].name == "nexgile-staging-platform-api" && data.azurerm_private_link_service.this[0].resource_group_name == "nexgile-staging-aks-nodes"
    error_message = "The Private Link Service AKS made, in the node resource group."
  }
  assert {
    condition     = kubernetes_network_policy_v1.this.spec[0].ingress[0].from[0].ip_block[0].cidr == "10.20.0.0/20" && kubernetes_network_policy_v1.this.spec[0].ingress[0].ports[0].port == "8080" && length(kubernetes_network_policy_v1.this.spec[0].ingress[0].from) == 1
    error_message = "The public listener admits the pool's subnet only, where the Private Link Service's NAT address is."
  }
}

run "the_network_opens_only_what_the_service_needs" {
  command = plan

  # The runner subnet's own range.
  override_data {
    target = data.azurerm_subnet.internal_allowed["0"]
    values = {
      address_prefixes = ["10.20.96.0/22"]
    }
  }

  assert {
    condition     = toset(keys(azurerm_network_security_rule.service)) == toset(["entra-out", "vault-out", "registry-out", "internet-out", "lb-probe-in"]) && alltrue([for r in azurerm_network_security_rule.service : r.network_security_group_name == "nexgile-staging-private" && r.resource_group_name == "nexgile-staging" && r.access == "Allow" && r.protocol == "Tcp"])
    error_message = "Five rules, all in the private subnets' group."
  }
  assert {
    condition     = alltrue([for k, r in azurerm_network_security_rule.service : r.source_application_security_group_ids == toset([azurerm_application_security_group.service.id]) && r.source_address_prefix == null if r.direction == "Outbound"])
    error_message = "Every way out is from the service's nodes only."
  }
  assert {
    condition = (
      azurerm_network_security_rule.service["entra-out"].destination_address_prefix == "AzureActiveDirectory" && azurerm_network_security_rule.service["entra-out"].priority == 400 &&
      azurerm_network_security_rule.service["vault-out"].destination_address_prefix == "AzureKeyVault" && azurerm_network_security_rule.service["vault-out"].priority == 401 &&
      azurerm_network_security_rule.service["registry-out"].destination_address_prefix == "AzureContainerRegistry" && azurerm_network_security_rule.service["registry-out"].priority == 402 &&
      alltrue([for k in ["entra-out", "vault-out", "registry-out"] : azurerm_network_security_rule.service[k].destination_port_ranges == toset(["443"])])
    )
    error_message = "Microsoft Entra ID, Key Vault and the registry on 443, in platform-api's priorities after cluster/azure's and runner-hosts'."
  }
  assert {
    condition     = azurerm_network_security_rule.service["internet-out"].destination_address_prefix == "Internet" && azurerm_network_security_rule.service["internet-out"].destination_port_ranges == toset(["443", "587"]) && azurerm_network_security_rule.service["internet-out"].priority == 403
    error_message = "Out to the internet on 443, and 587 for email."
  }
  assert {
    condition     = azurerm_network_security_rule.service["lb-probe-in"].direction == "Inbound" && azurerm_network_security_rule.service["lb-probe-in"].source_address_prefix == "AzureLoadBalancer" && azurerm_network_security_rule.service["lb-probe-in"].destination_application_security_group_ids == toset([azurerm_application_security_group.service.id]) && azurerm_network_security_rule.service["lb-probe-in"].destination_port_ranges == toset(["30000-32767"])
    error_message = "Azure's load balancer probes the service's nodes on the node ports, and nothing else comes in from it."
  }
  assert {
    condition     = kubernetes_network_policy_v1.this.spec[0].policy_types == tolist(["Ingress"]) && length(kubernetes_network_policy_v1.this.spec[0].ingress) == 2
    error_message = "The NetworkPolicy has the public and the internal listener's rules."
  }
  assert {
    condition     = kubernetes_network_policy_v1.this.spec[0].ingress[1].from[0].namespace_selector[0].match_labels == tomap({ "kubernetes.io/metadata.name" = "nexgile-runners" }) && kubernetes_network_policy_v1.this.spec[0].ingress[1].from[0].pod_selector[0].match_labels == tomap({ "app.kubernetes.io/name" = "nexgile-runner" }) && kubernetes_network_policy_v1.this.spec[0].ingress[1].from[1].ip_block[0].cidr == "10.20.96.0/22" && kubernetes_network_policy_v1.this.spec[0].ingress[1].ports[0].port == "8081"
    error_message = "The internal listener admits the runners' pods and the runner subnet only."
  }
}

run "outputs_after_apply" {
  command = apply

  assert {
    condition     = can(regex("^/subscriptions/[^/]+/resourceGroups/[^/]+/providers/Microsoft\\.Network/privateLinkServices/[^/]+$", output.load_balancer.id))
    error_message = "load_balancer is the Private Link Service cdn-static-site/azure takes as api_load_balancer."
  }
  assert {
    condition     = output.public_url == "https://platform-api.nexgile-platform-api.svc.cluster.local" && can(regex("^https://[a-z0-9.-]+(:[0-9]+)?/?$", output.public_url))
    error_message = "public_url names the service in the form the CDN's api_origin_url takes."
  }
  assert {
    condition     = output.internal_address == "platform-api.nexgile-platform-api.svc.cluster.local:8081"
    error_message = "The internal listener is the cluster Service's."
  }
  assert {
    condition     = output.service_identity == "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/applicationSecurityGroups/nexgile-staging-platform-api"
    error_message = "service_identity is the application security group postgres/azure's allowed_from and another service's allowed_callers take."
  }
  assert {
    condition     = output.edge.rate_limit.requests == 1200 && output.edge.rate_limit.exempt_cidrs == tolist(["198.51.100.0/24"]) && output.health_check.readiness_path == "/readyz"
    error_message = "The contract's edge, which the CDN's firewall enforces, and health check."
  }
}

run "without_an_identity_the_service_makes_its_own" {
  command = plan

  variables {
    identity = null
  }

  assert {
    condition     = azurerm_user_assigned_identity.service[0].name == "nexgile-staging-platform-api" && azurerm_user_assigned_identity.service[0].resource_group_name == "nexgile-staging" && length(data.azurerm_user_assigned_identity.given) == 0
    error_message = "A managed identity of its own, in the environment's resource group."
  }
  assert {
    condition     = azurerm_federated_identity_credential.this.user_assigned_identity_id == azurerm_user_assigned_identity.service[0].id && alltrue([for a in azurerm_role_assignment.secrets : a.principal_id == "dddddddd-0000-4000-8000-000000000002"]) && kubernetes_service_account_v1.this.metadata[0].annotations["azure.workload.identity/client-id"] == "dddddddd-0000-4000-8000-000000000001"
    error_message = "Its own identity is federated, reads the secrets and is the service account's."
  }
}

run "the_knowledge_extract_service_is_reached_by_platform_api_only" {
  command = plan

  variables {
    name            = "knowledge-extract"
    public          = false
    internet_egress = false
    database_access = false
    allowed_callers = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/applicationSecurityGroups/nexgile-staging-platform-api"]
    identity        = null
    internal_tls    = null
    secret_refs = {
      KNOWLEDGE_EXTRACT_TOKEN = { ref = "https://nxg-staging-kms-a1b2c.vault.azure.net/secrets/knowledge-extract-token" }
    }
    internal_allowed_subnet_ids = []
    edge_allowed_cidrs          = []
  }

  assert {
    condition     = length(kubernetes_service_v1.public) == 0 && length(data.azurerm_private_link_service.this) == 0
    error_message = "A service that is not public has no load balancer or Private Link Service."
  }
  assert {
    condition     = toset(keys(azurerm_network_security_rule.service)) == toset(["entra-out", "vault-out", "registry-out"]) && azurerm_network_security_rule.service["entra-out"].priority == 410 && azurerm_network_security_rule.service["registry-out"].priority == 412
    error_message = "No internet and no load balancer rule, in the second service's priorities."
  }
  assert {
    condition     = length(kubernetes_network_policy_v1.this.spec[0].ingress) == 1 && kubernetes_network_policy_v1.this.spec[0].ingress[0].from[0].namespace_selector[0].match_expressions[0].key == "kubernetes.io/metadata.name" && kubernetes_network_policy_v1.this.spec[0].ingress[0].from[0].namespace_selector[0].match_expressions[0].values == toset(["nexgile-platform-api"]) && kubernetes_network_policy_v1.this.spec[0].ingress[0].ports[0].port == "8080"
    error_message = "Only the caller's namespace (platform-api's) reaches it."
  }
  assert {
    condition     = azurerm_kubernetes_cluster_node_pool.service.name == "knowledg${substr(sha1("knowledge-extract"), 0, 4)}" && azurerm_application_security_group.service.name == "nexgile-staging-knowledge-extract"
    error_message = "Its own pool, the name shortened to fit 12 characters, and its own application security group."
  }
  assert {
    condition     = keys(azurerm_role_assignment.secrets) == ["KNOWLEDGE_EXTRACT_TOKEN"] && azurerm_federated_identity_credential.this.subject == "system:serviceaccount:nexgile-knowledge-extract:knowledge-extract"
    error_message = "Its own secret and identity."
  }
  assert {
    condition     = output.public_url == null && output.load_balancer == null && output.edge == null
    error_message = "No public URL, load balancer or edge."
  }
}

run "another_service_takes_ten_priorities_of_its_own" {
  command = plan

  variables {
    name            = "billing-sync"
    public          = false
    allowed_callers = ["/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/applicationSecurityGroups/nexgile-staging-platform-api"]
    internal_tls    = null
  }

  assert {
    condition     = azurerm_network_security_rule.service["entra-out"].priority == 400 + (2 + parseint(substr(sha1("billing-sync"), 0, 6), 16) % 28) * 10 && azurerm_network_security_rule.service["entra-out"].priority >= 420 && azurerm_network_security_rule.service["internet-out"].priority <= 693
    error_message = "A service other than platform-api and the knowledge extract service takes a slot of ten by its name, from 420."
  }
}

run "production_has_two_hosts_at_least" {
  command = plan

  variables {
    env                = "production"
    cluster_id         = "nexgile-production"
    min_instances      = 2
    max_instances      = 10
    edge_allowed_cidrs = []
    subnet_ids = [
      "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-production/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-production-private-1",
      "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-production/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-production-private-2",
    ]
  }

  assert {
    condition     = azurerm_kubernetes_cluster_node_pool.service.min_count == 2 && azurerm_kubernetes_cluster_node_pool.service.max_count == 11
    error_message = "Two hosts at least in production."
  }
  assert {
    condition     = length(output.edge.rate_limit.exempt_cidrs) == 0 && azurerm_application_security_group.service.name == "nexgile-production-platform-api"
    error_message = "Production lets no address past the per-IP limit."
  }
}

run "the_largest_instance_gets_a_host_it_fits" {
  command = plan

  variables {
    cpu       = 16
    memory_mb = 65536
  }

  assert {
    condition     = azurerm_kubernetes_cluster_node_pool.service.vm_size == "Standard_D32ds_v5"
    error_message = "16 vCPUs and 64 GB need a D32ds_v5."
  }
}

run "a_secret_as_an_environment_variable_is_refused" {
  command = plan

  variables {
    secret_refs = {
      PLATFORM_SMTP_URL = { ref = "https://nxg-staging-kms-a1b2c.vault.azure.net/secrets/platform-smtp-url", as = "env" }
    }
  }

  expect_failures = [azurerm_application_security_group.service]
}

run "a_secret_outside_key_vault_is_refused" {
  command = plan

  variables {
    secret_refs = {
      DATABASE_URL = { ref = "projects/nexgile-staging/secrets/nexgile-staging-DATABASE_URL" }
    }
  }

  expect_failures = [azurerm_application_security_group.service]
}

run "secrets_in_two_vaults_are_refused" {
  command = plan

  variables {
    secret_refs = {
      DATABASE_URL            = { ref = "https://nxg-staging-kms-a1b2c.vault.azure.net/secrets/database-url" }
      PLATFORM_OPERATOR_TOKEN = { ref = "https://nxg-other-vault.vault.azure.net/secrets/platform-operator-token" }
    }
  }

  expect_failures = [azurerm_application_security_group.service]
}

run "an_image_outside_azure_s_registry_is_refused" {
  command = plan

  variables {
    image = "us-central1-docker.pkg.dev/nexgile-staging/nexgile-staging/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  }

  expect_failures = [azurerm_application_security_group.service]
}

run "an_identity_that_is_not_a_managed_identity_is_refused" {
  command = plan

  variables {
    identity = { id = "nexgile-staging-api-storage@nexgile-staging.iam.gserviceaccount.com" }
  }

  expect_failures = [azurerm_application_security_group.service]
}

run "a_caller_that_is_not_a_service_s_security_group_is_refused" {
  command = plan

  variables {
    name            = "knowledge-extract"
    public          = false
    allowed_callers = ["serviceAccount:nexgile-staging-api-storage@nexgile-staging.iam.gserviceaccount.com"]
    internal_tls    = null
  }

  expect_failures = [azurerm_application_security_group.service]
}

run "subnets_outside_the_cluster_s_network_are_refused" {
  command = plan

  variables {
    subnet_ids = [
      "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/other/subnets/nexgile-staging-private-1",
      "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/other/subnets/nexgile-staging-private-2",
    ]
  }

  expect_failures = [azurerm_application_security_group.service]
}

run "a_subnet_that_is_not_an_azure_subnet_is_refused" {
  command = plan

  variables {
    internal_allowed_subnet_ids = ["subnet-0123456789abcdef0"]
  }

  expect_failures = [azurerm_application_security_group.service]
}

run "a_cluster_without_its_oidc_issuer_is_refused" {
  command = plan

  override_data {
    target = data.azurerm_kubernetes_cluster.this
    values = {
      id                  = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.ContainerService/managedClusters/nexgile-staging"
      oidc_issuer_enabled = false
      oidc_issuer_url     = ""
      node_resource_group = "nexgile-staging-aks-nodes"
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
        node_taints              = []
        orchestrator_version     = "1.37"
        os_disk_size_gb          = 64
        os_type                  = "Linux"
        tags                     = {}
        type                     = "VirtualMachineScaleSets"
        upgrade_settings         = []
        vm_size                  = "Standard_D4ds_v5"
        vnet_subnet_id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/nexgile-staging/providers/Microsoft.Network/virtualNetworks/nexgile-staging/subnets/nexgile-staging-private-1"
        zones                    = ["1", "2"]
      }]
      key_vault_secrets_provider = []
    }
  }

  expect_failures = [azurerm_application_security_group.service]
}

run "ids_known_only_after_apply_still_plan" {
  command = plan

  module {
    source = "./tests/unknown-ids"
  }
}

run "nobody_starts_a_task_by_default" {
  command = plan

  assert {
    condition     = length(kubernetes_role_v1.tasks) + length(kubernetes_role_binding_v1.tasks) + length(kubernetes_manifest.task_policy) + length(kubernetes_manifest.task_policy_binding) + length(kubernetes_network_policy_v1.tasks) == 0
    error_message = "Without task_commands no group may create a Job in the service's namespace."
  }
}

run "task_groups_start_jobs_only_through_the_admission_policy" {
  command = plan
  variables {
    task_commands = {
      "nexgile:operators"     = [{ command = ["bun", "src/admin/cli.ts"], args = true }, { command = ["bun", "scripts/launch-status.ts"], args = false }]
      "nexgile:launch-status" = [{ command = ["bun", "scripts/launch-status.ts"], args = false }]
    }
  }

  assert {
    condition = jsonencode([for r in kubernetes_role_v1.tasks[0].rule : { groups = r.api_groups, resources = r.resources, verbs = sort(r.verbs), names = r.resource_names == null ? [] : sort(r.resource_names) }]) == jsonencode([
      { groups = ["batch"], resources = ["jobs"], verbs = sort(["create", "get", "list", "watch", "delete"]), names = [] },
      { groups = [""], resources = ["pods"], verbs = sort(["get", "list", "watch"]), names = [] },
      { groups = [""], resources = ["pods/log"], verbs = ["get"], names = [] },
      { groups = ["apps"], resources = ["deployments"], verbs = ["get"], names = ["platform-api"] },
    ])
    error_message = "The groups create, watch and delete Jobs, read pods and their logs, and read the service's own Deployment; nothing else (no exec, no secrets, no patch)."
  }
  assert {
    condition     = kubernetes_role_v1.tasks[0].metadata[0].namespace == "nexgile-platform-api" && [for s in kubernetes_role_binding_v1.tasks[0].subject : "${s.kind}/${s.name}"] == ["Group/nexgile:launch-status", "Group/nexgile:operators"]
    error_message = "The Role is in the service's namespace and bound to the task groups only."
  }
  assert {
    condition = (
      kubernetes_manifest.task_policy[0].manifest.kind == "ValidatingAdmissionPolicy" &&
      kubernetes_manifest.task_policy[0].manifest.metadata.name == "nexgile-platform-api-tasks" &&
      kubernetes_manifest.task_policy[0].manifest.spec.failurePolicy == "Fail" &&
      kubernetes_manifest.task_policy[0].manifest.spec.paramKind == { apiVersion = "apps/v1", kind = "Deployment" } &&
      kubernetes_manifest.task_policy[0].manifest.spec.matchConditions[0].expression == "request.userInfo.groups.exists(g, g in [\"nexgile:launch-status\",\"nexgile:operators\"])"
    )
    error_message = "The policy fails closed, reads the service's Deployment and judges the task groups' Jobs."
  }
  assert {
    condition = (
      kubernetes_manifest.task_policy[0].manifest.spec.variables[0] == { name = "withArgs", expression = jsonencode({ "nexgile:launch-status" = [], "nexgile:operators" = [["bun", "src/admin/cli.ts"]] }) } &&
      kubernetes_manifest.task_policy[0].manifest.spec.variables[1] == { name = "withoutArgs", expression = jsonencode({ "nexgile:launch-status" = [["bun", "scripts/launch-status.ts"]], "nexgile:operators" = [["bun", "scripts/launch-status.ts"]] }) }
    )
    error_message = "Each group's commands, with and without arguments, are the policy's."
  }
  assert {
    condition     = length(kubernetes_manifest.task_policy[0].manifest.spec.validations) == 8 + length(local.task_pod_fields) + 1 + length(local.task_container_fields) + length(local.task_container_absent) + 1
    error_message = "One rule per field tasks.tf names, besides the Job's and the command's."
  }
  assert {
    condition = (
      kubernetes_manifest.task_policy_binding[0].manifest.spec.paramRef == { name = "platform-api", namespace = "nexgile-platform-api", parameterNotFoundAction = "Deny" } &&
      kubernetes_manifest.task_policy_binding[0].manifest.spec.validationActions == ["Deny"] &&
      kubernetes_manifest.task_policy_binding[0].manifest.spec.matchResources.namespaceSelector.matchLabels == { "kubernetes.io/metadata.name" = "nexgile-platform-api" }
    )
    error_message = "The binding denies, in the service's namespace, against the live Deployment, and denies when it is missing."
  }
  assert {
    condition     = kubernetes_network_policy_v1.tasks[0].spec[0].pod_selector[0].match_labels == tomap({ "app.kubernetes.io/name" = "nexgile-platform-api-task" }) && kubernetes_network_policy_v1.tasks[0].spec[0].policy_types == tolist(["Ingress"]) && length(kubernetes_network_policy_v1.tasks[0].spec[0].ingress) == 0
    error_message = "A task's pod takes no connection."
  }
}

run "a_system_group_is_refused" {
  command = plan
  variables {
    task_commands = { "system:masters" = [{ command = ["bun", "scripts/launch-status.ts"], args = false }] }
  }
  expect_failures = [var.task_commands]
}

run "a_command_with_shell_syntax_is_refused" {
  command = plan
  variables {
    task_commands = { "nexgile:operators" = [{ command = ["sh", "-c", "cat /run/secrets/*"], args = false }] }
  }
  expect_failures = [var.task_commands]
}

run "a_group_without_a_command_is_refused" {
  command = plan
  variables {
    task_commands = { "nexgile:operators" = [] }
  }
  expect_failures = [var.task_commands]
}
