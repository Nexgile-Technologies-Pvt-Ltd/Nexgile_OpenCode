# Tests of the AWS api-service folder (OPS-02 M2) on mocked aws and kubernetes
# providers: no account, no cluster.

mock_provider "aws" {
  mock_data "aws_region" {
    defaults = {
      region = "us-east-2"
    }
  }
  mock_data "aws_eks_cluster" {
    defaults = {
      vpc_config = [{
        cluster_security_group_id = "sg-0c1c1c1c1c1c1c1c1"
        control_plane_egress_mode = ""
        endpoint_private_access   = true
        endpoint_public_access    = false
        public_access_cidrs       = []
        security_group_ids        = []
        subnet_ids                = []
        vpc_id                    = "vpc-0123456789abcdef0"
      }]
      compute_config = [{
        enabled       = true
        node_pools    = ["system"]
        node_role_arn = "arn:aws:iam::111111111111:role/nexgile-staging-node"
      }]
    }
  }
  mock_data "aws_subnet" {
    defaults = {
      vpc_id     = "vpc-0123456789abcdef0"
      cidr_block = "10.20.32.0/20"
    }
  }
  mock_data "aws_secretsmanager_secret" {
    defaults = {
      kms_key_id = "arn:aws:kms:us-east-2:111111111111:key/11111111-1111-1111-1111-111111111111"
    }
  }
  mock_data "aws_ec2_managed_prefix_list" {
    defaults = {
      id = "pl-0cf0cf0cf0cf0cf0c"
    }
  }
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{}"
    }
  }
  mock_resource "aws_security_group" {
    defaults = {
      id = "sg-0aaaaaaaaaaaaaaaa"
    }
  }
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::111111111111:role/nexgile-staging-platform-api"
    }
  }
  mock_resource "aws_lb" {
    defaults = {
      arn = "arn:aws:elasticloadbalancing:us-east-2:111111111111:loadbalancer/app/nexgile-staging-platform-api/0123456789abcdef"
    }
  }
  mock_resource "aws_lb_target_group" {
    defaults = {
      arn = "arn:aws:elasticloadbalancing:us-east-2:111111111111:targetgroup/nexgile-staging-platform-api/0123456789abcdef"
    }
  }
}

mock_provider "kubernetes" {}

variables {
  env                         = "staging"
  cluster_id                  = "nexgile-staging"
  image                       = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-staging/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  cpu                         = 1
  memory_mb                   = 2048
  min_instances               = 1
  max_instances               = 4
  subnet_ids                  = ["subnet-0private000000000a", "subnet-0private000000000b"]
  internal_allowed_subnet_ids = ["subnet-0runner0000000000a", "subnet-0runner0000000000b"]
  identity                    = { id = "arn:aws:iam::111111111111:role/nexgile-staging-platform-api-storage" }
  origin_host_name            = "api-origin.staging.example.com"
  certificate_id              = "arn:aws:acm:us-east-2:111111111111:certificate/22222222-2222-2222-2222-222222222222"
  env_vars                    = { PLATFORM_PUBLIC_URL = "https://app.staging.example.com" }
  secret_refs = {
    DATABASE_URL        = { ref = "arn:aws:secretsmanager:us-east-2:111111111111:secret:nexgile/staging/DATABASE_URL-AbCdEf" }
    PLATFORM_MASTER_KEY = { ref = "arn:aws:secretsmanager:us-east-2:111111111111:secret:nexgile/staging/PLATFORM_MASTER_KEY-GhIjKl" }
  }
  internal_tls = {
    cert_ref = "arn:aws:secretsmanager:us-east-2:111111111111:secret:nexgile/staging/INTERNAL_TLS_CERT-MnOpQr"
    key_ref  = "arn:aws:secretsmanager:us-east-2:111111111111:secret:nexgile/staging/INTERNAL_TLS_KEY-StUvWx"
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "the_service_gets_a_node_pool_of_its_own" {
  command = plan

  assert {
    condition     = [for t in kubernetes_manifest.node_class.manifest.spec.subnetSelectorTerms : t.id] == var.subnet_ids && kubernetes_manifest.node_class.manifest.spec.securityGroupSelectorTerms[0].id == "sg-0aaaaaaaaaaaaaaaa" && kubernetes_manifest.node_class.manifest.spec.role == "nexgile-staging-node"
    error_message = "The pool's hosts sit in the private subnets, in the service's security group alone, with the cluster's node role."
  }
  assert {
    condition     = kubernetes_manifest.node_pool.manifest.spec.template.spec.taints[0].key == "nexgile.com/host-pool" && kubernetes_manifest.node_pool.manifest.spec.template.spec.taints[0].value == "platform-api" && kubernetes_manifest.node_pool.manifest.spec.template.metadata.labels["nexgile.com/host-pool"] == "platform-api"
    error_message = "Only the service's pods tolerate its pool's taint, so no runner or other service shares a host with it."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].node_selector["nexgile.com/host-pool"] == "platform-api" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].toleration[0].value == "platform-api"
    error_message = "The service's pods land on its pool only."
  }
  assert {
    condition     = kubernetes_manifest.node_pool.manifest.spec.limits.cpu == "8" && kubernetes_manifest.node_pool.manifest.spec.limits.memory == "16384Mi"
    error_message = "The pool stops at twice max_instances' worth of CPU and memory."
  }
}

run "it_runs_as_the_given_identity_through_pod_identity" {
  command = plan

  assert {
    condition     = length(aws_iam_role.service) == 0 && aws_eks_pod_identity_association.this.role_arn == var.identity.id && aws_eks_pod_identity_association.this.namespace == "nexgile-platform-api" && aws_eks_pod_identity_association.this.service_account == "platform-api"
    error_message = "object-storage's role is associated with the service's account; no second role is made."
  }
  assert {
    condition     = aws_iam_role_policy.secrets[0].role == "nexgile-staging-platform-api-storage"
    error_message = "The reads of its secrets are added to that role."
  }
}

run "without_an_identity_it_gets_a_role_of_its_own" {
  command = plan
  variables {
    identity = null
  }

  assert {
    condition     = aws_iam_role.service[0].name == "nexgile-staging-platform-api"
    error_message = "A role of its own, which trusts EKS Pod Identity."
  }
}

run "secrets_are_files_from_secrets_manager_never_kubernetes_secrets" {
  command = plan

  assert {
    condition     = kubernetes_manifest.secrets[0].manifest.spec.provider == "aws" && kubernetes_manifest.secrets[0].manifest.spec.parameters.usePodIdentity == "true" && toset([for o in yamldecode(kubernetes_manifest.secrets[0].manifest.spec.parameters.objects) : o.objectAlias]) == toset(["DATABASE_URL", "PLATFORM_MASTER_KEY", "INTERNAL_TLS_CERT", "INTERNAL_TLS_KEY"])
    error_message = "The Secrets Store CSI driver reads each secret, and the internal listener's certificate and key, with the pod's identity and mounts it by name."
  }
  assert {
    condition     = one([for e in kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].env : e.value if e.name == "PLATFORM_INTERNAL_TLS_KEY"]) == "/run/secrets/nexgile/INTERNAL_TLS_KEY"
    error_message = "platform-api serves the internal listener with TLS from the mounted key (D2)."
  }
  assert {
    condition     = one([for e in kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].env : e.value if e.name == "DATABASE_URL_FILE"]) == "/run/secrets/nexgile/DATABASE_URL" && length([for e in kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].env : e if e.name == "DATABASE_URL"]) == 0
    error_message = "The service reads <NAME>_FILE; no secret value is in its environment."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].volume[1].csi[0].driver == "secrets-store.csi.k8s.io" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].volume_mount[1].mount_path == "/run/secrets/nexgile" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].volume_mount[1].read_only
    error_message = "Secrets are mounted read-only at /run/secrets/nexgile."
  }
  assert {
    condition = alltrue([
      for m in kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].volume_mount : m.read_only == false || alltrue([
        for token in ["/run/secrets/kubernetes.io/serviceaccount", "/run/secrets/pods.eks.amazonaws.com/serviceaccount"] :
        !startswith(token, "${trimsuffix(replace(m.mount_path, "/var/run/", "/run/"), "/")}/")
      ])
    ])
    error_message = "No read-only mount holds the service account's or Pod Identity's token folder (/var/run is /run in the image): the container could not start (staging, 2026-12-16)."
  }
}

run "the_pod_runs_locked_down" {
  command = plan

  assert {
    condition     = kubernetes_namespace_v1.this.metadata[0].labels["pod-security.kubernetes.io/enforce"] == "restricted"
    error_message = "The namespace enforces the restricted Pod Security Standard."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].security_context[0].run_as_user == "1000" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].security_context[0].seccomp_profile[0].type == "RuntimeDefault"
    error_message = "The image's unprivileged user, with the runtime's seccomp profile."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].security_context[0].read_only_root_filesystem && !kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].security_context[0].allow_privilege_escalation && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].security_context[0].capabilities[0].drop == tolist(["ALL"])
    error_message = "A read-only root, no privilege escalation and no capabilities."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].resources[0].limits["memory"] == "2048Mi" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].image == var.image
    error_message = "The image by digest, with the memory asked."
  }
}

run "it_scales_between_min_and_max_and_drains_one_at_a_time" {
  command = plan

  assert {
    condition     = kubernetes_horizontal_pod_autoscaler_v2.this.spec[0].min_replicas == 1 && kubernetes_horizontal_pod_autoscaler_v2.this.spec[0].max_replicas == 4
    error_message = "The autoscaler keeps min_instances to max_instances."
  }
  assert {
    condition     = kubernetes_pod_disruption_budget_v1.this.spec[0].max_unavailable == "1" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].topology_spread_constraint[0].topology_key == "topology.kubernetes.io/zone"
    error_message = "One instance down at a time, spread over the zones."
  }
  assert {
    condition     = kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].readiness_probe[0].http_get[0].path == "/readyz" && kubernetes_deployment_v1.this.spec[0].template[0].spec[0].container[0].liveness_probe[0].http_get[0].path == "/healthz"
    error_message = "The probes use the contract's paths."
  }
}

run "only_cloudfront_reaches_the_internal_load_balancer" {
  command = plan

  override_resource {
    target = aws_security_group.load_balancer
    values = {
      id = "sg-0bbbbbbbbbbbbbbbb"
    }
  }

  assert {
    condition     = aws_lb.this[0].internal && aws_lb.this[0].drop_invalid_header_fields && aws_lb.this[0].subnets == toset(var.subnet_ids) && aws_lb.this[0].idle_timeout == 3600
    error_message = "An internal load balancer in the private subnets, dropping invalid headers, keeping WebSockets open."
  }
  assert {
    condition     = aws_vpc_security_group_ingress_rule.load_balancer_from_cloudfront[0].prefix_list_id == "pl-0cf0cf0cf0cf0cf0c" && aws_vpc_security_group_ingress_rule.load_balancer_from_cloudfront[0].from_port == 443 && aws_vpc_security_group_ingress_rule.load_balancer_from_cloudfront[0].cidr_ipv4 == null
    error_message = "In from CloudFront's origin-facing addresses on 443 only."
  }
  assert {
    condition     = aws_lb_listener.https[0].certificate_arn == var.certificate_id && aws_lb_listener.https[0].ssl_policy == "ELBSecurityPolicy-TLS13-1-2-2021-06" && aws_lb_listener.https[0].protocol == "HTTPS"
    error_message = "HTTPS with the origin host's certificate, TLS 1.2 or later."
  }
  assert {
    condition     = kubernetes_manifest.target_group_binding[0].manifest.spec.targetGroupARN == aws_lb_target_group.this[0].arn && kubernetes_manifest.target_group_binding[0].manifest.spec.serviceRef.port == 8080 && aws_lb_target_group.this[0].tags["eks:eks-cluster-name"] == "nexgile-staging"
    error_message = "Auto Mode registers the service's ready pods in the target group."
  }
  assert {
    condition     = aws_vpc_security_group_ingress_rule.from_load_balancer[0].referenced_security_group_id == "sg-0bbbbbbbbbbbbbbbb" && aws_vpc_security_group_ingress_rule.from_load_balancer[0].from_port == 8080
    error_message = "The hosts admit the load balancer on the public listener."
  }
}

run "the_internal_listener_is_reached_only_from_internal_allowed_subnets" {
  command = plan

  assert {
    condition     = toset(keys(aws_vpc_security_group_ingress_rule.internal)) == toset(["0", "1"]) && alltrue([for r in aws_vpc_security_group_ingress_rule.internal : r.from_port == 8081 && r.cidr_ipv4 == "10.20.32.0/20"])
    error_message = "The internal port from internal_allowed_subnet_ids' ranges only."
  }
  assert {
    condition     = kubernetes_network_policy_v1.this.spec[0].policy_types == tolist(["Ingress"]) && kubernetes_network_policy_v1.this.spec[0].ingress[0].ports[0].port == "8080" && kubernetes_network_policy_v1.this.spec[0].ingress[1].ports[0].port == "8081"
    error_message = "The NetworkPolicy admits the public listener and, apart, the internal one."
  }
  assert {
    condition     = alltrue([for i in kubernetes_network_policy_v1.this.spec[0].ingress : alltrue([for f in i.from : length(f.ip_block) == 0 || !contains(["0.0.0.0/0", "::/0"], f.ip_block[0].cidr)])])
    error_message = "No open range reaches either listener."
  }
  assert {
    condition = (
      length(kubernetes_network_policy_v1.this.spec[0].ingress) == 3 &&
      kubernetes_network_policy_v1.this.spec[0].ingress[2].ports[0].port == "8081" &&
      length(kubernetes_network_policy_v1.this.spec[0].ingress[2].from) == 1 &&
      kubernetes_network_policy_v1.this.spec[0].ingress[2].from[0].namespace_selector[0].match_labels == tomap({ "kubernetes.io/metadata.name" = "nexgile-observability" }) &&
      kubernetes_network_policy_v1.this.spec[0].ingress[2].from[0].pod_selector[0].match_labels == tomap({ "app.kubernetes.io/name" = "nexgile-otel-collector" })
    )
    error_message = "OPS-04's collector, and only its pods, reach the internal listener for /metrics."
  }
  assert {
    condition     = kubernetes_manifest.node_class.manifest.spec.networkPolicy == "DefaultAllow" && output.environment["PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES"] == "1"
    error_message = "The pod listens on its interfaces, and the NetworkPolicy keeps the internal listener private."
  }
}

run "out_to_postgres_the_cluster_and_the_internet_on_443_and_smtp" {
  command = plan

  assert {
    condition     = toset(keys(aws_vpc_security_group_egress_rule.internet)) == toset(["443", "587"]) && toset(keys(aws_vpc_security_group_egress_rule.to_database)) == toset(["0", "1"]) && aws_vpc_security_group_egress_rule.to_database["0"].from_port == 5432
    error_message = "HTTPS and SMTP through the NAT, PostgreSQL in the private subnets."
  }
  assert {
    condition     = toset(keys(aws_vpc_security_group_egress_rule.to_cluster)) == toset(["api", "dns_udp", "dns_tcp"]) && aws_vpc_security_group_egress_rule.to_cluster["api"].referenced_security_group_id == "sg-0c1c1c1c1c1c1c1c1"
    error_message = "The Kubernetes API (OPS-11's runner provider) and the cluster's DNS."
  }
}

run "a_service_without_internet_or_database_reaches_neither" {
  command = plan
  variables {
    internet_egress = false
    database_access = false
  }

  assert {
    condition     = toset(keys(aws_vpc_security_group_egress_rule.internet)) == toset(["443"]) && length(aws_vpc_security_group_egress_rule.to_database) == 0
    error_message = "Only the hosts' own HTTPS (image pulls, AWS's endpoints), and no PostgreSQL."
  }
}

run "a_service_that_is_not_public_has_no_load_balancer_and_admits_its_callers" {
  command = plan
  variables {
    name             = "knowledge-extract"
    public           = false
    allowed_callers  = ["sg-0ccccccccccccccccc"]
    identity         = null
    origin_host_name = null
    certificate_id   = null
    internet_egress  = false
    database_access  = false
  }

  assert {
    condition     = length(aws_lb.this) == 0 && length(aws_security_group.load_balancer) == 0 && length(kubernetes_manifest.target_group_binding) == 0
    error_message = "No load balancer."
  }
  assert {
    condition     = aws_vpc_security_group_ingress_rule.from_callers["0"].referenced_security_group_id == "sg-0ccccccccccccccccc" && aws_vpc_security_group_egress_rule.callers_to_service["0"].security_group_id == "sg-0ccccccccccccccccc" && aws_vpc_security_group_egress_rule.callers_to_service["0"].from_port == 8080
    error_message = "Its callers' group, and only it, reaches the listener."
  }
  assert {
    condition     = kubernetes_namespace_v1.this.metadata[0].name == "nexgile-knowledge-extract" && kubernetes_manifest.node_pool.manifest.metadata.name == "nexgile-knowledge-extract"
    error_message = "A namespace and node pool of its own."
  }
}

run "production_keeps_its_load_balancer" {
  command = plan
  variables {
    env           = "production"
    cluster_id    = "nexgile-production"
    min_instances = 2
    identity      = { id = "arn:aws:iam::222222222222:role/nexgile-production-platform-api-storage" }
  }

  assert {
    condition     = aws_lb.this[0].enable_deletion_protection && kubernetes_deployment_v1.this.spec[0].replicas == "2"
    error_message = "Production's load balancer cannot be deleted, and it starts with two instances."
  }
}

run "a_customer_s_load_balancer_is_kept_too" {
  command = plan
  variables {
    env           = "custshop1"
    cluster_id    = "nexgile-custshop1"
    min_instances = 2
    identity      = { id = "arn:aws:iam::222222222222:role/nexgile-custshop1-platform-api-storage" }
  }

  assert {
    condition     = aws_lb.this[0].enable_deletion_protection && kubernetes_deployment_v1.this.spec[0].replicas == "2"
    error_message = "A customer's load balancer cannot be deleted, and it starts with two instances."
  }
}

run "an_identity_that_is_not_a_role_is_refused" {
  command = plan
  variables {
    identity = { id = "arn:aws:iam::111111111111:user/platform-api" }
  }
  expect_failures = [aws_security_group.service]
}

run "a_public_service_without_its_origin_host_is_refused_on_aws" {
  command = plan
  variables {
    origin_host_name = null
    certificate_id   = null
  }
  expect_failures = [aws_security_group.service]
}

run "a_cloudfront_certificate_is_refused_for_the_load_balancer" {
  command = plan
  variables {
    certificate_id = "arn:aws:acm:us-east-1:111111111111:certificate/33333333-3333-3333-3333-333333333333"
  }
  expect_failures = [aws_security_group.service]
}

run "a_tls_key_that_is_not_a_secrets_manager_entry_is_refused" {
  command = plan
  variables {
    internal_tls = { cert_ref = "arn:aws:secretsmanager:us-east-2:111111111111:secret:nexgile/staging/INTERNAL_TLS_CERT-MnOpQr", key_ref = "/etc/tls/key.pem" }
  }
  expect_failures = [aws_security_group.service]
}

run "a_secret_as_env_is_refused_on_aws" {
  command = plan
  variables {
    secret_refs = {
      DATABASE_URL = { ref = "arn:aws:secretsmanager:us-east-2:111111111111:secret:nexgile/staging/DATABASE_URL-AbCdEf", as = "env" }
    }
  }
  expect_failures = [aws_security_group.service]
}

run "a_caller_that_is_not_a_security_group_is_refused" {
  command = plan
  variables {
    public           = false
    allowed_callers  = ["arn:aws:iam::111111111111:role/platform-api"]
    origin_host_name = null
    certificate_id   = null
  }
  expect_failures = [aws_security_group.service]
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

run "outputs_after_apply" {
  command = apply

  assert {
    condition     = output.public_url == "https://api-origin.staging.example.com" && output.load_balancer.id == "arn:aws:elasticloadbalancing:us-east-2:111111111111:loadbalancer/app/nexgile-staging-platform-api/0123456789abcdef"
    error_message = "CloudFront reaches the internal load balancer by its ARN and the origin host's name."
  }
  assert {
    condition     = output.internal_address == "platform-api.nexgile-platform-api.svc.cluster.local:8081" && output.service_identity == "sg-0aaaaaaaaaaaaaaaa"
    error_message = "The internal listener's cluster address, and the hosts' security group for postgres, runner-hosts and other callers."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
