# Provider-neutral part of the cluster module. Every provider implementation
# keeps this file byte for byte.

locals {
  # An OPS-17 conformance run (env conf<run>) is applied, tested and destroyed
  # by a workflow: its resources say conformance, and nothing blocks a destroy.
  conformance = can(regex("^conf[a-z0-9]{1,6}$", var.env))

  cluster_name = "nexgile-${var.env}"

  # The runners have a namespace of their own that only platform-api changes
  # (it creates and deletes runner pods, OPS-11); each api-service instance
  # has its own, which the deploy identity may change.
  namespaces = {
    runners  = "nexgile-runners"
    services = var.deployer_namespaces
  }

  tags = merge(var.tags, {
    "nexgile:env"     = local.conformance ? "conformance" : var.env
    "nexgile:service" = "cluster"
  })
}
