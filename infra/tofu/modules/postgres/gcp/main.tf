# Google Cloud implementation of the postgres module (OPS-02 M2): Cloud SQL for
# PostgreSQL 16 with a private address only (private services access on the
# environment's VPC), encrypted connections only, the data key (CMEK), point-in-
# time recovery, a regional standby when ha is set, and deletion protection.
#
# Who may connect: Cloud SQL's private address sits in a peered network that VPC
# firewall rules do not filter, so the identities in allowed_from (IAM members,
# serviceAccount:...) get roles/cloudsql.client and connect through the Cloud SQL
# connector with IAM; nothing else is granted (OPS-05 checks).
#
# Admin password: Cloud SQL does not manage one, so admin_secret_ref is an empty
# Secret Manager secret; the engineer sets the postgres user's password with
# gcloud and stores it there before running infra/db/bootstrap-roles.sql. No
# password reaches OpenTofu's state.

data "google_client_config" "current" {}
data "google_project" "current" {}

locals {
  region      = data.google_client_config.current.region
  subnet_name = element(split("/", var.subnet_ids[0]), length(split("/", var.subnet_ids[0])) - 1)
  labels      = { for k, v in local.tags : replace(lower(k), "/[^a-z0-9_-]/", "_") => replace(lower(v), "/[^a-z0-9_-]/", "_") }
}

data "google_compute_subnetwork" "first" {
  name   = local.subnet_name
  region = local.region
}

resource "google_compute_global_address" "private_services" {
  name          = "${local.identifier}-private-services"
  purpose       = "VPC_PEERING"
  address_type  = "INTERNAL"
  prefix_length = 20
  network       = data.google_compute_subnetwork.first.network
}

resource "google_service_networking_connection" "this" {
  network                 = data.google_compute_subnetwork.first.network
  service                 = "servicenetworking.googleapis.com"
  reserved_peering_ranges = [google_compute_global_address.private_services.name]
}

# Cloud SQL's service agent (service-<number>@gcp-sa-cloud-sql) must exist before
# an instance with a customer-managed key is created; the engineer creates it once
# per project (`gcloud beta services identity create --service=sqladmin.googleapis.com`,
# docs/cloud/infrastructure.md), and this grant lets it use the data key.
resource "google_kms_crypto_key_iam_member" "sql_agent" {
  crypto_key_id = var.kms_key_id
  role          = "roles/cloudkms.cryptoKeyEncrypterDecrypter"
  member        = "serviceAccount:service-${data.google_project.current.number}@gcp-sa-cloud-sql.iam.gserviceaccount.com"
}

resource "google_sql_database_instance" "this" {
  name                = local.identifier
  database_version    = "POSTGRES_${var.engine_version}"
  region              = local.region
  encryption_key_name = var.kms_key_id
  deletion_protection = var.deletion_protection

  settings {
    tier                        = var.instance_size
    availability_type           = var.ha ? "REGIONAL" : "ZONAL"
    disk_type                   = "PD_SSD"
    disk_size                   = var.storage_gb
    disk_autoresize             = var.max_storage_gb != null
    disk_autoresize_limit       = var.max_storage_gb == null ? 0 : var.max_storage_gb
    deletion_protection_enabled = var.deletion_protection
    user_labels                 = local.labels

    ip_configuration {
      ipv4_enabled                                  = local.publicly_accessible
      private_network                               = data.google_compute_subnetwork.first.network
      ssl_mode                                      = "ENCRYPTED_ONLY"
      enable_private_path_for_google_cloud_services = true
    }

    backup_configuration {
      enabled                        = true
      point_in_time_recovery_enabled = var.pitr_enabled
      start_time                     = "06:00"
      # OPS-06: pitr_retention_days of transaction logs, at most the 7 that
      # the Enterprise edition of the db-custom tiers keeps (docs/cloud/backups.md),
      # and a daily backup kept snapshot_retention_days.
      transaction_log_retention_days = min(var.pitr_retention_days, 7)
      backup_retention_settings {
        retained_backups = var.snapshot_retention_days
        retention_unit   = "COUNT"
      }
    }

    maintenance_window {
      day  = 7
      hour = 7
    }

    insights_config {
      query_insights_enabled = true
    }

    dynamic "database_flags" {
      for_each = {
        "cloudsql.iam_authentication" = "on"
        "log_checkpoints"             = "on"
        "log_connections"             = "on"
        "log_disconnections"          = "on"
        "log_lock_waits"              = "on"
        "log_temp_files"              = "0"
        "log_min_duration_statement"  = "-1"
        "log_min_messages"            = "error"
      }
      content {
        name  = database_flags.key
        value = database_flags.value
      }
    }
  }

  depends_on = [google_service_networking_connection.this, google_kms_crypto_key_iam_member.sql_agent]

  lifecycle {
    precondition {
      condition     = alltrue([for a in var.allowed_from : can(regex("^(serviceAccount|group|user):", a))])
      error_message = "On Google Cloud, allowed_from lists IAM members (serviceAccount:...): the database admits identities, never address ranges."
    }
    precondition {
      condition     = var.snapshot_retention_days > 0
      error_message = "On Google Cloud, snapshot_retention_days is at least 7: Cloud SQL's point-in-time recovery needs its daily backups. Only the AWS folder runs without daily snapshots."
    }
  }
}

resource "google_project_iam_member" "clients" {
  # Keyed by position: on an environment's first apply a member may not exist
  # yet, and the plan must still know how many grants there are. Anything but
  # an IAM member is refused by the instance's precondition, which fails the
  # plan; the placeholder only keeps the provider's own check of member from
  # failing first, with a less helpful message.
  for_each = { for i, a in var.allowed_from : tostring(i) => a }
  project  = data.google_client_config.current.project
  role     = "roles/cloudsql.client"
  member   = can(regex("^(serviceAccount|group|user):", each.value)) ? each.value : "serviceAccount:refused@nexgile.invalid"
}

resource "google_secret_manager_secret" "admin" {
  secret_id = "nexgile-${var.env}-POSTGRES_ADMIN"
  labels    = local.labels
  replication {
    user_managed {
      replicas {
        location = local.region
        customer_managed_encryption {
          kms_key_name = var.kms_key_id
        }
      }
    }
  }
}

# OPS-06 step 3: the copy in the backup region is a cross-region read replica
# (the owner's answers on #496, item 3), which follows the primary within
# seconds, so the region-loss RPO is well under the 1 h of docs/cloud/backups.md.
# It is encrypted with a key of its own in that region (a key never leaves its
# region), which Cloud SQL's service agent may use. Promoting it is the first
# step of region-failover.md.
resource "google_kms_key_ring" "backup_copies" {
  count    = var.backup_region == null ? 0 : 1
  name     = "${local.identifier}-copies"
  location = coalesce(var.backup_region, local.region)
}

resource "google_kms_crypto_key" "backup_copies" {
  count           = var.backup_region == null ? 0 : 1
  name            = "${local.identifier}-copies"
  key_ring        = google_kms_key_ring.backup_copies[0].id
  rotation_period = "7776000s"
  labels          = local.labels
}

resource "google_kms_crypto_key_iam_member" "backup_copies" {
  count         = var.backup_region == null ? 0 : 1
  crypto_key_id = google_kms_crypto_key.backup_copies[0].id
  role          = "roles/cloudkms.cryptoKeyEncrypterDecrypter"
  member        = "serviceAccount:service-${data.google_project.current.number}@gcp-sa-cloud-sql.iam.gserviceaccount.com"
}

resource "google_sql_database_instance" "copy" {
  count                = var.backup_region == null ? 0 : 1
  name                 = "${local.identifier}-copy"
  master_instance_name = google_sql_database_instance.this.name
  database_version     = "POSTGRES_${var.engine_version}"
  region               = coalesce(var.backup_region, local.region)
  encryption_key_name  = google_kms_crypto_key.backup_copies[0].id
  deletion_protection  = var.deletion_protection

  replica_configuration {
    failover_target = false
  }

  settings {
    tier                        = var.instance_size
    availability_type           = "ZONAL"
    disk_type                   = "PD_SSD"
    disk_size                   = var.storage_gb
    disk_autoresize             = var.max_storage_gb != null
    disk_autoresize_limit       = var.max_storage_gb == null ? 0 : var.max_storage_gb
    deletion_protection_enabled = var.deletion_protection
    user_labels                 = merge(local.labels, { nexgile_role = "backup-copy" })

    ip_configuration {
      ipv4_enabled                                  = local.publicly_accessible
      private_network                               = data.google_compute_subnetwork.first.network
      ssl_mode                                      = "ENCRYPTED_ONLY"
      enable_private_path_for_google_cloud_services = true
    }
  }

  depends_on = [google_kms_crypto_key_iam_member.backup_copies]

  lifecycle {
    precondition {
      condition     = var.backup_region != local.region
      error_message = "backup_region must be another region than the database's: a copy in the same region does not survive losing it."
    }
  }
}

locals {
  outputs = {
    endpoint         = google_sql_database_instance.this.private_ip_address
    port             = 5432
    admin_secret_ref = google_secret_manager_secret.admin.id
    # The server's CA certificate is public; the provider marks the block sensitive.
    ca_bundle = nonsensitive(google_sql_database_instance.this.server_ca_cert[0].cert)
  }
}
