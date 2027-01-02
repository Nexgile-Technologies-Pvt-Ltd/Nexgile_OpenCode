# Contract tests of the previews module (CTL-16): no cloud account needed.

variables {
  env               = "custabc12"
  domain            = "shop-previews.example"
  certificate_id    = "certificate-1"
  api_origin_url    = "https://api-origin.nexgile.shop.example"
  api_load_balancer = { id = "load-balancer-1" }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "customer"
  }
}

run "every_name_below_the_domain_leads_to_the_platform" {
  command = plan
  assert {
    condition     = output.address == "https://shop-previews.example" && output.host_pattern == "*.shop-previews.example"
    error_message = "The platform makes an address of each preview below the domain, and the edge answers for all of them."
  }
  assert {
    condition     = length(output.dns_records) == 1 && output.dns_records[0].type == "CNAME"
    error_message = "One record points all of them at the edge."
  }
  assert {
    condition     = output.tags["nexgile:service"] == "previews" && output.tags["nexgile:env"] == "custabc12"
    error_message = "Every resource says which installation and which part it is."
  }
}

run "a_domain_with_a_star_is_refused" {
  command = plan
  variables {
    domain = "*.shop-previews.example"
  }
  expect_failures = [var.domain]
}

run "an_address_instead_of_a_domain_is_refused" {
  command = plan
  variables {
    domain = "https://shop-previews.example"
  }
  expect_failures = [var.domain]
}

run "without_a_certificate_it_is_refused" {
  command = plan
  variables {
    certificate_id = " "
  }
  expect_failures = [var.certificate_id]
}

run "a_platform_without_https_is_refused" {
  command = plan
  variables {
    api_origin_url = "http://api-origin.nexgile.shop.example"
  }
  expect_failures = [var.api_origin_url]
}
