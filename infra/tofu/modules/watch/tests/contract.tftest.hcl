# Contract tests of the watch module (CTL-10): no cloud account needed.

variables {
  env                 = "custabc12"
  alert_recipients    = ["it@shop.example"]
  app_host            = "app.nexgile.shop.example"
  cdn_certificate_id  = "certificate-1"
  database_id         = "nexgile-custabc12-postgres"
  database_storage_gb = 50
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "customer"
  }
}

run "it_says_what_it_watches" {
  command = plan
  assert {
    condition     = output.probe == "https://app.nexgile.shop.example/api/v1/auth/methods" && contains(output.watched, "app-answers")
    error_message = "The address that people open is asked from outside."
  }
  assert {
    condition     = output.tags["nexgile:service"] == "watch" && output.tags["nexgile:env"] == "custabc12"
    error_message = "Every resource says which installation and which part it is."
  }
}

run "nobody_to_tell_is_refused" {
  command = plan
  variables {
    alert_recipients = []
  }
  expect_failures = [var.alert_recipients]
}

run "a_name_instead_of_an_address_is_refused" {
  command = plan
  variables {
    alert_recipients = ["it@shop.example", "the on-call person"]
  }
  expect_failures = [var.alert_recipients]
}

run "the_same_person_twice_is_refused" {
  command = plan
  variables {
    alert_recipients = ["it@shop.example", "it@shop.example"]
  }
  expect_failures = [var.alert_recipients]
}

run "an_address_with_a_path_is_refused_as_the_host" {
  command = plan
  variables {
    app_host = "https://app.nexgile.shop.example"
  }
  expect_failures = [var.app_host]
}
