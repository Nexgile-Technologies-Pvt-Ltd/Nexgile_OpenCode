# Provider-neutral part of the mail module. Every provider implementation keeps
# this file byte for byte.

locals {
  # The domain's name inside the zone: "@" is the zone itself.
  name = var.domain == var.zone_name ? "@" : trimsuffix(var.domain, ".${var.zone_name}")
  # A record beside it, such as _dmarc.
  below = { for part in ["_dmarc", "bounce"] : part => local.name == "@" ? part : "${part}.${local.name}" }

  dmarc = join("; ", concat(["v=DMARC1", "p=${var.dmarc_policy}"], var.reports_to == null ? [] : ["rua=mailto:${var.reports_to}"]))

  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = "mail"
  })
}
