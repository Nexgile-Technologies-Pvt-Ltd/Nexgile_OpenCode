# AWS implementation of the kms module (OPS-02 M2): one customer-managed key per
# purpose, rotated every year, with a readable alias. The backups key is
# multi-Region, so OPS-06 can copy encrypted backups to the backup region with
# a replica of the same key.

resource "aws_kms_key" "this" {
  for_each                = toset(var.purposes)
  description             = "nexgile ${var.env}: ${each.key}"
  enable_key_rotation     = var.rotation_enabled
  rotation_period_in_days = 365
  deletion_window_in_days = var.deletion_window_days
  multi_region            = each.key == "backups"
  tags                    = merge(local.tags, { Name = local.key_aliases[each.key], "nexgile:purpose" = each.key })
}

resource "aws_kms_alias" "this" {
  for_each      = toset(var.purposes)
  name          = "alias/${local.key_aliases[each.key]}"
  target_key_id = aws_kms_key.this[each.key].key_id
}

locals {
  outputs = {
    # ARNs: every AWS service that encrypts with a key accepts its ARN.
    key_ids = { for p in var.purposes : p => aws_kms_key.this[p].arn }
  }
}
