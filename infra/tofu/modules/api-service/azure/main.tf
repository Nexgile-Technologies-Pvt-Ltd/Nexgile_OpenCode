# Azure implementation of the api-service module (OPS-02 M2, D2): the service
# on the environment's AKS cluster, on a node pool of its own (its own
# application security group, security rules and taint), so it never shares a
# host with a runner or with another service. It runs as a user-assigned
# managed identity through Microsoft Entra Workload ID and reads its secrets as
# files through AKS's Key Vault provider for the Secrets Store CSI driver,
# never through a Kubernetes Secret.
#
# A public service is an internal load balancer with a Private Link Service of
# its own, which AKS makes in the node resource group: it has no address on the
# internet, and the CDN (Front Door Premium, cdn-static-site/azure) reaches it
# through Private Link as its api_load_balancer. So public_url only names it,
# origin_host_name and certificate_id are not used here, and OPS-13's per-IP
# limit is the CDN's web application firewall's, which sees the client's
# address.
#
# The private subnets' security group denies everything both ways
# (network/azure) and cluster/azure opens the cluster's own paths. Rules from
# the pool's application security group open what the service needs, as AWS's
# security group does; the NetworkPolicy (Cilium) narrows what comes in.

data "azurerm_client_config" "current" {}

data "azurerm_resource_group" "env" {
  name = "nexgile-${var.env}"
}

data "azurerm_kubernetes_cluster" "this" {
  name                = var.cluster_id
  resource_group_name = local.rg
}

# The pool's subnet, where the Private Link Service takes its addresses too.
data "azurerm_subnet" "pool" {
  name                 = local.subnet_parts[0][3]
  virtual_network_name = local.subnet_parts[0][2]
  resource_group_name  = local.subnet_parts[0][1]
}

# By position: on an environment's first apply the subnets do not exist yet.
data "azurerm_subnet" "internal_allowed" {
  for_each             = { for i, id in var.internal_allowed_subnet_ids : tostring(i) => id }
  name                 = local.internal_parts[tonumber(each.key)][3]
  virtual_network_name = local.internal_parts[tonumber(each.key)][2]
  resource_group_name  = local.internal_parts[tonumber(each.key)][1]
}

# The identity another module made (object-storage's platform_api_identity).
data "azurerm_user_assigned_identity" "given" {
  count               = var.identity == null ? 0 : 1
  name                = local.identity_parts[1]
  resource_group_name = local.identity_parts[0]
}

locals {
  rg              = data.azurerm_resource_group.env.name
  location        = data.azurerm_resource_group.env.location
  subscription_id = data.azurerm_client_config.current.subscription_id

  namespace = "nexgile-${var.name}"
  name      = "nexgile-${var.env}-${var.name}"
  # RUN-09's pod-security.yaml and runner-hosts select platform-api's pods by
  # this label.
  labels_k8s      = { "app.kubernetes.io/name" = "nexgile-${var.name}", "app.kubernetes.io/part-of" = "nexgile-cloud" }
  selector        = { "app.kubernetes.io/name" = "nexgile-${var.name}" }
  host_pool_label = { key = "nexgile.com/host-pool", value = var.name }
  # A pod with this label gets its workload identity's token and Azure's
  # settings from AKS's webhook, for the service's own Azure SDK calls.
  pod_labels = merge(local.labels_k8s, { "azure.workload.identity/use" = "true" })

  # Subnet ids: /subscriptions/<s>/resourceGroups/<rg>/providers/Microsoft.Network/virtualNetworks/<vnet>/subnets/<name>.
  subnet_pattern = "^/subscriptions/([^/]+)/resourceGroups/([^/]+)/providers/Microsoft\\.Network/virtualNetworks/([^/]+)/subnets/([^/]+)$"
  subnet_parts   = [for id in var.subnet_ids : try(regex(local.subnet_pattern, id), ["", "refused", "refused", "refused"])]
  internal_parts = [for id in var.internal_allowed_subnet_ids : try(regex(local.subnet_pattern, id), ["", "refused", "refused", "refused"])]
  # network/azure names each private subnet after its zone ("...-private-1"),
  # and an Azure zone is the last character of that name. The pool is in the
  # first subnet, across the zones of all of them, as the cluster's system
  # pool is (Azure subnets span the region's zones).
  zones = distinct([for p in local.subnet_parts : substr(p[3], length(p[3]) - 1, 1)])
  # The cluster's own network: its system pool's subnet.
  cluster_subnet = one(data.azurerm_kubernetes_cluster.this.agent_pool_profile).vnet_subnet_id
  cluster_vnet   = try(regex(local.subnet_pattern, local.cluster_subnet)[2], "")

  # Pool names: lower-case letters and digits, at most 12 (Linux).
  pool_name = "${substr(replace(var.name, "-", ""), 0, 8)}${substr(sha1(var.name), 0, 4)}"

  # A node holds one instance with room for AKS's own agents: the smallest
  # Ddsv5 size (4 GB a vCPU, a local temporary disk) with a vCPU and 3 GB to
  # spare.
  d_vcpus    = [2, 4, 8, 16, 32, 48, 64, 96]
  node_vcpus = [for n in local.d_vcpus : n if n >= var.cpu + 1 && n * 4096 >= var.memory_mb + 3072][0]
  vm_size    = "Standard_D${local.node_vcpus}ds_v5"

  # The identity: a user-assigned managed identity's resource id.
  identity_pattern = "^/subscriptions/[^/]+/resourceGroups/([^/]+)/providers/Microsoft\\.ManagedIdentity/userAssignedIdentities/([^/]+)$"
  identity_ok      = var.identity == null || can(regex(local.identity_pattern, var.identity.id))
  identity_parts   = var.identity == null ? ["", ""] : try(regex(local.identity_pattern, var.identity.id), ["refused", "refused"])
  # Anything but an identity's id is refused by the pool's precondition, which
  # fails the plan; the placeholder only keeps Azure's own checks from failing
  # first, with a less helpful message.
  identity_id        = var.identity == null ? azurerm_user_assigned_identity.service[0].id : (local.identity_ok ? var.identity.id : "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/refused/providers/Microsoft.ManagedIdentity/userAssignedIdentities/refused")
  identity_client_id = var.identity == null ? azurerm_user_assigned_identity.service[0].client_id : data.azurerm_user_assigned_identity.given[0].client_id
  identity_principal = var.identity == null ? azurerm_user_assigned_identity.service[0].principal_id : data.azurerm_user_assigned_identity.given[0].principal_id

  # Every mount, by name: secret_refs and the internal listener's certificate
  # and key (the contract's secret_mounts). The CSI driver mounts files only.
  # A reference is the secrets module's versionless secret id,
  # https://<vault>.vault.azure.net/secrets/<name>.
  file_secrets   = { for k, m in local.secret_mounts : k => m.ref if m.as == "file" }
  env_secrets    = [for k, m in local.secret_mounts : k if m.as == "env"]
  secret_pattern = "^https://([a-z0-9-]{3,24})\\.vault\\.azure\\.net/secrets/([A-Za-z0-9-]{1,127})/?$"
  secret_parts   = { for k, ref in local.file_secrets : k => try(regex(local.secret_pattern, ref), ["refused", "refused"]) }
  vaults         = distinct([for k, p in local.secret_parts : p[0]])
  # The secrets module's entries live in the kms module's vault, in the
  # environment's resource group.
  vault_id = "/subscriptions/${local.subscription_id}/resourceGroups/${local.rg}/providers/Microsoft.KeyVault/vaults"

  # The image: <registry>.azurecr.io/<repository>@sha256:<digest>.
  registry_ok = can(regex("^[a-z0-9]{5,50}\\.azurecr\\.io/[a-z0-9._/-]+@sha256:[0-9a-f]{64}$", var.image))

  # Callers of a service that is not public: another api-service's
  # service_identity, its application security group nexgile-<env>-<name>;
  # its pods are in namespace nexgile-<name>.
  asg_pattern       = "^/subscriptions/[^/]+/resourceGroups/[^/]+/providers/Microsoft\\.Network/applicationSecurityGroups/nexgile-${var.env}-([a-z][a-z0-9-]{1,30})$"
  caller_namespaces = [for c in var.allowed_callers : try("nexgile-${regex(local.asg_pattern, c)[0]}", "")]

  # The runners' pods (runner-hosts), which reach the internal listener with
  # their own addresses: Azure CNI Overlay routes pod addresses as they are
  # inside the cluster. The subnets themselves admit hosts there (the
  # collector's).
  runner_namespace = "nexgile-runners"
  runner_labels    = { "app.kubernetes.io/name" = "nexgile-runner" }

  # Azure Database for PostgreSQL's private endpoint opens its own rules from
  # this service's application security group (postgres/azure's allowed_from).
  # Amazon SES's SMTP endpoint (D9), with STARTTLS.
  smtp_port = 587
  # Node ports, where the internal load balancer sends the public listener's
  # traffic and probes the health check node port.
  node_ports = "30000-32767"

  # The private subnets' security group: postgres takes 200, cluster/azure 300
  # to 320, runner-hosts 330 and 340. Each service takes ten from 400:
  # platform-api the first, the knowledge extract service the second, any
  # other one of the next 28 by its name.
  slot     = lookup({ "platform-api" = 0, "knowledge-extract" = 1 }, var.name, 2 + parseint(substr(sha1(var.name), 0, 6), 16) % 28)
  priority = 400 + local.slot * 10
  nsg_rules = merge(
    # Microsoft Entra ID (workload identity's token exchange), Key Vault (its
    # secrets, through the subnet's service endpoint) and the registry (its
    # image, from the registry's data endpoint).
    {
      entra-out    = { priority = local.priority, direction = "Outbound", ports = ["443"], tag = "AzureActiveDirectory" }
      vault-out    = { priority = local.priority + 1, direction = "Outbound", ports = ["443"], tag = "AzureKeyVault" }
      registry-out = { priority = local.priority + 2, direction = "Outbound", ports = ["443"], tag = "AzureContainerRegistry" }
    },
    # Out through the zone's NAT gateway: 443, and 587 for email.
    var.internet_egress ? {
      internet-out = { priority = local.priority + 3, direction = "Outbound", ports = ["443", tostring(local.smtp_port)], tag = "Internet" }
    } : {},
    # Azure's load balancer probes the nodes. Its traffic, and the Private
    # Link Service's, comes from addresses in the private subnets, which
    # cluster/azure's rules already admit.
    var.public ? {
      lb-probe-in = { priority = local.priority, direction = "Inbound", ports = [local.node_ports], tag = "AzureLoadBalancer" }
    } : {},
  )
}

# ── Identity: workload identity ─────────────────────────────────────────────

# A managed identity of the service's own when no other module made one
# (object-storage makes platform-api's, which may read and write its storage).
resource "azurerm_user_assigned_identity" "service" {
  count               = var.identity == null ? 1 : 0
  name                = local.name
  resource_group_name = local.rg
  location            = local.location
  tags                = local.tags
}

# The service's Kubernetes service account, and nothing else, gets tokens for
# it: the cluster's OIDC issuer, with the account as subject.
resource "azurerm_federated_identity_credential" "this" {
  name                      = "${local.name}-aks"
  user_assigned_identity_id = local.identity_id
  issuer                    = data.azurerm_kubernetes_cluster.this.oidc_issuer_url
  subject                   = "system:serviceaccount:${local.namespace}:${var.name}"
  audience                  = ["api://AzureADTokenExchange"]
}

# Its own secrets, each on its own: no vault-wide reader role.
resource "azurerm_role_assignment" "secrets" {
  for_each             = local.file_secrets
  scope                = "${local.vault_id}/${local.secret_parts[each.key][0]}/secrets/${local.secret_parts[each.key][1]}"
  role_definition_name = "Key Vault Secrets User"
  principal_id         = local.identity_principal
  principal_type       = "ServicePrincipal"
}

# ── The hosts ───────────────────────────────────────────────────────────────

# The pool's nodes, which the security rules below name.
resource "azurerm_application_security_group" "service" {
  name                = local.name
  resource_group_name = local.rg
  location            = local.location
  tags                = local.tags

  lifecycle {
    precondition {
      condition     = length(local.env_secrets) == 0
      error_message = "On Azure, secrets are mounted as files: the Secrets Store CSI driver sets no environment variable without a Kubernetes Secret. Set as = \"file\" for ${join(", ", local.env_secrets)}."
    }
    precondition {
      condition     = alltrue([for k, ref in local.file_secrets : can(regex(local.secret_pattern, ref))]) && length(local.vaults) <= 1
      error_message = "On Azure, secret_refs and internal_tls are versionless Key Vault secret ids, https://<vault>.vault.azure.net/secrets/<name> (the secrets module's secret_refs), all in one vault."
    }
    precondition {
      condition     = local.registry_ok
      error_message = "On Azure, image is an image of the environment's registry pinned by digest, <registry>.azurecr.io/<repository>@sha256:<digest>."
    }
    precondition {
      condition     = local.identity_ok
      error_message = "On Azure, identity is { id = a user-assigned managed identity's resource id } (object-storage's platform_api_identity)."
    }
    precondition {
      condition     = var.public || alltrue([for n in local.caller_namespaces : n != ""])
      error_message = "On Azure, allowed_callers are another api-service's service_identity in this environment (the application security group nexgile-${var.env}-<name>)."
    }
    precondition {
      condition     = alltrue([for p in concat(local.subnet_parts, local.internal_parts) : p[0] != ""]) && alltrue([for z in local.zones : contains(["1", "2", "3"], z)])
      error_message = "On Azure, subnet_ids are network/azure's private subnets (named after their zone) and internal_allowed_subnet_ids its runner subnets, by subnet id."
    }
    precondition {
      condition     = alltrue([for p in local.subnet_parts : p[2] == local.cluster_vnet])
      error_message = "subnet_ids must be in the cluster's virtual network (${local.cluster_vnet}): the service's nodes join it."
    }
    precondition {
      condition     = alltrue([for d in data.azurerm_subnet.internal_allowed : length(d.address_prefixes) == 1]) && length(data.azurerm_subnet.pool.address_prefixes) == 1
      error_message = "Each subnet in subnet_ids[0] and internal_allowed_subnet_ids has one address range (the NetworkPolicy admits each by its range)."
    }
    precondition {
      condition     = data.azurerm_kubernetes_cluster.this.oidc_issuer_enabled && length(data.azurerm_kubernetes_cluster.this.key_vault_secrets_provider) == 1
      error_message = "The cluster needs its OIDC issuer and the Key Vault secrets provider (cluster/azure turns both on)."
    }
  }
}

resource "azurerm_kubernetes_cluster_node_pool" "service" {
  name                        = local.pool_name
  kubernetes_cluster_id       = data.azurerm_kubernetes_cluster.this.id
  mode                        = "User"
  vm_size                     = local.vm_size
  os_sku                      = "AzureLinux"
  os_disk_type                = "Managed"
  os_disk_size_gb             = 64
  vnet_subnet_id              = var.subnet_ids[0]
  zones                       = local.zones
  max_pods                    = 30
  node_public_ip_enabled      = false
  temporary_name_for_rotation = "tmp${substr(sha1(var.name), 0, 9)}"
  node_labels                 = { (local.host_pool_label.key) = local.host_pool_label.value }
  node_taints                 = ["${local.host_pool_label.key}=${local.host_pool_label.value}:NoSchedule"]
  tags                        = local.tags

  # As many hosts as instances, and one more for a rollout's new instance.
  auto_scaling_enabled = true
  min_count            = var.min_instances
  max_count            = var.max_instances + 1

  # The nodes carry the service's application security group, which its rules
  # and postgres/azure's name (AKS 1.29 or later).
  node_network_profile {
    application_security_group_ids = [azurerm_application_security_group.service.id]
  }

  upgrade_settings {
    max_surge = "1"
  }
}

# ── Network: the private subnets' security rules ────────────────────────────
# A pod's traffic to anything outside the pod range leaves with its node's
# address (Azure CNI Overlay), so a rule on the pool's application security
# group applies to the hosts and to every pod on them: the service's own, and
# AKS's agents (the Key Vault provider among them).

# Reason: internet-out lets platform-api call GitHub, the sign-in server, billing
# and the image registry and send mail, through the NAT gateway. Owner: dev170.
# Exception row: 1.
#trivy:ignore:AZU-0051[destination_address_prefix=Internet]:exp:2027-03-09
resource "azurerm_network_security_rule" "service" {
  for_each                                   = local.nsg_rules
  name                                       = "${local.name}-${each.key}"
  resource_group_name                        = local.rg
  network_security_group_name                = "nexgile-${var.env}-private"
  priority                                   = each.value.priority
  direction                                  = each.value.direction
  access                                     = "Allow"
  protocol                                   = "Tcp"
  source_port_range                          = "*"
  destination_port_ranges                    = each.value.ports
  source_address_prefix                      = each.value.direction == "Inbound" ? each.value.tag : null
  source_application_security_group_ids      = each.value.direction == "Outbound" ? [azurerm_application_security_group.service.id] : null
  destination_address_prefix                 = each.value.direction == "Outbound" ? each.value.tag : null
  destination_application_security_group_ids = each.value.direction == "Inbound" ? [azurerm_application_security_group.service.id] : null
}

# ── The service ─────────────────────────────────────────────────────────────

resource "kubernetes_namespace_v1" "this" {
  metadata {
    name = local.namespace
    labels = {
      "pod-security.kubernetes.io/enforce" = "restricted"
      "app.kubernetes.io/part-of"          = "nexgile-cloud"
    }
  }
}

# Its token lets OPS-11's runner provider call the Kubernetes API once
# runner-hosts grants it a Role in the runners' namespace, and is exchanged for
# the managed identity's; it has no other right in the cluster.
resource "kubernetes_service_account_v1" "this" {
  metadata {
    name        = var.name
    namespace   = kubernetes_namespace_v1.this.metadata[0].name
    labels      = local.labels_k8s
    annotations = { "azure.workload.identity/client-id" = local.identity_client_id }
  }
  automount_service_account_token = true
}

# Each secret's current version, as /run/secrets/<NAME>, read with the
# service's identity.
resource "kubernetes_manifest" "secrets" {
  count = length(local.file_secrets) > 0 ? 1 : 0
  manifest = {
    apiVersion = "secrets-store.csi.x-k8s.io/v1"
    kind       = "SecretProviderClass"
    metadata   = { name = var.name, namespace = kubernetes_namespace_v1.this.metadata[0].name }
    spec = {
      provider = "azure"
      parameters = {
        usePodIdentity = "false"
        clientID       = local.identity_client_id
        keyvaultName   = try(local.vaults[0], "")
        tenantId       = data.azurerm_client_config.current.tenant_id
        objects        = yamlencode({ array = [for k, p in local.secret_parts : yamlencode({ objectName = p[1], objectType = "secret", objectAlias = k })] })
      }
    }
  }
}

resource "kubernetes_deployment_v1" "this" {
  metadata {
    name      = var.name
    namespace = kubernetes_namespace_v1.this.metadata[0].name
    labels    = local.labels_k8s
  }
  wait_for_rollout = false

  spec {
    # The autoscaler owns the count after the first apply.
    replicas               = var.min_instances
    revision_history_limit = 5

    selector {
      match_labels = local.selector
    }

    strategy {
      type = "RollingUpdate"
      rolling_update {
        max_unavailable = "0"
        max_surge       = "1"
      }
    }

    template {
      metadata {
        labels = local.pod_labels
      }
      spec {
        service_account_name             = kubernetes_service_account_v1.this.metadata[0].name
        automount_service_account_token  = true
        enable_service_links             = false
        termination_grace_period_seconds = 60
        node_selector                    = { (local.host_pool_label.key) = local.host_pool_label.value }

        toleration {
          key      = local.host_pool_label.key
          operator = "Equal"
          value    = local.host_pool_label.value
          effect   = "NoSchedule"
        }

        # Spread over the zones (two in production, OPS-02 step 3).
        topology_spread_constraint {
          max_skew           = 1
          topology_key       = "topology.kubernetes.io/zone"
          when_unsatisfiable = "DoNotSchedule"
          label_selector {
            match_labels = local.selector
          }
        }

        # The image's own unprivileged user (infra/Dockerfile.api).
        security_context {
          run_as_non_root = true
          run_as_user     = 1000
          run_as_group    = 1000
          fs_group        = 1000
          seccomp_profile {
            type = "RuntimeDefault"
          }
        }

        container {
          name              = var.name
          image             = var.image
          image_pull_policy = "IfNotPresent"

          port {
            name           = "http"
            container_port = var.port
          }
          port {
            name           = "internal"
            container_port = var.internal_port
          }

          dynamic "env" {
            for_each = local.environment
            content {
              name  = env.key
              value = env.value
            }
          }

          resources {
            requests = { cpu = tostring(var.cpu), memory = "${var.memory_mb}Mi" }
            limits   = { cpu = tostring(var.cpu), memory = "${var.memory_mb}Mi" }
          }

          liveness_probe {
            http_get {
              path = var.health_path
              port = "http"
            }
            period_seconds    = 10
            failure_threshold = 3
          }

          readiness_probe {
            http_get {
              path = var.readiness_path
              port = "http"
            }
            period_seconds    = 5
            failure_threshold = 2
          }

          security_context {
            allow_privilege_escalation = false
            read_only_root_filesystem  = true
            run_as_non_root            = true
            capabilities {
              drop = ["ALL"]
            }
          }

          volume_mount {
            name       = "tmp"
            mount_path = "/tmp"
          }

          dynamic "volume_mount" {
            for_each = length(local.file_secrets) > 0 ? [1] : []
            content {
              name       = "secrets"
              mount_path = "/run/secrets"
              read_only  = true
            }
          }
        }

        volume {
          name = "tmp"
          empty_dir {
            size_limit = "1Gi"
          }
        }

        dynamic "volume" {
          for_each = length(local.file_secrets) > 0 ? [1] : []
          content {
            name = "secrets"
            csi {
              driver            = "secrets-store.csi.k8s.io"
              read_only         = true
              volume_attributes = { secretProviderClass = var.name }
            }
          }
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [spec[0].replicas]
  }

  depends_on = [
    azurerm_kubernetes_cluster_node_pool.service,
    azurerm_network_security_rule.service,
    kubernetes_manifest.secrets,
    azurerm_federated_identity_credential.this,
    azurerm_role_assignment.secrets,
  ]
}

# Both listeners, in the cluster: the internal one at <name>.<namespace>.svc.
resource "kubernetes_service_v1" "this" {
  metadata {
    name      = var.name
    namespace = kubernetes_namespace_v1.this.metadata[0].name
    labels    = local.labels_k8s
  }
  spec {
    type     = "ClusterIP"
    selector = local.selector
    port {
      name        = "http"
      port        = var.port
      target_port = "http"
    }
    port {
      name        = "internal"
      port        = var.internal_port
      target_port = "internal"
    }
  }
}

resource "kubernetes_horizontal_pod_autoscaler_v2" "this" {
  metadata {
    name      = var.name
    namespace = kubernetes_namespace_v1.this.metadata[0].name
  }
  spec {
    min_replicas = var.min_instances
    max_replicas = var.max_instances
    scale_target_ref {
      api_version = "apps/v1"
      kind        = "Deployment"
      name        = kubernetes_deployment_v1.this.metadata[0].name
    }
    metric {
      type = "Resource"
      resource {
        name = "cpu"
        target {
          type                = "Utilization"
          average_utilization = 70
        }
      }
    }
  }
}

# A drained host takes one instance at a time.
resource "kubernetes_pod_disruption_budget_v1" "this" {
  metadata {
    name      = var.name
    namespace = kubernetes_namespace_v1.this.metadata[0].name
  }
  spec {
    max_unavailable = "1"
    selector {
      match_labels = local.selector
    }
  }
}

# Cilium enforces NetworkPolicy (cluster/azure). In: the public listener from
# the Private Link Service's addresses in the pool's subnet (a public service:
# the load balancer keeps the client's address, here the service's NAT
# address, on the node that has the pod) or from the callers' namespaces (one
# that is not), the internal one from the runners' pods and the internal
# subnets only. Out is the security rules'.
resource "kubernetes_network_policy_v1" "this" {
  metadata {
    name      = var.name
    namespace = kubernetes_namespace_v1.this.metadata[0].name
  }
  spec {
    pod_selector {
      match_labels = local.selector
    }
    policy_types = ["Ingress"]

    dynamic "ingress" {
      for_each = var.public ? [1] : []
      content {
        from {
          ip_block {
            cidr = data.azurerm_subnet.pool.address_prefixes[0]
          }
        }
        ports {
          protocol = "TCP"
          port     = tostring(var.port)
        }
      }
    }

    dynamic "ingress" {
      for_each = var.public ? [] : [1]
      content {
        from {
          namespace_selector {
            match_expressions {
              key      = "kubernetes.io/metadata.name"
              operator = "In"
              values   = local.caller_namespaces
            }
          }
        }
        ports {
          protocol = "TCP"
          port     = tostring(var.port)
        }
      }
    }

    dynamic "ingress" {
      for_each = length(var.internal_allowed_subnet_ids) > 0 ? [1] : []
      content {
        from {
          namespace_selector {
            match_labels = { "kubernetes.io/metadata.name" = local.runner_namespace }
          }
          pod_selector {
            match_labels = local.runner_labels
          }
        }
        dynamic "from" {
          for_each = range(length(var.internal_allowed_subnet_ids))
          content {
            ip_block {
              cidr = data.azurerm_subnet.internal_allowed[tostring(from.value)].address_prefixes[0]
            }
          }
        }
        ports {
          protocol = "TCP"
          port     = tostring(var.internal_port)
        }
      }
    }
  }
}

# ── A public service: the Private Link Service the CDN connects to ─────────

# An internal load balancer in the pool's subnet, which keeps the client's
# address (externalTrafficPolicy Local: only nodes with a ready pod pass its
# health check), and a Private Link Service on its frontend with one NAT
# address in the same subnet. AKS makes both and deletes them with the
# Service. The CDN's private endpoint connection waits for approval.
resource "kubernetes_service_v1" "public" {
  count = var.public ? 1 : 0
  metadata {
    name      = "${var.name}-public"
    namespace = kubernetes_namespace_v1.this.metadata[0].name
    labels    = local.labels_k8s
    annotations = {
      "service.beta.kubernetes.io/azure-load-balancer-internal"        = "true"
      "service.beta.kubernetes.io/azure-load-balancer-internal-subnet" = local.subnet_parts[0][3]
      "service.beta.kubernetes.io/azure-pls-create"                    = "true"
      "service.beta.kubernetes.io/azure-pls-name"                      = local.name
      "service.beta.kubernetes.io/azure-pls-ip-configuration-subnet"   = local.subnet_parts[0][3]
    }
  }
  spec {
    type                    = "LoadBalancer"
    external_traffic_policy = "Local"
    selector                = local.selector
    port {
      name        = "http"
      port        = var.port
      target_port = "http"
      protocol    = "TCP"
    }
  }
  wait_for_load_balancer = true

  timeouts {
    create = "15m"
  }

  depends_on = [azurerm_network_security_rule.service]
}

# AKS makes the Private Link Service with the load balancer's frontend,
# before the Service gets its address.
data "azurerm_private_link_service" "this" {
  count               = var.public ? 1 : 0
  name                = local.name
  resource_group_name = data.azurerm_kubernetes_cluster.this.node_resource_group

  depends_on = [kubernetes_service_v1.public]
}

locals {
  outputs = {
    # The CDN reaches load_balancer through Private Link; this URL only names
    # the service.
    public_url       = var.public ? "https://${coalesce(var.origin_host_name, "${var.name}.${local.namespace}.svc.cluster.local")}" : null
    load_balancer    = var.public ? { id = data.azurerm_private_link_service.this[0].id } : null
    internal_address = "${var.name}.${local.namespace}.svc.cluster.local:${var.internal_port}"
    service_identity = azurerm_application_security_group.service.id
  }
}
