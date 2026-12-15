# Tests of envs/dr (OPS-06 steps 4 and 10) with terraform.tfvars on a mocked
# AWS provider: no account. Run with `tofu init -backend=false` first. The
# account id terraform.tfvars leaves null (Aryan's, #580 A) is set here.

mock_provider "aws" {
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::444444444444:role/nexgile-dr-drill-cleanup"
    }
  }
  mock_resource "aws_iam_openid_connect_provider" {
    defaults = {
      arn = "arn:aws:iam::444444444444:oidc-provider/token.actions.githubusercontent.com"
    }
  }
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "444444444444"
    }
  }
  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }
  mock_data "aws_region" {
    defaults = {
      region = "us-west-2"
    }
  }
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }
}

variables {
  account_id = "444444444444"
}

run "only_the_cleanup_workflow_takes_the_role" {
  command = plan

  assert {
    condition     = aws_iam_openid_connect_provider.github.url == "https://token.actions.githubusercontent.com" && aws_iam_openid_connect_provider.github.client_id_list == toset(["sts.amazonaws.com"])
    error_message = "GitHub Actions signs in through OIDC; no key is stored."
  }
  assert {
    condition     = anytrue([for c in data.aws_iam_policy_document.cleanup_trust.statement[0].condition : c.variable == "token.actions.githubusercontent.com:sub" && c.test == "StringEquals" && toset(c.values) == toset(["repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:dr-cleanup"])])
    error_message = "The role trusts exactly the dr-cleanup environment of this repository, with no wildcard."
  }
  assert {
    condition     = anytrue([for c in data.aws_iam_policy_document.cleanup_trust.statement[0].condition : c.variable == "token.actions.githubusercontent.com:aud" && toset(c.values) == toset(["sts.amazonaws.com"])])
    error_message = "The token must be meant for AWS STS."
  }
  assert {
    condition     = data.aws_iam_policy_document.cleanup_trust.statement[0].actions == toset(["sts:AssumeRoleWithWebIdentity"]) && length(data.aws_iam_policy_document.cleanup_trust.statement) == 1
    error_message = "The trust policy has one statement: the workflow's web identity."
  }
  assert {
    condition     = aws_iam_role.cleanup.name == "nexgile-dr-drill-cleanup" && aws_iam_role.cleanup.max_session_duration == 3600
    error_message = "The clean-up role is nexgile-dr-drill-cleanup, with one-hour sessions."
  }
  assert {
    condition     = aws_iam_role.cleanup.tags["nexgile:env"] == "dr" && aws_iam_role.cleanup.tags["nexgile:owner"] == "platform" && aws_iam_role.cleanup.tags["nexgile:cost-center"] == "ops"
    error_message = "Every resource carries the environment's and the owner's tags."
  }
}

run "it_deletes_only_what_is_tagged_as_a_drill" {
  command = plan

  assert {
    condition     = toset([for s in data.aws_iam_policy_document.cleanup.statement : s.sid if s.effect == "Allow"]) == toset(["SeeTheDrills", "DeleteOnlyADrillInstance", "DeleteOnlyADrillSnapshot"])
    error_message = "The role is allowed three things: to list, and to delete a drill's instance or snapshot."
  }
  assert {
    condition     = alltrue([for s in data.aws_iam_policy_document.cleanup.statement : s.sid != "SeeTheDrills" || (s.actions == toset(["rds:DescribeDBInstances", "rds:DescribeDBSnapshots", "rds:ListTagsForResource"]) && s.resources == toset(["arn:aws:rds:us-west-2:444444444444:db:*", "arn:aws:rds:us-west-2:444444444444:snapshot:*"]))])
    error_message = "Listing reads only the DR account's instances and snapshots in its region."
  }
  assert {
    condition = anytrue([for s in data.aws_iam_policy_document.cleanup.statement : s.sid == "DeleteOnlyADrillInstance" && s.effect == "Allow" && s.actions == toset(["rds:DeleteDBInstance"]) && length(s.condition) == 1 && alltrue([
      for c in s.condition : c.test == "StringEquals" && c.variable == "rds:db-tag/nexgile:drill" && toset(c.values) == toset(["true"])
    ])])
    error_message = "An instance is deleted only when it carries nexgile:drill = true."
  }
  assert {
    condition = anytrue([for s in data.aws_iam_policy_document.cleanup.statement : s.sid == "DeleteOnlyADrillSnapshot" && s.effect == "Allow" && s.actions == toset(["rds:DeleteDBSnapshot"]) && length(s.condition) == 1 && alltrue([
      for c in s.condition : c.test == "StringEquals" && c.variable == "rds:snapshot-tag/nexgile:drill" && toset(c.values) == toset(["true"])
    ])])
    error_message = "A snapshot is deleted only when it carries nexgile:drill = true."
  }
  assert {
    condition     = alltrue(flatten([for s in data.aws_iam_policy_document.cleanup.statement : [for a in s.actions : !strcontains(a, "*")] if s.effect == "Allow"]))
    error_message = "No allowed action is a wildcard."
  }
  assert {
    condition = anytrue([for s in data.aws_iam_policy_document.cleanup.statement : s.effect == "Deny" && s.resources == toset(["*"]) && alltrue([
      for a in ["rds:AddTagsToResource", "rds:RemoveTagsFromResource", "rds:CreateDBInstance", "rds:RestoreDBInstanceToPointInTime", "rds:RestoreDBInstanceFromDBSnapshot", "rds:CopyDBSnapshot", "rds:ModifyDBSnapshotAttribute", "s3:GetObject", "secretsmanager:GetSecretValue", "kms:Decrypt", "iam:PassRole"] : contains(s.actions, a)
    ])])
    error_message = "The role is denied tagging (it cannot mark something as a drill), making or sharing a copy, and every read of a dump, a secret or a key."
  }
  assert {
    condition     = aws_iam_role_policy.cleanup.role == aws_iam_role.cleanup.id && aws_iam_role_policy.cleanup.name == "drill-cleanup"
    error_message = "The policy is the role's own."
  }
}

run "the_output_is_what_the_workflow_needs" {
  command = plan

  assert {
    condition     = output.cleanup.role_arn == "arn:aws:iam::444444444444:role/nexgile-dr-drill-cleanup" && output.cleanup.github_environment == "dr-cleanup" && output.cleanup.region == "us-west-2" && output.cleanup.max_age_hours == 24
    error_message = "The output gives the role, the environment, the region and the 24-hour limit."
  }
}

run "the_plan_stops_without_the_account" {
  command = plan

  variables {
    account_id = null
  }

  expect_failures = [var.account_id]
}

run "the_other_clouds_wait_on_580_d" {
  command = plan

  variables {
    cloud = "gcp"
  }

  expect_failures = [var.cloud]
}

run "a_copy_never_outlives_a_day" {
  command = plan

  variables {
    max_age_hours = 48
  }

  expect_failures = [var.max_age_hours]
}

run "the_trust_names_one_repository" {
  command = plan

  variables {
    repository = "Nexgile-Technologies-Pvt-Ltd/*"
  }

  expect_failures = [var.repository]
}
