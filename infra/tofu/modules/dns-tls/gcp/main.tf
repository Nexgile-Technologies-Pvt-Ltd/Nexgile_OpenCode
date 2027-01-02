# Google Cloud implementation of the dns-tls module (OPS-02 M2): a public Cloud
# DNS zone with DNSSEC, the contract's records (all_records; TXT values quoted and
# split into strings of at most 255 characters), and Certificate Manager
# certificates validated by DNS authorization records in the same zone.

locals {
  zone_resource = "nexgile-${var.env}-${replace(var.zone_name, ".", "-")}"
  labels        = { for k, v in local.tags : replace(lower(k), "/[^a-z0-9_-]/", "_") => replace(lower(v), "/[^a-z0-9_-]/", "_") }
  quoted = { for r in local.all_records : "${r.name} ${r.type}" => [
    for v in r.values : r.type != "TXT" ? v : join(" ", [for i in range(0, length(v), 255) : "\"${substr(v, i, 255)}\""])
  ] }
}

resource "google_dns_managed_zone" "this" {
  name          = substr(local.zone_resource, 0, 63)
  dns_name      = "${var.zone_name}."
  description   = "nexgile ${var.env}"
  visibility    = "public"
  force_destroy = false
  labels        = local.labels
  dnssec_config {
    state = "on"
  }
}

resource "google_dns_record_set" "this" {
  for_each     = { for r in local.all_records : "${r.name} ${r.type}" => r }
  managed_zone = google_dns_managed_zone.this.name
  name         = each.value.name == "@" ? "${var.zone_name}." : "${each.value.name}.${var.zone_name}."
  type         = each.value.type
  ttl          = each.value.ttl
  rrdatas      = local.quoted[each.key]
}

resource "google_certificate_manager_dns_authorization" "this" {
  for_each = toset(var.certificate_names)
  name     = "nexgile-${var.env}-${replace(each.key, ".", "-")}"
  domain   = each.key
  labels   = local.labels
}

resource "google_dns_record_set" "authorization" {
  for_each     = toset(var.certificate_names)
  managed_zone = google_dns_managed_zone.this.name
  name         = google_certificate_manager_dns_authorization.this[each.key].dns_resource_record[0].name
  type         = google_certificate_manager_dns_authorization.this[each.key].dns_resource_record[0].type
  ttl          = 300
  rrdatas      = [google_certificate_manager_dns_authorization.this[each.key].dns_resource_record[0].data]
}

resource "google_certificate_manager_certificate" "this" {
  for_each = toset(var.certificate_names)
  name     = "nexgile-${var.env}-${replace(each.key, ".", "-")}"
  labels   = local.labels
  managed {
    domains            = [each.key]
    dns_authorizations = [google_certificate_manager_dns_authorization.this[each.key].id]
  }
}

locals {
  outputs = {
    cdn_own_certificate_ids = {}
    zone_id                 = google_dns_managed_zone.this.id
    name_servers            = google_dns_managed_zone.this.name_servers
    certificate_ids         = { for n in var.certificate_names : n => google_certificate_manager_certificate.this[n].id }
  }
}
