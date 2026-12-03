# Provider-neutral part of the registry module. Every provider implementation
# keeps this file byte for byte.

locals {
  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = "registry"
  })
}
