# Tests of the AWS watch folder (CTL-10) on a mocked provider: no account.

mock_provider "aws" {
  mock_data "aws_region" {
    defaults = { region = "eu-central-1" }
  }
  mock_data "aws_partition" {
    defaults = { partition = "aws" }
  }
  mock_data "aws_caller_identity" {
    defaults = { account_id = "111111111111" }
  }
  mock_data "aws_iam_policy_document" {
    defaults = { json = "{}" }
  }
  mock_resource "aws_sns_topic" {
    defaults = { arn = "arn:aws:sns:eu-central-1:111111111111:nexgile-custabc12-watch" }
  }
  mock_resource "aws_kms_key" {
    defaults = { arn = "arn:aws:kms:eu-central-1:111111111111:key/11111111-2222-3333-4444-555555555555", key_id = "11111111-2222-3333-4444-555555555555" }
  }
}

variables {
  env                 = "custabc12"
  alert_recipients    = ["it@shop.example", "night@shop.example"]
  app_host            = "app.nexgile.shop.example"
  cdn_certificate_id  = "arn:aws:acm:us-east-1:111111111111:certificate/1"
  database_id         = "nexgile-custabc12-postgres"
  database_storage_gb = 50
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "customer"
  }
}

run "the_address_is_asked_from_outside" {
  assert {
    condition     = aws_route53_health_check.app.type == "HTTPS" && aws_route53_health_check.app.fqdn == "app.nexgile.shop.example" && aws_route53_health_check.app.resource_path == "/api/v1/auth/methods"
    error_message = "Route 53 asks the address that people open, and an answer that needs the database."
  }
  assert {
    condition     = aws_cloudwatch_metric_alarm.app_answers.region == "us-east-1" && aws_cloudwatch_metric_alarm.app_answers.treat_missing_data == "breaching"
    error_message = "Route 53's checks are measured in us-east-1 only, and no measurement counts as no answer."
  }
}

run "both_regions_tell_every_person" {
  assert {
    condition     = length(aws_sns_topic_subscription.email) == 4 && length(aws_sns_topic.watch) == 2
    error_message = "An alarm tells only a topic of its own region."
  }
  assert {
    condition     = alltrue([for t in aws_sns_topic.watch : t.kms_master_key_id != null]) && alltrue([for k in aws_kms_key.watch : k.enable_key_rotation])
    error_message = "The topics are encrypted with a key that the alarms may use."
  }
}

run "the_database_and_its_backups_are_watched" {
  assert {
    condition     = aws_cloudwatch_metric_alarm.database["database-storage"].threshold == 5368709120 && aws_cloudwatch_metric_alarm.database["database-storage"].comparison_operator == "LessThanThreshold"
    error_message = "A tenth of 50 GB is 5 GB."
  }
  assert {
    condition     = alltrue([for a in aws_cloudwatch_metric_alarm.database : a.dimensions["DBInstanceIdentifier"] == "nexgile-custabc12-postgres" && a.evaluation_periods == 3 && a.period == 300])
    error_message = "A value is told when it stays over its line for 15 minutes."
  }
  assert {
    condition     = jsondecode(aws_cloudwatch_event_rule.said["backup-failed"].event_pattern).detail.state == ["FAILED", "ABORTED", "EXPIRED"] && jsondecode(aws_cloudwatch_event_rule.said["database-event"].event_pattern).detail.SourceIdentifier == ["nexgile-custabc12-postgres"]
    error_message = "A backup that was not made, and what the database says of itself, are told."
  }
  assert {
    condition     = output.watched == tolist(["app-answers", "backup-failed", "database-cpu", "database-event", "database-storage"])
    error_message = "The guide names each of them."
  }
}

run "one_topic_is_enough_in_us_east_1" {
  override_data {
    target = data.aws_region.current
    values = { region = "us-east-1" }
  }
  assert {
    condition     = length(aws_sns_topic.watch) == 1 && length(aws_sns_topic_subscription.email) == 2
    error_message = "The installation's own region is the one of Route 53's checks."
  }
}

# The certificate is made in the same apply: its id is not known when OpenTofu plans.
run "plans_with_a_certificate_that_exists_only_after_apply" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
