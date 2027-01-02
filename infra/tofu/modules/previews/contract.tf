# Provider-neutral part of the previews module. Every provider implementation
# keeps this file byte for byte.

locals {
  # Every name below the domain, and nothing at the domain itself.
  host_pattern = "*.${var.domain}"

  # platform-api makes the address of each preview from this one
  # (PLATFORM_PREVIEWS_ADDRESS) and knows a preview by the host that the visitor
  # wrote. So the edge passes the host on as it came, with every header, and
  # keeps nothing: what an app answers is one person's.
  address = "https://${var.domain}"

  # How long the edge waits for an answer, in seconds. platform-api itself waits
  # two minutes for an app (docs/cloud/limits.md#preview-addresses).
  answer_within = 120

  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = "previews"
  })
}
