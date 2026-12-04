# Tests of envs/conformance-gcp (OPS-17 M2) on a mocked Google provider: no
# project. The workflow passes these variables; here they are fixtures.

mock_provider "google" {
  mock_data "google_client_config" {
    defaults = {
      region  = "us-central1"
      project = "nexgile-conformance"
    }
  }
  mock_data "google_project" {
    defaults = {
      number          = "123456789012"
      billing_account = "000000-AAAAAA-BBBBBB"
    }
  }
  mock_data "google_storage_project_service_account" {
    defaults = {
      email_address = "service-123456789012@gs-project-accounts.iam.gserviceaccount.com"
    }
  }
  mock_data "google_compute_subnetwork" {
    defaults = {
      network       = "projects/nexgile-conformance/global/networks/nexgile-confab12cd"
      ip_cidr_range = "10.40.0.0/20"
    }
  }
  mock_resource "google_compute_address" {
    defaults = {
      address   = "198.51.100.40"
      self_link = "https://www.googleapis.com/compute/v1/projects/nexgile-conformance/regions/us-central1/addresses/nat"
    }
  }
  mock_resource "google_kms_crypto_key" {
    defaults = {
      id = "projects/nexgile-conformance/locations/us-central1/keyRings/nexgile-confab12cd/cryptoKeys/nexgile-confab12cd-data"
    }
  }
  mock_resource "google_secret_manager_secret" {
    defaults = {
      id = "projects/nexgile-conformance/secrets/nexgile-confab12cd-DATABASE_URL"
    }
  }
  mock_resource "google_service_account" {
    defaults = {
      email = "nexgile-confab12cd-api-storage@nexgile-conformance.iam.gserviceaccount.com"
      name  = "projects/nexgile-conformance/serviceAccounts/nexgile-confab12cd-api-storage@nexgile-conformance.iam.gserviceaccount.com"
    }
  }
  mock_resource "google_sql_database_instance" {
    defaults = {
      private_ip_address = "10.40.0.5"
      server_ca_cert     = [{ cert = "CERTIFICATE (public CA, not a secret)", common_name = "C=US", create_time = "", expiration_time = "", sha1_fingerprint = "" }]
    }
  }
  mock_resource "google_container_cluster" {
    defaults = {
      endpoint           = "10.40.0.2"
      cluster_ipv4_cidr  = "10.4.0.0/17"
      services_ipv4_cidr = "10.8.0.0/22"
    }
  }
}

# The mock gives every instance the same id; the cluster and the database need
# two distinct private subnets, and the cluster two distinct runner subnets.
override_resource {
  target = module.network.google_compute_subnetwork.private[0]
  values = {
    id = "projects/nexgile-conformance/regions/us-central1/subnetworks/nexgile-confab12cd-private-us-central1-a"
  }
}

override_resource {
  target = module.network.google_compute_subnetwork.private[1]
  values = {
    id = "projects/nexgile-conformance/regions/us-central1/subnetworks/nexgile-confab12cd-private-us-central1-b"
  }
}

override_resource {
  target = module.network.google_compute_subnetwork.runner[0]
  values = {
    id = "projects/nexgile-conformance/regions/us-central1/subnetworks/nexgile-confab12cd-runner-us-central1-a"
  }
}

override_resource {
  target = module.network.google_compute_subnetwork.runner[1]
  values = {
    id = "projects/nexgile-conformance/regions/us-central1/subnetworks/nexgile-confab12cd-runner-us-central1-b"
  }
}

variables {
  run                = "ab12cd"
  expires_at         = "2026-12-04T09:00:00Z"
  project            = "nexgile-conformance"
  admin_identities   = ["serviceAccount:conformance@nexgile-conformance.iam.gserviceaccount.com"]
  monthly_budget_usd = 300
  alert_recipients   = ["ops@example.invalid"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "every_name_is_the_run_s_own" {
  command = plan

  assert {
    condition     = output.env == "confab12cd" && module.cluster.cluster_id == "nexgile-confab12cd"
    error_message = "env is conf<run>, and the cluster is nexgile-<env>."
  }
  assert {
    condition     = alltrue([for k, n in output.bucket_names : n == "nexgile-confab12cd-${k}"]) && toset(keys(output.bucket_names)) == toset(["objects", "exports", "backups"])
    error_message = "The run's buckets carry its env; the CDN's buckets join with the CDN."
  }
  assert {
    condition     = alltrue([for n, p in module.secrets.secret_paths : p == "nexgile/confab12cd/${n}"]) && length(module.secrets.secret_paths) == 10
    error_message = "The run's secrets are staging's names under its own path."
  }
}

run "every_resource_says_conformance_and_when_it_expires" {
  command = plan

  assert {
    condition = alltrue([for t in [module.kms.tags, module.network.tags, module.registry.tags, module.secrets.tags, module.object_storage.tags, module.postgres.tags, module.cluster.tags, module.budgets.tags] : (
      t["nexgile:env"] == "conformance" && t["nexgile:expires"] == "2026-12-04T09:00:00Z" && t["nexgile:owner"] == "platform"
    )])
    error_message = "Every module tags its resources nexgile:env = conformance and nexgile:expires, which the clean-up job reads."
  }
}

run "the_database_is_the_run_s_own_and_private" {
  command = plan

  assert {
    condition     = module.postgres.identifier == "nexgile-confab12cd-postgres" && !module.postgres.publicly_accessible
    error_message = "The run's database is its own and private."
  }
}

run "the_platform_identity_reads_its_secrets_and_the_database" {
  command = apply

  assert {
    condition     = output.platform_api_identity == "nexgile-confab12cd-api-storage@nexgile-conformance.iam.gserviceaccount.com"
    error_message = "platform-api runs as object-storage's service account."
  }
  assert {
    condition     = output.postgres.endpoint == "10.40.0.5" && output.postgres.publicly_accessible == false && output.cluster.api_endpoint != ""
    error_message = "The suites read the database's private address and the cluster's endpoint."
  }
}

run "the_workflow_s_own_address_is_accepted" {
  command = plan
  variables {
    api_allowed_cidrs = ["203.0.113.7/32"]
  }
}

run "a_range_wider_than_one_address_is_refused" {
  command = plan
  variables {
    api_allowed_cidrs = ["203.0.113.0/24"]
  }
  expect_failures = [var.api_allowed_cidrs]
}

run "another_cloud_is_refused" {
  command = plan
  variables {
    cloud = "aws"
  }
  expect_failures = [var.cloud]
}

run "a_run_that_is_not_lowercase_letters_and_digits_is_refused" {
  command = plan
  variables {
    run = "AB-12"
  }
  expect_failures = [var.run]
}

run "a_run_longer_than_six_characters_is_refused" {
  command = plan
  variables {
    run = "abc1234"
  }
  expect_failures = [var.run]
}

run "an_expiry_that_is_not_rfc_3339_utc_is_refused" {
  command = plan
  variables {
    expires_at = "2026-12-04 09:00"
  }
  expect_failures = [var.expires_at]
}
