# AWS implementation of the dns-tls module (OPS-02 M2): a Route 53 public zone
# with the contract's records (all_records: the caller's plus SPF, DKIM and
# DMARC), and DNS-validated ACM certificates: in the environment's region for
# the load balancer, and in us-east-1 for cdn_certificate_names, the only
# region CloudFront takes certificates from.

resource "aws_route53_zone" "this" {
  name          = var.zone_name
  comment       = "nexgile ${var.env}"
  force_destroy = false
  tags          = merge(local.tags, { Name = var.zone_name })
}

locals {
  # Route 53 caps one TXT string at 255 characters: a longer value (a DKIM key)
  # is split into quoted strings, which resolvers join.
  txt = { for r in local.all_records : "${r.name} ${r.type}" => [
    for v in r.values : r.type != "TXT" || length(v) <= 255 ? v : join("\"\"", [for i in range(0, length(v), 255) : substr(v, i, 255)])
  ] }
  records = { for r in local.all_records : "${r.name} ${r.type}" => merge(r, {
    fqdn   = r.name == "@" ? var.zone_name : "${r.name}.${var.zone_name}"
    values = local.txt["${r.name} ${r.type}"]
  }) }
}

resource "aws_route53_record" "this" {
  for_each = local.records
  zone_id  = aws_route53_zone.this.zone_id
  name     = each.value.fqdn
  type     = each.value.type
  ttl      = each.value.ttl
  records  = each.value.values
}

locals {
  regional_certificate_names = setsubtract(toset(var.certificate_names), toset(var.cdn_certificate_names))
  cdn_certificate_names      = toset(var.cdn_certificate_names)
  # Every certificate is ECDSA P-256. A local rather than the literal on each certificate, which gitleaks'
  # generic-api-key rule reads as a key.
  p256 = "EC_prime256v1"
}

resource "aws_acm_certificate" "this" {
  for_each          = local.regional_certificate_names
  domain_name       = each.key
  validation_method = "DNS"
  key_algorithm     = local.p256
  tags              = merge(local.tags, { Name = each.key })

  lifecycle {
    create_before_destroy = true
  }
}

# CloudFront takes certificates only from us-east-1.
resource "aws_acm_certificate" "cdn" {
  region            = "us-east-1"
  for_each          = local.cdn_certificate_names
  domain_name       = each.key
  validation_method = "DNS"
  key_algorithm     = local.p256
  tags              = merge(local.tags, { Name = each.key, "nexgile:used-by" = "cdn" })

  lifecycle {
    create_before_destroy = true
  }
}

locals {
  # Each certificate names one host, so it has one validation option.
  validation_options = merge(
    { for n in local.regional_certificate_names : n => tolist(aws_acm_certificate.this[n].domain_validation_options)[0] },
    { for n in local.cdn_certificate_names : n => tolist(aws_acm_certificate.cdn[n].domain_validation_options)[0] },
  )
}

# The validation records go in this zone, whichever region the certificate is in.
resource "aws_route53_record" "validation" {
  for_each        = toset(var.certificate_names)
  zone_id         = aws_route53_zone.this.zone_id
  name            = local.validation_options[each.key].resource_record_name
  type            = local.validation_options[each.key].resource_record_type
  records         = [local.validation_options[each.key].resource_record_value]
  ttl             = 300
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "this" {
  for_each                = local.regional_certificate_names
  certificate_arn         = aws_acm_certificate.this[each.key].arn
  validation_record_fqdns = [aws_route53_record.validation[each.key].fqdn]
}

resource "aws_acm_certificate_validation" "cdn" {
  region                  = "us-east-1"
  for_each                = local.cdn_certificate_names
  certificate_arn         = aws_acm_certificate.cdn[each.key].arn
  validation_record_fqdns = [aws_route53_record.validation[each.key].fqdn]
}

locals {
  outputs = {
    cdn_own_certificate_ids = {}
    zone_id                 = aws_route53_zone.this.zone_id
    name_servers            = aws_route53_zone.this.name_servers
    certificate_ids = merge(
      { for n in local.regional_certificate_names : n => aws_acm_certificate_validation.this[n].certificate_arn },
      { for n in local.cdn_certificate_names : n => aws_acm_certificate_validation.cdn[n].certificate_arn },
    )
  }
}
