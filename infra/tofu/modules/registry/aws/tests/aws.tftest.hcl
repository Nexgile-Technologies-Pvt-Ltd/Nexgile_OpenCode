# Tests of the AWS registry folder (OPS-02 M2) on a mocked provider: no account.

mock_provider "aws" {
  mock_resource "aws_ecr_repository" {
    defaults = {
      repository_url = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-staging/platform-api"
    }
  }
}

variables {
  env        = "staging"
  kms_key_id = "arn:aws:kms:us-east-2:111111111111:key/00000000-0000-0000-0000-000000000000"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "repositories_are_immutable_scanned_and_encrypted" {
  command = plan

  assert {
    condition     = toset(keys(aws_ecr_repository.this)) == toset(["platform-api", "cloud-runner"])
    error_message = "One repository per image."
  }
  assert {
    condition     = aws_ecr_repository.this["platform-api"].name == "nexgile-staging/platform-api"
    error_message = "Repositories are nexgile-<env>/<image>."
  }
  assert {
    condition     = alltrue([for r in aws_ecr_repository.this : r.image_tag_mutability == "IMMUTABLE" && r.image_scanning_configuration[0].scan_on_push && !r.force_delete])
    error_message = "Tags are immutable, every push is scanned, and a repository with images is never force-deleted."
  }
  assert {
    condition     = alltrue([for r in aws_ecr_repository.this : r.encryption_configuration[0].encryption_type == "KMS" && r.encryption_configuration[0].kms_key == var.kms_key_id])
    error_message = "Images are encrypted with the environment's key."
  }
  assert {
    condition     = jsondecode(aws_ecr_lifecycle_policy.this["platform-api"].policy).rules[0].selection.tagStatus == "untagged"
    error_message = "Only untagged layers expire."
  }
}

run "mutable_tags_are_refused" {
  command = plan
  variables {
    immutable_tags = false
  }
  expect_failures = [var.immutable_tags]
}

run "urls_come_from_the_repositories" {
  command = apply
  assert {
    condition     = length(output.repository_urls) == 2 && endswith(output.repository_urls["platform-api"], "nexgile-staging/platform-api")
    error_message = "repository_urls are the repositories' URLs."
  }
}

run "ids_known_only_after_apply_still_plan" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}

run "a_conformance_run_deletes_its_repositories_with_their_images" {
  command = plan
  variables {
    env = "confab12cd"
  }

  assert {
    condition     = alltrue([for r in aws_ecr_repository.this : r.force_delete && r.tags["nexgile:env"] == "conformance"])
    error_message = "An OPS-17 conformance run is destroyed with its images; nothing is left behind."
  }
}
