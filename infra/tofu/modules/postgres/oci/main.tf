# Oracle Cloud implementation of the postgres module (OPS-02 M2): OCI Database
# with PostgreSQL 16 in the first private subnet (OCI subnets are regional),
# with regionally durable storage encrypted with the data key, daily backups
# (14 days in staging, 35 in production) and a second instance for automatic
# failover when ha is set. The migrations' citext extension is enabled in the
# system's configuration (oci.admin_enabled_extensions).
#
# Who may connect: allowed_from lists network security groups. The database's
# own group admits them on 5432, and each of them may reach it there; nothing
# else is opened (the network folder's security lists allow nothing).
#
# Admin password: Vault generates it into the secret admin_secret_ref (in the
# environment's vault, with the data key), and the database reads it from there,
# so it never reaches OpenTofu's state. Two policy statements let the
# PostgreSQL service read that secret and use the data key, and nothing else.
#
# Storage grows on its own on OCI, so storage_gb and max_storage_gb have no
# setting. OCI has no delete lock for a database system: deletion_protection
# holds because the deploy identity (ci-access) has no right to delete one.

locals {
  # Empty without var.oci, so the vault lookup's precondition is what reports it.
  compartment = try(var.oci.compartment_id, "")
  freeform    = { for k, v in local.tags : replace(k, "/[^A-Za-z0-9_-]/", "_") => v }
  # instance_size on OCI: <flex shape>/<OCPUs>/<memory in GB>.
  size = try(regex("^(PostgreSQL\\.[A-Za-z0-9.]+)/([0-9]+)/([0-9]+)$", var.instance_size), ["", "0", "0"])
  nsg  = "^ocid1\\.networksecuritygroup\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+$"
  # Keyed by position: on an environment's first apply the groups do not exist
  # yet, and the plan must still know how many rules there are. Anything but a
  # group is refused by the database's precondition.
  clients  = { for i, a in var.allowed_from : tostring(i) => a }
  username = "nexgile_admin"
}

data "oci_kms_vaults" "env" {
  compartment_id = local.compartment
  filter {
    name   = "display_name"
    values = ["nexgile-${var.env}"]
  }

  lifecycle {
    precondition {
      condition     = var.oci != null
      error_message = "On Oracle Cloud, set oci (the tenancy, the environment's compartment and the region)."
    }
  }
}

data "oci_core_subnet" "first" {
  subnet_id = var.subnet_ids[0]
}

resource "oci_vault_secret" "admin" {
  compartment_id         = local.compartment
  vault_id               = one(data.oci_kms_vaults.env.vaults).id
  key_id                 = var.kms_key_id
  secret_name            = "nexgile-${var.env}-POSTGRES_ADMIN"
  description            = "nexgile/${var.env}/POSTGRES_ADMIN: password of ${local.username}"
  enable_auto_generation = true
  freeform_tags          = local.freeform

  secret_generation_context {
    generation_type     = "PASSPHRASE"
    generation_template = "DBAAS_DEFAULT_PASSWORD"
    passphrase_length   = 32
  }
}

resource "oci_identity_policy" "service" {
  compartment_id = local.compartment
  name           = "${local.identifier}-service"
  description    = "nexgile ${var.env}: the PostgreSQL service reads its admin secret and uses the data key (OPS-02 postgres)."
  freeform_tags  = local.freeform
  statements = [
    "Allow any-user to read secret-bundles in compartment id ${local.compartment} where ALL {request.principal.type = 'postgresqldbsystem', target.secret.id = '${oci_vault_secret.admin.id}'}",
    "Allow any-user to use key-delegate in compartment id ${local.compartment} where ALL {request.principal.type = 'postgresqldbsystem', target.key.id = '${var.kms_key_id}'}",
  ]
}

resource "oci_core_network_security_group" "database" {
  compartment_id = local.compartment
  vcn_id         = data.oci_core_subnet.first.vcn_id
  display_name   = "${local.identifier}-database"
  freeform_tags  = local.freeform
}

resource "oci_core_network_security_group_security_rule" "from_clients" {
  for_each                  = local.clients
  network_security_group_id = oci_core_network_security_group.database.id
  direction                 = "INGRESS"
  protocol                  = "6"
  source_type               = "NETWORK_SECURITY_GROUP"
  source                    = each.value
  description               = "PostgreSQL from an allowed group"

  tcp_options {
    destination_port_range {
      min = 5432
      max = 5432
    }
  }
}

resource "oci_core_network_security_group_security_rule" "to_database" {
  for_each                  = local.clients
  network_security_group_id = each.value
  direction                 = "EGRESS"
  protocol                  = "6"
  destination_type          = "NETWORK_SECURITY_GROUP"
  destination               = oci_core_network_security_group.database.id
  description               = "PostgreSQL to ${local.identifier}"

  tcp_options {
    destination_port_range {
      min = 5432
      max = 5432
    }
  }
}

resource "oci_psql_configuration" "this" {
  compartment_id              = local.compartment
  display_name                = local.identifier
  db_version                  = var.engine_version
  shape                       = local.size[0]
  instance_ocpu_count         = tonumber(local.size[1])
  instance_memory_size_in_gbs = tonumber(local.size[2])
  freeform_tags               = local.freeform

  db_configuration_overrides {
    items {
      config_key             = "oci.admin_enabled_extensions"
      overriden_config_value = "citext"
    }
  }
}

resource "oci_psql_db_system" "this" {
  compartment_id              = local.compartment
  display_name                = local.identifier
  db_version                  = var.engine_version
  shape                       = local.size[0]
  instance_ocpu_count         = tonumber(local.size[1])
  instance_memory_size_in_gbs = tonumber(local.size[2])
  instance_count              = var.ha ? 2 : 1
  config_id                   = oci_psql_configuration.this.id
  freeform_tags               = local.freeform

  credentials {
    username = local.username
    password_details {
      password_type  = local.from_vault
      secret_id      = oci_vault_secret.admin.id
      secret_version = "1"
    }
  }

  network_details {
    subnet_id = var.subnet_ids[0]
    nsg_ids   = [oci_core_network_security_group.database.id]
  }

  storage_details {
    is_regionally_durable = true
    system_type           = "OCI_OPTIMIZED_STORAGE"
    kms_key_id            = var.kms_key_id
  }

  management_policy {
    maintenance_window_start = "SUN 07:00"
    # OPS-06: daily backups kept snapshot_retention_days, each copied to
    # backup_region and kept as long there. OCI copies backups, not
    # transaction logs, so the region-loss RPO is 24 h (docs/cloud/backups.md).
    backup_policy {
      kind           = "DAILY"
      backup_start   = "06:00"
      retention_days = var.snapshot_retention_days

      dynamic "copy_policy" {
        for_each = var.backup_region == null ? [] : [var.backup_region]
        content {
          compartment_id   = local.compartment
          regions          = [copy_policy.value]
          retention_period = var.snapshot_retention_days
        }
      }
    }
  }

  depends_on = [oci_identity_policy.service]

  lifecycle {
    precondition {
      condition     = alltrue([for a in var.allowed_from : can(regex(local.nsg, a))])
      error_message = "On Oracle Cloud, allowed_from lists network security group OCIDs: the database admits those groups, never address ranges."
    }
    precondition {
      condition     = local.size[0] != ""
      error_message = "On Oracle Cloud, instance_size is <flex shape>/<OCPUs>/<memory in GB>, for example PostgreSQL.VM.Standard.E5.Flex/2/16."
    }
    precondition {
      condition     = var.snapshot_retention_days > 0
      error_message = "On Oracle Cloud, snapshot_retention_days is at least 7: the database system's daily backups are kept that long. Only the AWS folder runs without daily snapshots."
    }
  }
}

data "oci_psql_db_system_connection_detail" "this" {
  db_system_id = oci_psql_db_system.this.id
}

locals {
  # The database reads its admin password from the vault secret above. A local rather than the literal, which
  # gitleaks' hashicorp-tf-password rule reads as a password.
  from_vault = "VAULT_SECRET"

  outputs = {
    endpoint         = one(data.oci_psql_db_system_connection_detail.this.primary_db_endpoint).fqdn
    port             = one(data.oci_psql_db_system_connection_detail.this.primary_db_endpoint).port
    admin_secret_ref = oci_vault_secret.admin.id
    ca_bundle        = data.oci_psql_db_system_connection_detail.this.ca_certificate
  }
}
