# Oracle Cloud implementation of the secrets module (OPS-02 M2): one Vault
# secret per name in the environment's vault (nexgile-<env>, the kms module's),
# encrypted with kms_key_id's key. OCI has no empty secret, so each starts with
# the placeholder "unset" (not a value, so nothing secret reaches state); a
# person adds the real value as a new version, which OpenTofu leaves alone.
# Readers are dynamic groups (or <domain>/<group>) of workload identities; one
# policy lets each read its own secrets' bundles, by secret OCID, and nothing
# else is granted (OPS-05 checks).

locals {
  # Empty without var.oci, so the vault lookup's precondition is what reports it.
  compartment = try(var.oci.compartment_id, "")
  freeform    = { for k, v in local.tags : replace(k, "/[^A-Za-z0-9_-]/", "_") => v }
  reader      = "^[A-Za-z0-9_-]+(/[A-Za-z0-9_.-]+)?$"
  # Keyed by position: on an environment's first apply a reader may not exist
  # yet, and the plan must still know how many grants there are. A reader that
  # is not a group name is refused by the precondition below.
  grants = merge([for n, ids in var.readers : {
    for i, id in ids : "${n} ${i}" => { name = n, group = id }
  }]...)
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
      error_message = "On Oracle Cloud, set oci (the environment's compartment and region)."
    }
  }
}

resource "oci_vault_secret" "this" {
  for_each       = toset(var.names)
  compartment_id = local.compartment
  vault_id       = one(data.oci_kms_vaults.env.vaults).id
  key_id         = var.kms_key_id
  secret_name    = "nexgile-${var.env}-${each.key}"
  description    = local.secret_paths[each.key]
  freeform_tags  = local.freeform

  secret_content {
    content_type = "BASE64"
    content      = base64encode("unset")
    stage        = "CURRENT"
  }

  lifecycle {
    ignore_changes = [secret_content]
    precondition {
      condition     = alltrue(flatten([for n, ids in var.readers : [for id in ids : can(regex(local.reader, id))]]))
      error_message = "On Oracle Cloud, readers are dynamic groups, as <group> or <domain>/<group>."
    }
  }
}

resource "oci_identity_policy" "readers" {
  count          = length(local.grants) > 0 ? 1 : 0
  compartment_id = local.compartment
  name           = "nexgile-${var.env}-secret-readers"
  description    = "nexgile ${var.env}: each workload reads its own secrets (OPS-02 secrets)."
  freeform_tags  = local.freeform
  statements = [for k, g in local.grants :
    "Allow dynamic-group ${g.group} to read secret-bundles in compartment id ${local.compartment} where target.secret.id = '${oci_vault_secret.this[g.name].id}'"
  ]
}

locals {
  outputs = {
    secret_refs = { for n in var.names : n => oci_vault_secret.this[n].id }
  }
}

# OPS-06's copies of the secrets in another region come with this cloud's
# conformance account (#580 D); until then a replica is refused rather than
# ignored.
resource "terraform_data" "replica" {
  count = var.replica == null ? 0 : 1
  input = var.replica.region

  lifecycle {
    precondition {
      condition     = var.replica == null
      error_message = "replica is not supported on Oracle Cloud yet: copies of the secrets in another region come with its conformance account (OPS-06, #580 D)."
    }
  }
}
