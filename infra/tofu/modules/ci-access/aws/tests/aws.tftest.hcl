# Tests of the AWS ci-access folder (OPS-02 M4) on a mocked provider: no account.

mock_provider "aws" {
  mock_resource "aws_iam_openid_connect_provider" {
    defaults = {
      arn = "arn:aws:iam::111111111111:oidc-provider/token.actions.githubusercontent.com"
    }
  }
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::111111111111:role/nexgile-staging-deploy"
    }
  }
  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "111111111111"
    }
  }
  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }
  mock_data "aws_region" {
    defaults = {
      region = "us-east-2"
    }
  }
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }
}

variables {
  env                = "staging"
  github_environment = "staging"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "the_roles_trust_exactly_their_environments_subject" {
  command = plan

  assert {
    condition     = aws_iam_openid_connect_provider.github.url == "https://token.actions.githubusercontent.com" && aws_iam_openid_connect_provider.github.client_id_list == toset(["sts.amazonaws.com"])
    error_message = "GitHub's OIDC issuer, for STS."
  }
  assert {
    condition     = anytrue([for c in data.aws_iam_policy_document.trust["deploy"].statement[0].condition : c.variable == "token.actions.githubusercontent.com:sub" && length(c.values) == 1 && contains(c.values, "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging")])
    error_message = "The deploy role trusts exactly the staging environment of this repository."
  }
  assert {
    condition     = anytrue([for c in data.aws_iam_policy_document.trust["launch-status"].statement[0].condition : c.variable == "token.actions.githubusercontent.com:sub" && length(c.values) == 1 && contains(c.values, "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging-launch-status")])
    error_message = "The launch-status role trusts only staging-launch-status."
  }
  assert {
    condition     = aws_iam_role.deploy.max_session_duration == 3600
    error_message = "Deploy sessions last at most an hour by default."
  }
}

run "the_deploy_role_is_denied_what_a_deploy_never_needs" {
  command = plan

  assert {
    condition = anytrue([for s in data.aws_iam_policy_document.deploy.statement : s.effect == "Deny" && alltrue([
      for a in ["secretsmanager:GetSecretValue", "kms:ScheduleKeyDeletion", "rds:DeleteDBInstance", "s3:DeleteBucket", "iam:Put*Policy", "iam:Attach*Policy"] : contains(s.actions, a)
    ])])
    error_message = "The deploy role may not read a secret, schedule a key's deletion, delete the database or a bucket, or change IAM."
  }
  assert {
    condition     = alltrue([for s in data.aws_iam_policy_document.deploy.statement : s.sid != "PushImages" || alltrue([for r in s.resources : strcontains(r, "repository/nexgile-staging/")])])
    error_message = "Images are pushed only to this environment's repositories."
  }
}

run "a_job_of_another_environment_cannot_get_this_role" {
  command = plan
  variables {
    github_environment = "production"
  }
  expect_failures = [var.github_environment]
}

run "outputs_are_the_role_arns" {
  command = apply
  assert {
    condition     = startswith(output.deploy_role_id, "arn:aws:iam::") && startswith(output.launch_status_role_id, "arn:aws:iam::")
    error_message = "deploy_role_id and launch_status_role_id are role ARNs."
  }
  assert {
    condition     = output.deploy_principal_id == output.deploy_role_id
    error_message = "On AWS the cluster names the deploy role by its ARN too."
  }
}
