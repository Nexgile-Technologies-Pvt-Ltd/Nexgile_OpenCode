# Oracle Cloud implementation of the kms module (OPS-02 M2): one virtual private
# vault per environment in its compartment, and one AES-256 HSM key per purpose,
# rotated automatically every 365 days (OCI rotates keys automatically only in a
# virtual private vault). Key names are the contract's aliases. OCI keeps a
# deleted key for 30 days, its default pending period, which is at least any
# deletion_window_days the contract allows.

locals {
  # Empty without var.oci, so the vault's precondition is what reports it.
  compartment = try(var.oci.compartment_id, "")
  freeform    = { for k, v in local.tags : replace(k, "/[^A-Za-z0-9_-]/", "_") => v }
}

resource "oci_kms_vault" "this" {
  compartment_id = local.compartment
  display_name   = "nexgile-${var.env}"
  vault_type     = "VIRTUAL_PRIVATE"
  freeform_tags  = local.freeform

  lifecycle {
    precondition {
      condition     = var.oci != null
      error_message = "On Oracle Cloud, set oci (the environment's compartment and region)."
    }
  }
}

resource "oci_kms_key" "this" {
  for_each                 = toset(var.purposes)
  compartment_id           = local.compartment
  display_name             = local.key_aliases[each.key]
  management_endpoint      = oci_kms_vault.this.management_endpoint
  protection_mode          = "HSM"
  is_auto_rotation_enabled = var.rotation_enabled
  freeform_tags            = merge(local.freeform, { "nexgile_purpose" = each.key })

  key_shape {
    algorithm = "AES"
    length    = 32
  }

  auto_key_rotation_details {
    rotation_interval_in_days = 365
  }
}

locals {
  outputs = {
    key_ids         = { for p in var.purposes : p => oci_kms_key.this[p].id }
    replica_key_ids = {}
  }
}

# OPS-06's copies of the keys in a replica_region come with this cloud's
# conformance account (#580 D); until then a replica_region is refused rather
# than ignored.
resource "terraform_data" "replica_region" {
  count = var.replica_region == null ? 0 : 1
  input = var.replica_region

  lifecycle {
    precondition {
      condition     = var.replica_region == null
      error_message = "replica_region is not supported on Oracle Cloud yet: copies of the keys in another region come with its conformance account (OPS-06, #580 D)."
    }
  }
}
