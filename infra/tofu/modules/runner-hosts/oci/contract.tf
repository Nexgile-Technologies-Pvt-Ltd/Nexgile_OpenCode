# Provider-neutral part of the runner-hosts module (OPS-11 steps 3 to 5): the
# network rules every provider implementation enforces, the runner settings
# and the volume policy. Every provider implementation keeps this file byte for
# byte and renders these values in its own resources (for Kubernetes: a
# NetworkPolicy, a RuntimeClass and RUN-09's pod-security.yaml fields).

locals {
  # An OPS-17 conformance run (env conf<run>) is applied, tested and destroyed
  # by a workflow: its resources say conformance.
  conformance = can(regex("^conf[a-z0-9]{1,6}$", var.env))

  # Refused for every runner whatever else is configured (OPS-11 step 5).
  always_denied_cidrs = ["169.254.0.0/16", "fe80::/10"]
  denied_ports        = [25]

  network_rules = {
    # Only platform-api reaches a runner, on its RPC and health ports. No
    # runner has a public address.
    ingress = [{
      from_identities = var.ingress_identities
      ports           = [var.rpc_port, var.health_port]
    }]
    # The only destinations a runner reaches directly; everything else leaves
    # through RUN-09's egress gateway and the NAT's fixed addresses.
    egress_allowed = concat(
      [{ to = "egress-gateway", port = var.egress.gateway_port }],
      [{ to = var.platform_internal.address, port = var.platform_internal.port }],
      var.otlp_collector == null ? [] : [{ to = var.otlp_collector.address, port = var.otlp_collector.port }],
    )
    # Refused even through the gateway (RUN-09's allow-list can narrow this,
    # never widen it). Other runners' addresses are the runner subnets.
    egress_denied_cidrs = distinct(concat(local.always_denied_cidrs, var.denied_cidrs, var.subnet_cidrs))
    egress_denied_hosts = var.metadata_hosts
    egress_denied_ports = local.denied_ports
    # A runner has no resolver at all, so these zones, like every other name,
    # never answer it (Kubernetes: dnsPolicy None and host entries for the
    # gateway, platform-api's internal listener and the collector only, set by
    # platform-api's kubernetes-host.ts; no DNS in the NetworkPolicy).
    dns_refused_zones = var.internal_dns_zones
    public_address    = false
  }

  # What every runner gets, whatever the provider (RUN-09's profile.json, OPS-11
  # step 3). Limits come from the resource class, never from the request.
  runner_settings = {
    user_id               = 10001
    run_as_non_root       = true
    read_only_root        = true
    writable_paths        = ["/data", "/tmp", "/run/nexgile"]
    host_paths            = []
    runtime_socket        = false
    service_account_token = false
    cloud_credentials     = false
    capabilities_dropped  = ["ALL"]
    no_new_privileges     = true
    user_namespaces       = var.runtime.user_namespaces
    guest_user_namespaces = var.runtime.guest_user_namespaces
    isolation             = var.runtime.isolation
    runtime_class         = var.runtime.runtime_class
    bootstrap_mount       = "/run/nexgile-bootstrap"
    image_repository      = var.image_repository
    image_must_be_digest  = true
    resource_limits       = { for name, c in var.resource_classes : name => merge(c, { ephemeral_gib = 1 }) }
    requests_equal_limits = true
    swap                  = false
    # The class's pids: the runner caps its commands with RLIMIT_NPROC below
    # it (NEXGILE_PIDS_LIMIT, set by platform-api's kubernetes-host.ts), which
    # counts per pod (a user namespace or a microVM of its own); a node's
    # podPidsLimit, where the cloud sets one, bounds the whole pod.
    pids_limit_per_runner = true
    ports                 = { rpc = var.rpc_port, health = var.health_port }
    namespace             = var.namespace
    # Runner pods select the runners' node pool and tolerate its taint, so
    # they share hosts with no other workload, and nothing else lands there.
    host_pool_label         = { key = "nexgile.com/host-pool", value = "runners" }
    warm_pool               = var.warm_pool
    autoscaling             = { min_hosts = var.min_hosts, max_hosts = var.max_hosts, scale_in_only_empty = true }
    one_runner_per_sandbox  = true
    shares_kernel_with_host = false
  }

  volume_policy = {
    default_gb       = var.volume_default_gb
    max_gb           = var.volume_max_gb
    encrypted_with   = var.kms_key_id
    one_per_ws       = true
    mount_path       = "/data"
    snapshot_tags    = ["nexgile:workspace-id", "nexgile:org-id", "nexgile:reason"]
    delete_confirmed = true
  }

  tags = merge(var.tags, {
    "nexgile:env"     = local.conformance ? "conformance" : var.env
    "nexgile:service" = "runner-hosts"
  })
}
