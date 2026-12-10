# Provider-neutral part of the dns-tls module: the records an implementation
# creates, including the email sending records. Every provider implementation
# keeps this file byte for byte.

locals {
  email_records = var.email == null ? [] : concat(
    [{
      name   = var.email.domain == var.zone_name ? "@" : trimsuffix(var.email.domain, ".${var.zone_name}")
      type   = "TXT"
      ttl    = 300
      values = [var.email.spf]
    }],
    [for d in var.email.dkim : {
      name   = var.email.domain == var.zone_name ? "${d.selector}._domainkey" : "${d.selector}._domainkey.${trimsuffix(var.email.domain, ".${var.zone_name}")}"
      type   = "TXT"
      ttl    = 300
      values = [d.value]
    }],
    [{
      name   = var.email.domain == var.zone_name ? "_dmarc" : "_dmarc.${trimsuffix(var.email.domain, ".${var.zone_name}")}"
      type   = "TXT"
      ttl    = 300
      values = [var.email.dmarc_rua == null ? "v=DMARC1; p=${var.email.dmarc_policy}" : "v=DMARC1; p=${var.email.dmarc_policy}; rua=mailto:${var.email.dmarc_rua}"]
    }],
  )

  all_records = concat(var.records, local.email_records)

  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = "dns-tls"
  })
}
