# Provider-neutral part of the access module (OPS-02 step 8): the people's
# roles besides the engineers' and break-glass (both made by hand, #580), and
# what each may start in the cluster. Every provider implementation keeps this
# file byte for byte.
#
# - Operator: starts one-off tasks of the platform-api image (OPS-13 and
#   OPS-16's `bun run admin`, OPS-10's launch status) and runs OPS-06's
#   restores into new instances. Never a secret's value, never IAM.
# - Read-only support: reads resources, logs and metrics. Never a secret's
#   value, never an object in a bucket.
# - Launch status (ci-access's role, OPS-10): starts only the launch-status
#   task.
# - Drift (ci-access's role, OPS-03): reads the objects OpenTofu keeps in the
#   cluster for the nightly drift plan, never a Secret, and starts nothing.
#
# A one-off task is a Kubernetes Job in the service's namespace that
# api-service's ValidatingAdmissionPolicy admits only as the service's own pod
# (image, identity, environment, secrets, host pool) with one of these
# commands; task_commands below is api-service's task_commands input.

locals {
  operator_group      = "nexgile:operators"
  support_group       = "nexgile:support"
  launch_status_group = "nexgile:launch-status"
  drift_group         = "nexgile:drift"

  # From the image's WORKDIR, apps/platform-api (infra/Dockerfile.api).
  admin_command         = ["bun", "src/admin/cli.ts"]
  launch_status_command = ["bun", "scripts/launch-status.ts"]

  task_commands = merge(
    length(var.operator_principals) > 0 ? {
      (local.operator_group) = [
        { command = local.admin_command, args = true },
        { command = local.launch_status_command, args = false },
      ]
    } : {},
    { (local.launch_status_group) = [{ command = local.launch_status_command, args = false }] },
  )

  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = "access"
  })
}
