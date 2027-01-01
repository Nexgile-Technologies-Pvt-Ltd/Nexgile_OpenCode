# Oracle Cloud implementation of the dns-tls module (OPS-02 M2): a public OCI
# DNS zone with DNSSEC in the environment's compartment, and the contract's
# records (all_records; TXT values quoted and split into strings of at most 255
# characters).
#
# OCI issues no public TLS certificates (its Certificates service issues from
# private CAs or holds imported ones), so certificate_names must stay empty on
# OCI until the way to get them is decided (asked on #416).

locals {
  # Empty without var.oci, so the zone's precondition is what reports it.
  compartment = try(var.oci.compartment_id, "")
  freeform    = { for k, v in local.tags : replace(k, "/[^A-Za-z0-9_-]/", "_") => v }
  rdata = { for r in local.all_records : "${r.name} ${r.type}" => [
    for v in r.values : r.type != "TXT" ? v : join(" ", [for i in range(0, length(v), 255) : "\"${substr(v, i, 255)}\""])
  ] }
}

resource "oci_dns_zone" "this" {
  compartment_id = local.compartment
  name           = var.zone_name
  zone_type      = "PRIMARY"
  scope          = "GLOBAL"
  dnssec_state   = "ENABLED"
  freeform_tags  = local.freeform

  lifecycle {
    precondition {
      condition     = var.oci != null
      error_message = "On Oracle Cloud, set oci (the tenancy, the environment's compartment and the region)."
    }
    precondition {
      condition     = length(var.certificate_names) == 0
      error_message = "OCI issues no public TLS certificates: certificate_names must be empty on Oracle Cloud until #416 decides how to get them."
    }
  }
}

resource "oci_dns_rrset" "this" {
  for_each        = { for r in local.all_records : "${r.name} ${r.type}" => r }
  zone_name_or_id = oci_dns_zone.this.id
  domain          = each.value.name == "@" ? var.zone_name : "${each.value.name}.${var.zone_name}"
  rtype           = each.value.type

  dynamic "items" {
    for_each = local.rdata[each.key]
    content {
      domain = each.value.name == "@" ? var.zone_name : "${each.value.name}.${var.zone_name}"
      rtype  = each.value.type
      rdata  = items.value
      ttl    = each.value.ttl
    }
  }
}

locals {
  outputs = {
    cdn_own_certificate_ids = {}
    zone_id                 = oci_dns_zone.this.id
    name_servers            = [for n in oci_dns_zone.this.nameservers : n.hostname]
    certificate_ids         = {}
  }
}
