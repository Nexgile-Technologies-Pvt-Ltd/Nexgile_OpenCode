# Contract tests of the runner-hosts module (OPS-11 M1): no cloud account needed.

variables {
  env          = "staging"
  cluster_id   = "nexgile-staging"
  subnet_ids   = ["stub-staging-runner-zone-a", "stub-staging-runner-zone-b"]
  subnet_cidrs = ["10.20.96.0/22", "10.20.100.0/22"]
  host_size    = "8-vcpu-32-gb"
  min_hosts    = 1
  max_hosts    = 4
  runtime = {
    isolation = "sandboxed-runtime"
  }
  kms_key_id         = "stub-staging-key-data"
  image_repository   = "registry.stub.invalid/nexgile-staging/cloud-runner"
  ingress_identities = ["stub-identity:staging:platform-api"]
  platform_internal = {
    address = "platform-api.staging.internal.stub.invalid"
    port    = 8081
  }
  egress = {
    nat_egress_ips = ["192.0.2.10", "192.0.2.11"]
  }
  denied_cidrs       = ["10.20.0.0/20", "10.20.16.0/20"]
  internal_dns_zones = ["staging.internal.stub.invalid"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "staging_runners_get_every_output" {
  command = plan

  assert {
    condition     = output.host_pool_id != "" && output.runner_identity != "" && output.volume_storage_class != ""
    error_message = "Every output of the contract must be present."
  }
  assert {
    condition     = output.runtime_class_name == "nexgile-runner" && output.runner_settings.isolation == "sandboxed-runtime"
    error_message = "Runners run on the sandboxed runtime class by default."
  }
  assert {
    condition     = jsonencode(output.egress_ips) == jsonencode(["192.0.2.10", "192.0.2.11"])
    error_message = "Runner traffic leaves through the NAT's fixed addresses."
  }
  assert {
    condition     = output.tags["nexgile:service"] == "runner-hosts" && output.tags["nexgile:env"] == "staging" && output.tags["nexgile:owner"] == "platform"
    error_message = "Every resource carries the nexgile: tags."
  }
}

run "a_runner_reaches_only_the_gateway_platform_api_internal_listener_and_collector" {
  command = plan
  variables {
    otlp_collector = { address = "otel.staging.internal.stub.invalid" }
  }

  assert {
    condition = jsonencode(output.network_rules.egress_allowed) == jsonencode([
      { to = "egress-gateway", port = 3128 },
      { to = "platform-api.staging.internal.stub.invalid", port = 8081 },
      { to = "otel.staging.internal.stub.invalid", port = 4318 },
    ])
    error_message = "The direct destinations are RUN-09's gateway, the internal listener and the collector's OTLP/HTTP port, nothing else."
  }
  assert {
    condition     = jsonencode(output.network_rules.ingress) == jsonencode([{ from_identities = ["stub-identity:staging:platform-api"], ports = [9100, 9101] }])
    error_message = "Only platform-api reaches a runner, on its RPC and health ports."
  }
  assert {
    condition     = output.network_rules.public_address == false
    error_message = "No runner has a public address."
  }
}

run "metadata_link_local_database_other_runners_and_smtp_are_always_denied" {
  command = plan

  assert {
    condition     = alltrue([for c in ["169.254.0.0/16", "fe80::/10", "10.20.0.0/20", "10.20.16.0/20", "10.20.96.0/22", "10.20.100.0/22"] : contains(output.network_rules.egress_denied_cidrs, c)])
    error_message = "Link-local, the private subnets (database, platform-api) and the runner subnets (other runners) are denied."
  }
  assert {
    condition     = jsonencode(output.network_rules.egress_denied_ports) == "[25]" && contains(output.network_rules.egress_denied_hosts, "metadata.google.internal")
    error_message = "SMTP port 25 and the metadata host names are denied."
  }
  assert {
    condition     = jsonencode(output.network_rules.dns_refused_zones) == jsonencode(["staging.internal.stub.invalid"])
    error_message = "The runners' resolver does not answer internal names."
  }
}

run "the_collector_is_left_out_until_ops_04_runs_one" {
  command = plan

  assert {
    condition     = length(output.network_rules.egress_allowed) == 2
    error_message = "Without a collector only the gateway and the internal listener are reachable."
  }
}

run "runner_settings_follow_run_09" {
  command = plan

  assert {
    condition = (
      output.runner_settings.user_id == 10001 &&
      output.runner_settings.read_only_root &&
      output.runner_settings.capabilities_dropped == ["ALL"] &&
      output.runner_settings.no_new_privileges &&
      !output.runner_settings.service_account_token &&
      !output.runner_settings.runtime_socket &&
      !output.runner_settings.cloud_credentials &&
      output.runner_settings.host_paths == [] &&
      output.runner_settings.user_namespaces &&
      output.runner_settings.image_must_be_digest
    )
    error_message = "Every runner is non-root, read-only, capability-free, without credentials or host paths, in its own user namespace, from a digest-pinned image."
  }
  assert {
    condition     = output.runner_settings.resource_limits["small"].cpus == 1 && output.runner_settings.resource_limits["small"].memory_mib == 2048 && output.runner_settings.resource_limits["small"].pids == 1024 && output.runner_settings.resource_limits["large"].disk_gib == 40
    error_message = "Limits come from PLT-07's resource classes."
  }
}

run "volumes_are_encrypted_and_bounded" {
  command = plan

  assert {
    condition     = output.volume_policy.encrypted_with == "stub-staging-key-data" && output.volume_policy.default_gb == 10 && output.volume_policy.max_gb == 50
    error_message = "Volumes are encrypted with the data key, 10 GB by default and 50 GB at most."
  }
  assert {
    condition     = jsonencode(output.volume_policy.snapshot_tags) == jsonencode(["nexgile:workspace-id", "nexgile:org-id", "nexgile:reason"])
    error_message = "Snapshots carry the workspace, organisation and reason tags (OPS-06, OPS-08)."
  }
}

run "production_with_two_zones_and_two_hosts_plans" {
  command = plan
  variables {
    env        = "production"
    subnet_ids = ["stub-production-runner-zone-a", "stub-production-runner-zone-b"]
    min_hosts  = 2
    max_hosts  = 20
    runtime    = { isolation = "microvm", runtime_class = "nexgile-microvm" }
  }

  assert {
    condition     = output.runtime_class_name == "nexgile-microvm" && output.runner_settings.autoscaling.min_hosts == 2
    error_message = "Production plans with a microVM class and two hosts."
  }
}

run "a_plain_container_is_refused" {
  command = plan
  variables {
    runtime = { isolation = "container" }
  }
  expect_failures = [var.runtime]
}

run "runners_without_user_namespaces_are_refused" {
  command = plan
  variables {
    runtime = { isolation = "sandboxed-runtime", user_namespaces = false }
  }
  expect_failures = [var.runtime]
}

run "a_microvm_runtime_may_leave_user_namespaces_to_its_guest_kernel" {
  command = plan
  variables {
    runtime = { isolation = "microvm", runtime_class = "isolated-sandbox", user_namespaces = false }
  }

  assert {
    condition     = !output.runner_settings.user_namespaces && output.runner_settings.isolation == "microvm" && output.runtime_class_name == "isolated-sandbox" && !output.runner_settings.shares_kernel_with_host
    error_message = "A microVM per pod (AWS's isolated-sandbox, which refuses hostUsers: false) runs runners without a host user namespace, each in its own guest kernel."
  }
}

run "a_guest_kernel_that_gives_no_user_namespace_takes_a_privileged_init_container" {
  command = plan
  variables {
    runtime = { isolation = "microvm", runtime_class = "isolated-sandbox", user_namespaces = false, guest_user_namespaces = true }
  }

  assert {
    condition     = output.runner_settings.guest_user_namespaces && !output.runner_settings.user_namespaces && output.runner_settings.isolation == "microvm"
    error_message = "A microVM class whose guest kernel gives an unprivileged process no user namespace (AWS's, #437) is named in the runner's settings: its pods carry a privileged init container."
  }
}

run "guest_user_namespaces_are_off_unless_asked_for" {
  command = plan
  variables {
    runtime = { isolation = "microvm", runtime_class = "isolated-sandbox", user_namespaces = false }
  }

  assert {
    condition     = !output.runner_settings.guest_user_namespaces
    error_message = "No runner pod carries a privileged init container unless runtime.guest_user_namespaces asks for it."
  }
}

run "guest_user_namespaces_on_a_shared_kernel_are_refused" {
  command = plan
  variables {
    runtime = { isolation = "sandboxed-runtime", guest_user_namespaces = true }
  }
  expect_failures = [var.runtime]
}

run "guest_user_namespaces_with_pod_user_namespaces_are_refused" {
  command = plan
  variables {
    runtime = { isolation = "microvm", runtime_class = "isolated-sandbox", user_namespaces = true, guest_user_namespaces = true }
  }
  expect_failures = [var.runtime]
}

run "runners_keep_to_their_namespace_and_node_pool" {
  command = plan

  assert {
    condition     = output.runner_settings.namespace == "nexgile-runners" && output.runner_settings.host_pool_label.key == "nexgile.com/host-pool" && output.runner_settings.host_pool_label.value == "runners"
    error_message = "Runner pods live in nexgile-runners and select, and tolerate, the runners' node pool."
  }
}

run "production_with_one_host_is_refused" {
  command = plan
  variables {
    env       = "production"
    min_hosts = 1
  }
  expect_failures = [var.min_hosts]
}

run "production_in_one_zone_is_refused" {
  command = plan
  variables {
    env        = "production"
    subnet_ids = ["stub-production-runner-zone-a"]
    min_hosts  = 2
  }
  expect_failures = [var.subnet_ids]
}

run "open_ingress_is_refused" {
  command = plan
  variables {
    ingress_identities = ["*"]
  }
  expect_failures = [var.ingress_identities]
}

run "a_volume_maximum_below_the_largest_class_is_refused" {
  command = plan
  variables {
    volume_max_gb = 30
  }
  expect_failures = [var.volume_max_gb]
}

run "a_default_volume_above_the_maximum_is_refused" {
  command = plan
  variables {
    volume_default_gb = 60
  }
  expect_failures = [var.volume_max_gb]
}

run "an_image_repository_with_a_tag_is_refused" {
  command = plan
  variables {
    image_repository = "registry.stub.invalid/nexgile-staging/cloud-runner:latest"
  }
  expect_failures = [var.image_repository]
}

run "a_platform_address_with_a_port_is_refused" {
  command = plan
  variables {
    platform_internal = { address = "platform-api.internal:8081", port = 8081 }
  }
  expect_failures = [var.platform_internal]
}

run "denying_everything_is_refused" {
  command = plan
  variables {
    denied_cidrs = ["0.0.0.0/0"]
  }
  expect_failures = [var.denied_cidrs]
}

run "a_missing_kms_key_is_refused" {
  command = plan
  variables {
    kms_key_id = " "
  }
  expect_failures = [var.kms_key_id]
}

run "a_missing_owner_tag_is_refused" {
  command = plan
  variables {
    tags = { "nexgile:cost-center" = "cloud" }
  }
  expect_failures = [var.tags]
}

run "a_resource_class_missing_is_refused" {
  command = plan
  variables {
    resource_classes = {
      small  = { cpus = 1, memory_mib = 2048, disk_gib = 10, pids = 1024 }
      medium = { cpus = 2, memory_mib = 4096, disk_gib = 20, pids = 2048 }
    }
  }
  expect_failures = [var.resource_classes]
}

run "a_negative_warm_pool_is_refused" {
  command = plan
  variables {
    warm_pool = -1
  }
  expect_failures = [var.warm_pool]
}

run "a_conformance_run_says_conformance" {
  command = plan
  variables {
    env = "confab12cd"
  }

  assert {
    condition     = local.conformance && local.tags["nexgile:env"] == "conformance"
    error_message = "An OPS-17 conformance run (env conf<run>) tags its resources nexgile:env = conformance."
  }
}

run "a_conformance_env_without_its_run_is_refused" {
  command = plan
  variables {
    env = "conf"
  }
  expect_failures = [var.env]
}

run "a_conformance_env_longer_than_production_is_refused" {
  command = plan
  variables {
    env = "conformance"
  }
  expect_failures = [var.env]
}
