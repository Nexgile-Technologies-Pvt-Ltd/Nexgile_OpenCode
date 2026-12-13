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
    condition     = startswith(output.deploy_role_id, "arn:aws:iam::") && startswith(output.launch_status_role_id, "arn:aws:iam::") && startswith(output.drift_role_id, "arn:aws:iam::")
    error_message = "deploy_role_id, launch_status_role_id and drift_role_id are role ARNs."
  }
  assert {
    condition     = output.deploy_principal_id == output.deploy_role_id
    error_message = "On AWS the cluster names the deploy role by its ARN too."
  }
}

# OPS-06: the staging DR drill workflow may only start the drill's job.
run "the_dr_drill_role_trusts_only_dr_drill_and_starts_only_the_drill" {
  command = plan
  variables {
    dr_drill_permissions = [
      {
        sid        = "RunDrDrill"
        actions    = ["ecs:RunTask"]
        resources  = ["arn:aws:ecs:us-east-2:111111111111:task-definition/nexgile-staging-dr-drill:*"]
        conditions = [{ test = "ArnEquals", variable = "ecs:cluster", values = ["arn:aws:ecs:us-east-2:111111111111:cluster/nexgile-staging-dr-drill"] }]
      },
    ]
  }
  assert {
    condition     = anytrue([for c in data.aws_iam_policy_document.trust["dr-drill"].statement[0].condition : c.variable == "token.actions.githubusercontent.com:sub" && length(c.values) == 1 && contains(c.values, "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging-dr-drill")])
    error_message = "The DR drill role trusts only staging-dr-drill."
  }
  assert {
    condition     = aws_iam_role.dr_drill[0].name == "nexgile-staging-dr-drill" && aws_iam_role.dr_drill[0].max_session_duration == 3600
    error_message = "The DR drill role is nexgile-staging-dr-drill, with sessions of at most an hour."
  }
  assert {
    condition     = length(data.aws_iam_policy_document.dr_drill[0].statement) == 1 && data.aws_iam_policy_document.dr_drill[0].statement[0].actions == toset(["ecs:RunTask"])
    error_message = "The DR drill role has dr_drill_permissions and nothing else."
  }
}

run "no_dr_drill_role_without_permissions" {
  command = plan
  assert {
    condition     = length(aws_iam_role.dr_drill) == 0 && !contains(keys(data.aws_iam_policy_document.trust), "dr-drill")
    error_message = "Without dr_drill_permissions there is no DR drill role and no trust for its subject."
  }
}

# OPS-03: the nightly drift job reads the environment's settings and none of its data.
run "the_drift_role_trusts_only_drift_and_reads_no_data" {
  command = plan
  assert {
    condition     = anytrue([for c in data.aws_iam_policy_document.trust["drift"].statement[0].condition : c.variable == "token.actions.githubusercontent.com:sub" && length(c.values) == 1 && contains(c.values, "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging-drift")])
    error_message = "The drift role trusts only staging-drift."
  }
  assert {
    condition     = aws_iam_role.drift.name == "nexgile-staging-drift" && aws_iam_role.drift.max_session_duration == 3600
    error_message = "The drift role is nexgile-staging-drift, with sessions of at most an hour."
  }
  assert {
    condition     = aws_iam_role_policy_attachment.drift_read_only.policy_arn == "arn:aws:iam::aws:policy/ReadOnlyAccess"
    error_message = "The drift role reads settings through AWS's ReadOnlyAccess."
  }
  assert {
    condition = anytrue([for s in data.aws_iam_policy_document.drift.statement : s.effect == "Deny" && contains(s.resources, "*") && alltrue([
      for a in ["s3:GetObject", "s3:GetObjectVersion", "secretsmanager:GetSecretValue", "ssm:GetParameter", "kms:Decrypt", "logs:GetLogEvents", "sqs:ReceiveMessage", "dynamodb:Scan", "rds-data:*"] : contains(s.actions, a)
    ])])
    error_message = "The drift role may not read an object, a secret or parameter value, a log, a message or a table, nor decrypt."
  }
  assert {
    condition     = output.drift_oidc_subject == "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:staging-drift"
    error_message = "drift_oidc_subject names staging-drift."
  }
}
