# Contract tests of the cluster module (OPS-02 M2): no cloud account needed.

variables {
  env                 = "staging"
  kubernetes_version  = "1.37"
  subnet_ids          = ["subnet-a", "subnet-b"]
  kms_key_id          = "stub-key-staging-data"
  admin_identities    = ["break-glass"]
  deployer_identities = ["deploy"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "one_cluster_per_environment_with_its_namespaces" {
  command = plan

  assert {
    condition     = output.cluster_id == "nexgile-staging" && startswith(output.api_endpoint, "https://") && output.ca_certificate != ""
    error_message = "The cluster is nexgile-<env>, with an HTTPS API and its certificate authority."
  }
  assert {
    condition     = output.namespaces.runners == "nexgile-runners" && one(output.namespaces.services) == "nexgile-platform-api"
    error_message = "The runners' namespace, and one per api-service instance."
  }
  assert {
    condition     = output.tags["nexgile:service"] == "cluster" && output.tags["nexgile:env"] == "staging"
    error_message = "The module sets nexgile:env and nexgile:service."
  }
}

run "kubernetes_before_1_36_is_refused" {
  command = plan
  variables {
    kubernetes_version = "1.35"
  }
  expect_failures = [var.kubernetes_version]
}

run "a_patch_version_is_refused" {
  command = plan
  variables {
    kubernetes_version = "1.37.2"
  }
  expect_failures = [var.kubernetes_version]
}

run "one_zone_is_refused" {
  command = plan
  variables {
    subnet_ids = ["subnet-a"]
  }
  expect_failures = [var.subnet_ids]
}

run "a_cluster_without_an_admin_is_refused" {
  command = plan
  variables {
    admin_identities = []
  }
  expect_failures = [var.admin_identities]
}

run "the_deploy_identity_is_never_an_admin" {
  command = plan
  variables {
    deployer_identities = ["break-glass"]
  }
  expect_failures = [var.deployer_identities]
}

run "the_deploy_identity_never_changes_the_runners" {
  command = plan
  variables {
    deployer_namespaces = ["nexgile-platform-api", "nexgile-runners"]
  }
  expect_failures = [var.deployer_namespaces]
}

run "the_api_is_never_open_to_the_internet" {
  command = plan
  variables {
    api_allowed_cidrs = ["0.0.0.0/0"]
  }
  expect_failures = [var.api_allowed_cidrs]
}

run "an_engineer_address_may_reach_the_api" {
  command = plan
  variables {
    api_allowed_cidrs = ["203.0.113.7/32"]
  }

  assert {
    condition     = output.cluster_id == "nexgile-staging"
    error_message = "A narrow address range is allowed."
  }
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
