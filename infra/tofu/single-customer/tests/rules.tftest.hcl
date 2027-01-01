# What a customer's file may not say, each with the sentence that says so (CTL-10).
# The installation as a whole is tested in envs/customer-aws and envs/customer-azure.
# Mocked providers: no account. The folder that each module comes from hangs on
# the cloud, which OpenTofu wants to know before it reads a test:
# TF_VAR_cloud=aws tofu init -backend=false && TF_VAR_cloud=aws tofu test

mock_provider "aws" {}
mock_provider "kubernetes" {}

variables {
  web_headers_files = {
    app    = "../modules/cdn-static-site/aws/tests/fixtures/web/_headers.json"
    frames = "../modules/cdn-static-site/aws/tests/fixtures/frames/_headers.json"
  }
  customer = {
    name               = "shop1"
    account            = "111111111111"
    region             = "eu-central-1"
    zones              = ["eu-central-1a", "eu-central-1b"]
    domain             = "nexgile.shop.example"
    frames_domain      = "nexgile-shown.example"
    administrators     = ["arn:aws:iam::111111111111:role/installers"]
    sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
    monthly_budget_usd = 1500
    alert_recipients   = ["it@shop.example"]
  }
}

run "refused_is_a_name_that_is_too_long_for_a_bucket" {
  command = plan
  variables {
    customer = {
      name               = "bakeries"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_a_name_with_a_capital_letter" {
  command = plan
  variables {
    customer = {
      name               = "Shop"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_an_account_that_is_none" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "1234"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_one_zone_only" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_a_second_copy_in_the_same_region" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
      backup_region      = "eu-central-1"
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_what_an_agent_made_shown_under_the_product_s_own_domain" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "shown.nexgile.shop.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_what_an_agent_made_shown_beside_the_product" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "shown.shop.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_the_same_domain_in_a_country_that_sells_names_under_co" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "code.bakery.co.uk"
      frames_domain      = "shown.bakery.co.uk"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.bakery.co.uk", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_a_size_that_nobody_measured" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
      size               = "huge"
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_nobody_who_may_work_on_it" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = []
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_the_whole_internet_as_an_administrator_s_address" {
  command = plan
  variables {
    customer = {
      name                    = "shop1"
      account                 = "111111111111"
      region                  = "eu-central-1"
      zones                   = ["eu-central-1a", "eu-central-1b"]
      domain                  = "nexgile.shop.example"
      frames_domain           = "nexgile-shown.example"
      administrators          = ["arn:aws:iam::111111111111:role/installers"]
      sign_in                 = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd      = 1500
      alert_recipients        = ["it@shop.example"]
      administrator_addresses = ["0.0.0.0/0"]
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_workspaces_without_the_platform" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
      runner_image       = "r.example/cloud-runner@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_a_sign_in_without_https" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
      sign_in            = { issuer = "http://sign-in.shop.example", client_id = "nexgile" }
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_a_mail_service_that_does_not_exist" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
      mail               = { service = "pigeon" }
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_no_sign_in_of_the_company" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_a_password_in_the_proxy_s_address" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
      proxy              = { url = "http://somebody:secret@proxy.shop.example:3128" }
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_telemetry_without_https" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
      telemetry_endpoint = "http://watch.shop.example"
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_a_setting_that_opens_a_second_organisation" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
      settings           = { PLATFORM_SINGLE_ORG = "0" }
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_a_secret_s_value_in_place_of_its_name" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
      secrets            = ["the value itself"]
    }
  }
  expect_failures = [var.customer]
}

# CTL-16: previews of apps have a third registered domain, with nothing else on it.
run "refused_are_previews_below_the_product_s_domain" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
      previews_domain    = "previews.nexgile.shop.example"
    }
  }
  expect_failures = [var.customer]
}

run "refused_are_previews_beside_the_product_s_domain" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
      previews_domain    = "previews.shop.example"
    }
  }
  expect_failures = [var.customer]
}

run "refused_are_previews_below_the_frames_domain" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
      previews_domain    = "previews.nexgile-shown.example"
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_a_previews_domain_with_a_star" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
      previews_domain    = "*.shop-previews.example"
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_a_certificate_for_previews_on_aws" {
  command = plan
  variables {
    customer = {
      name                 = "shop1"
      account              = "111111111111"
      region               = "eu-central-1"
      zones                = ["eu-central-1a", "eu-central-1b"]
      domain               = "nexgile.shop.example"
      frames_domain        = "nexgile-shown.example"
      administrators       = ["arn:aws:iam::111111111111:role/installers"]
      sign_in              = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd   = 1500
      alert_recipients     = ["it@shop.example"]
      previews_domain      = "shop-previews.example"
      previews_certificate = { key_vault_id = "/subscriptions/22222222-2222-2222-2222-222222222222/resourceGroups/shop/providers/Microsoft.KeyVault/vaults/shop1-previews", name = "previews" }
    }
  }
  expect_failures = [var.customer]
}

run "refused_is_the_previews_address_as_a_setting" {
  command = plan
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 1500
      alert_recipients   = ["it@shop.example"]
      settings           = { PLATFORM_PREVIEWS_ADDRESS = "https://previews.shop.example" }
    }
  }
  expect_failures = [var.customer]
}
