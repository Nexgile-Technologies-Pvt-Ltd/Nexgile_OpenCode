# Tests of the Google Cloud postgres folder (OPS-02 M2) on a mocked provider.

mock_provider "google" {
  mock_data "google_client_config" {
    defaults = {
      region  = "us-central1"
      project = "nexgile-staging"
    }
  }
  mock_data "google_project" {
    defaults = {
      number = "123456789012"
    }
  }
  mock_data "google_compute_subnetwork" {
    defaults = {
      network = "projects/nexgile-staging/global/networks/nexgile-staging"
    }
  }
  mock_resource "google_sql_database_instance" {
    defaults = {
      private_ip_address = "10.30.0.5"
      server_ca_cert     = [{ cert = "CERTIFICATE (public CA, not a secret)", common_name = "C=US", create_time = "", expiration_time = "", sha1_fingerprint = "" }]
    }
  }
  mock_resource "google_secret_manager_secret" {
    defaults = {
      id = "projects/nexgile-staging/secrets/nexgile-staging-POSTGRES_ADMIN"
    }
  }
}

variables {
  env           = "staging"
  instance_size = "db-custom-2-8192"
  storage_gb    = 50
  kms_key_id    = "projects/nexgile-staging/locations/us-central1/keyRings/nexgile-staging/cryptoKeys/nexgile-staging-data"
  subnet_ids    = ["projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-private-us-central1-a", "projects/nexgile-staging/regions/us-central1/subnetworks/nexgile-staging-private-us-central1-b"]
  allowed_from  = ["serviceAccount:nexgile-staging-api@nexgile-staging.iam.gserviceaccount.com"]
  backup_region = "us-east1"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "private_encrypted_and_recoverable" {
  command = plan
  assert {
    condition     = google_sql_database_instance.this.database_version == "POSTGRES_16" && google_sql_database_instance.this.encryption_key_name == var.kms_key_id
    error_message = "PostgreSQL 16 with the data key."
  }
  assert {
    condition     = !google_sql_database_instance.this.settings[0].ip_configuration[0].ipv4_enabled && google_sql_database_instance.this.settings[0].ip_configuration[0].ssl_mode == "ENCRYPTED_ONLY"
    error_message = "No public address; encrypted connections only."
  }
  assert {
    condition     = google_sql_database_instance.this.settings[0].backup_configuration[0].point_in_time_recovery_enabled && google_sql_database_instance.this.deletion_protection
    error_message = "Point-in-time recovery and deletion protection."
  }
  assert {
    condition     = google_sql_database_instance.this.settings[0].availability_type == "ZONAL"
    error_message = "Staging runs one zone unless ha is set."
  }
}

run "only_the_allowed_identities_are_clients" {
  command = plan
  assert {
    condition     = length(google_project_iam_member.clients) == 1 && google_project_iam_member.clients["0"].role == "roles/cloudsql.client" && google_project_iam_member.clients["0"].member == "serviceAccount:nexgile-staging-api@nexgile-staging.iam.gserviceaccount.com"
    error_message = "Each allowed identity gets cloudsql.client, and nothing else is granted."
  }
}

run "an_address_range_is_refused" {
  command = plan
  variables {
    allowed_from = ["10.20.0.0/16"]
  }
  expect_failures = [google_sql_database_instance.this]
}

run "production_has_a_regional_standby" {
  command = plan
  variables {
    env = "production"
    ha  = true
  }
  assert {
    condition     = google_sql_database_instance.this.settings[0].availability_type == "REGIONAL" && google_sql_database_instance.this.settings[0].backup_configuration[0].backup_retention_settings[0].retained_backups == 35
    error_message = "Production: a regional standby and 35 backups."
  }
}

run "outputs_after_apply" {
  command = apply
  assert {
    condition     = output.endpoint == "10.30.0.5" && output.port == 5432 && startswith(output.admin_secret_ref, "projects/")
    error_message = "The private address, the port and the admin secret's name (never its value)."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}

# OPS-06 step 3 (docs/cloud/backups.md)
run "backups_kept_35_days_and_a_replica_in_the_backup_region" {
  command = plan

  assert {
    condition     = one(one(google_sql_database_instance.this.settings).backup_configuration).transaction_log_retention_days == 7 && one(one(one(google_sql_database_instance.this.settings).backup_configuration).backup_retention_settings).retained_backups == 35
    error_message = "Seven days of transaction logs (the edition's most; 14 asked) and 35 daily backups."
  }
  assert {
    condition     = google_sql_database_instance.copy[0].region == "us-east1" && google_kms_key_ring.backup_copies[0].location == "us-east1" && one(one(google_sql_database_instance.copy[0].settings).ip_configuration).ipv4_enabled == false
    error_message = "A private replica in the backup region, encrypted with a key there."
  }
}

run "the_backup_region_must_be_another_region" {
  command = plan
  variables {
    backup_region = "us-central1"
  }
  expect_failures = [google_sql_database_instance.copy]
}

# Only the AWS folder takes snapshot_retention_days = 0 (staging without
# backups, Aryan 2026-12-16): Google Cloud keeps its daily backups.
run "daily_snapshots_cannot_be_turned_off_here" {
  command = plan
  variables {
    backup_region           = null
    snapshot_retention_days = 0
  }
  expect_failures = [google_sql_database_instance.this]
}
