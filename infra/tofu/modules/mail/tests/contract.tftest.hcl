# Contract tests of the mail module (CTL-10): no cloud account needed.

variables {
  env       = "custabc12"
  domain    = "nexgile.shop.example"
  zone_name = "nexgile.shop.example"
  zone_id   = "zone-1"
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "customer"
  }
}

run "the_zone_itself_sends" {
  command = plan
  assert {
    condition     = output.dmarc == { name = "_dmarc", value = "v=DMARC1; p=quarantine" } && output.domain == "nexgile.shop.example" && output.smtp_port == 587
    error_message = "The DMARC record stands at _dmarc, and STARTTLS is on port 587."
  }
  assert {
    condition     = output.tags["nexgile:service"] == "mail" && output.tags["nexgile:env"] == "custabc12"
    error_message = "Every resource says which installation and which part it is."
  }
}

run "a_name_under_the_zone_sends" {
  command = plan
  variables {
    domain       = "mail.nexgile.shop.example"
    dmarc_policy = "reject"
    reports_to   = "dmarc@shop.example"
  }
  assert {
    condition     = output.dmarc == { name = "_dmarc.mail", value = "v=DMARC1; p=reject; rua=mailto:dmarc@shop.example" }
    error_message = "The record stands beside the name that sends."
  }
}

run "a_domain_outside_the_zone_is_refused" {
  command = plan
  variables {
    domain = "shop.example"
  }
  expect_failures = [var.domain]
}

run "a_domain_that_only_ends_alike_is_refused" {
  command = plan
  variables {
    domain = "evilnexgile.shop.example"
  }
  expect_failures = [var.domain]
}

run "a_policy_that_does_not_exist_is_refused" {
  command = plan
  variables {
    dmarc_policy = "block"
  }
  expect_failures = [var.dmarc_policy]
}

run "an_unknown_environment_is_refused" {
  command = plan
  variables {
    env = "customer-with-a-long-name"
  }
  expect_failures = [var.env]
}
