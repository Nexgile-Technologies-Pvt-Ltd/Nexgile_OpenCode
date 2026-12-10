# Provider-neutral part of the scheduled-job module. Every provider
# implementation keeps this file byte for byte.

locals {
  identifier = "nexgile-${var.env}-${var.name}"

  # The 5-field cron of var.schedule, split for providers whose cron has 6
  # fields (AWS EventBridge: minute hour day-of-month month day-of-week year,
  # where one of the two days must be ?).
  cron = var.schedule == null ? null : split(" ", var.schedule)

  tags = merge(var.tags, {
    "nexgile:env"     = var.env
    "nexgile:service" = "scheduled-job"
    "nexgile:job"     = var.name
  })
}
