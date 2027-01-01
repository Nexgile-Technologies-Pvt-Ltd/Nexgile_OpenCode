# Tests of the AWS mail folder (CTL-10) on a mocked provider: no account.

mock_provider "aws" {
  mock_data "aws_region" {
    defaults = { region = "eu-central-1" }
  }
  mock_resource "aws_sesv2_email_identity" {
    defaults = {
      dkim_signing_attributes = { tokens = ["one", "two", "three"] }
    }
  }
}

variables {
  env        = "custabc12"
  domain     = "mail.nexgile.shop.example"
  zone_name  = "nexgile.shop.example"
  zone_id    = "Z0123456789ABC"
  reports_to = "dmarc@shop.example"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "customer"
  }
}

run "the_domain_sends_with_the_cloud_s_own_keys" {
  command = plan
  assert {
    condition     = aws_sesv2_email_identity.this.email_identity == "mail.nexgile.shop.example" && aws_sesv2_email_identity.this.dkim_signing_attributes[0].next_signing_key_length == "RSA_2048_BIT"
    error_message = "SES signs with its own 2048-bit keys: no private key passes through OpenTofu."
  }
  assert {
    condition     = length(aws_route53_record.dkim) == 3 && alltrue([for r in aws_route53_record.dkim : r.type == "CNAME" && r.zone_id == "Z0123456789ABC"])
    error_message = "SES gives three names for its keys."
  }
  assert {
    condition     = output.smtp_host == "email-smtp.eu-central-1.amazonaws.com"
    error_message = "Email is sent in the installation's own region."
  }
}

run "bounces_come_back_to_a_name_of_the_domain" {
  command = plan
  assert {
    condition     = aws_sesv2_email_identity_mail_from_attributes.this.mail_from_domain == "bounce.mail.nexgile.shop.example" && aws_sesv2_email_identity_mail_from_attributes.this.behavior_on_mx_failure == "REJECT_MESSAGE"
    error_message = "The bounce address is on the domain, and nothing is sent without it."
  }
  assert {
    condition     = tolist(aws_route53_record.bounce_mx.records)[0] == "10 feedback-smtp.eu-central-1.amazonses.com" && tolist(aws_route53_record.bounce_spf.records)[0] == "v=spf1 include:amazonses.com -all"
    error_message = "SES's own mail servers, and nobody else, send for the bounce address."
  }
  assert {
    condition     = aws_route53_record.dmarc.name == "_dmarc.mail.nexgile.shop.example" && tolist(aws_route53_record.dmarc.records)[0] == "v=DMARC1; p=quarantine; rua=mailto:dmarc@shop.example"
    error_message = "DMARC stands beside the domain that sends."
  }
}

# The zone is made in the same first apply: its id is not known when OpenTofu plans.
run "plans_with_a_zone_that_exists_only_after_apply" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
