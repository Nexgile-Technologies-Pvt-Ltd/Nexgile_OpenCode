# Provider-neutral part of the kms module. Every provider implementation keeps
# this file byte for byte.

locals {
  key_aliases = { for p in var.purposes : p => "nexgile-${var.env}-${p}" }

  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = "kms"
  })
}
