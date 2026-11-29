# Provider-neutral part of the network module: the subnet plan and the tags.
# Every provider implementation keeps this file byte for byte.

locals {
  # Sixteen equal blocks of the range: private subnets in blocks 0 to 5, public
  # subnets in blocks 8 to 13, so the two never overlap and leave room to grow.
  private_subnet_cidrs = [for i, zone in var.zones : cidrsubnet(var.cidr, 4, i)]
  public_subnet_cidrs  = [for i, zone in var.zones : cidrsubnet(var.cidr, 4, i + 8)]

  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = "network"
  })
}
