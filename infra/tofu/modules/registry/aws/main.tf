# AWS implementation of the registry module (OPS-02 M2): one private ECR
# repository per image, immutable tags, scan on push, encrypted with the
# environment's data key. Untagged layers left by a failed push expire after
# 14 days; tagged images are never removed by a rule.

resource "aws_ecr_repository" "this" {
  for_each             = toset(var.repositories)
  name                 = "nexgile-${var.env}/${each.key}"
  image_tag_mutability = var.immutable_tags ? "IMMUTABLE" : "MUTABLE"
  force_delete         = local.conformance

  image_scanning_configuration {
    scan_on_push = var.scan_on_push
  }

  encryption_configuration {
    encryption_type = "KMS"
    kms_key         = var.kms_key_id
  }

  tags = merge(local.tags, { Name = "nexgile-${var.env}/${each.key}" })
}

resource "aws_ecr_lifecycle_policy" "this" {
  for_each   = toset(var.repositories)
  repository = aws_ecr_repository.this[each.key].name
  policy = jsonencode({
    rules = [{
      rulePriority = 1
      description  = "Expire untagged layers after 14 days"
      selection = {
        tagStatus   = "untagged"
        countType   = "sinceImagePushed"
        countUnit   = "days"
        countNumber = 14
      }
      action = { type = "expire" }
    }]
  })
}

locals {
  outputs = {
    repository_urls = { for r in var.repositories : r => aws_ecr_repository.this[r].repository_url }
  }
}
