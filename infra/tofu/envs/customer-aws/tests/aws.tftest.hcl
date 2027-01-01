# Tests of an installation on AWS (CTL-10) on mocked AWS and Kubernetes
# providers: no account. Run with `tofu init -backend=false` first. The customer,
# the account and the domains are made up (.example).

mock_provider "aws" {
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
      region = "eu-central-1"
    }
  }
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }
  mock_data "aws_eks_cluster" {
    defaults = {
      vpc_config = [{
        cluster_security_group_id = "sg-0c1c1c1c1c1c1c1c1"
        control_plane_egress_mode = ""
        endpoint_private_access   = true
        endpoint_public_access    = false
        public_access_cidrs       = []
        security_group_ids        = []
        subnet_ids                = []
        vpc_id                    = "vpc-0123456789abcdef0"
      }]
      compute_config = [{
        enabled       = true
        node_pools    = ["system"]
        node_role_arn = "arn:aws:iam::111111111111:role/nexgile-custshop1-node"
      }]
      kubernetes_network_config = [{
        elastic_load_balancing = [{ enabled = true }]
        ip_family              = "ipv4"
        service_ipv4_cidr      = "172.20.0.0/16"
        service_ipv6_cidr      = ""
      }]
    }
  }
  mock_data "aws_subnet" {
    defaults = {
      vpc_id     = "vpc-0123456789abcdef0"
      cidr_block = "10.60.32.0/20"
    }
  }
  mock_data "aws_secretsmanager_secret" {
    defaults = {
      kms_key_id = "arn:aws:kms:eu-central-1:111111111111:key/11111111-1111-1111-1111-111111111111"
    }
  }
  mock_data "aws_ec2_managed_prefix_list" {
    defaults = {
      id = "pl-0cf0cf0cf0cf0cf0c"
    }
  }
  mock_resource "aws_kms_replica_key" {
    defaults = {
      arn    = "arn:aws:kms:eu-west-1:111111111111:key/mrk-11111111111111111111111111111111"
      key_id = "mrk-11111111111111111111111111111111"
    }
  }
  mock_resource "aws_kms_key" {
    defaults = {
      arn    = "arn:aws:kms:eu-central-1:111111111111:key/11111111-1111-1111-1111-111111111111"
      key_id = "11111111-1111-1111-1111-111111111111"
    }
  }
  mock_resource "aws_s3_bucket" {
    defaults = {
      arn                         = "arn:aws:s3:::nexgile-custshop1-bucket"
      bucket_regional_domain_name = "nexgile-custshop1-bucket.s3.eu-central-1.amazonaws.com"
    }
  }
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::111111111111:role/nexgile-custshop1-platform-api"
    }
  }
  mock_resource "aws_security_group" {
    defaults = {
      id = "sg-0aaaaaaaaaaaaaaaa"
    }
  }
  mock_resource "aws_eks_cluster" {
    defaults = {
      endpoint              = "https://0123456789ABCDEF.gr7.eu-central-1.eks.amazonaws.com"
      certificate_authority = [{ data = "LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0t" }]
    }
  }
  mock_resource "aws_sesv2_email_identity" {
    defaults = {
      dkim_signing_attributes = { tokens = ["one", "two", "three"] }
    }
  }
  mock_resource "aws_eip" {
    defaults = {
      public_ip = "192.0.2.10"
    }
  }
  mock_resource "aws_ecr_repository" {
    defaults = {
      repository_url = "111111111111.dkr.ecr.eu-central-1.amazonaws.com/nexgile-custshop1/image"
    }
  }
  mock_resource "aws_backup_vault" {
    defaults = {
      arn = "arn:aws:backup:eu-west-1:111111111111:backup-vault:nexgile-custshop1-postgres-copies"
    }
  }
  mock_resource "aws_db_instance" {
    defaults = {
      address = "nexgile-custshop1-postgres.abcdefghijkl.eu-central-1.rds.amazonaws.com"
      arn     = "arn:aws:rds:eu-central-1:111111111111:db:nexgile-custshop1-postgres"
      port    = 5432
      master_user_secret = [{
        secret_arn    = "arn:aws:secretsmanager:eu-central-1:111111111111:secret:rds!db-0000-AbCdEf"
        kms_key_id    = "arn:aws:kms:eu-central-1:111111111111:key/11111111-1111-1111-1111-111111111111"
        secret_status = "active"
      }]
    }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = {
      arn = "arn:aws:logs:eu-central-1:111111111111:log-group:/nexgile/custshop1/log-group"
    }
  }
  mock_resource "aws_sns_topic" {
    defaults = {
      arn = "arn:aws:sns:eu-central-1:111111111111:nexgile-custshop1-break-glass"
    }
  }
  mock_resource "aws_secretsmanager_secret" {
    defaults = {
      arn = "arn:aws:secretsmanager:eu-central-1:111111111111:secret:nexgile/custshop1/secret-AbCdEf"
    }
  }
  mock_resource "aws_route53_zone" {
    defaults = {
      zone_id      = "Z0123456789ABCDEFGHIJ"
      name_servers = ["ns-1.awsdns-01.org", "ns-2.awsdns-02.net"]
    }
  }
  mock_resource "aws_lb" {
    defaults = {
      arn = "arn:aws:elasticloadbalancing:eu-central-1:111111111111:loadbalancer/app/nexgile-custshop1-platform-api/0123456789abcdef"
    }
  }
  mock_resource "aws_lb_target_group" {
    defaults = {
      arn = "arn:aws:elasticloadbalancing:eu-central-1:111111111111:targetgroup/nexgile-custshop1-platform-api/0123456789abcdef"
    }
  }
  mock_resource "aws_cloudfront_distribution" {
    defaults = {
      domain_name = "d111111abcdef8.cloudfront.net"
    }
  }
  mock_resource "aws_cloudfront_vpc_origin" {
    defaults = {
      id = "vo_0123456789abcdefghijkl"
    }
  }
  mock_resource "aws_cloudfront_function" {
    defaults = {
      arn = "arn:aws:cloudfront::111111111111:function/nexgile-custshop1-headers"
    }
  }
  mock_resource "aws_wafv2_web_acl" {
    defaults = {
      arn = "arn:aws:wafv2:us-east-1:111111111111:global/webacl/nexgile-custshop1-web/00000000-0000-0000-0000-000000000000"
    }
  }
  mock_resource "aws_wafv2_ip_set" {
    defaults = {
      arn = "arn:aws:wafv2:us-east-1:111111111111:global/ipset/nexgile-custshop1-edge-exempt/00000000-0000-0000-0000-000000000000"
    }
  }
}

mock_provider "kubernetes" {}

# Certificates: CloudFront takes them only from us-east-1, the load balancer
# only from the installation's region.
override_resource {
  target = module.installation.module.dns.aws_acm_certificate.this
  values = {
    arn                       = "arn:aws:acm:eu-central-1:111111111111:certificate/22222222-2222-2222-2222-222222222222"
    domain_validation_options = [{ domain_name = "api-origin.nexgile.shop.example", resource_record_name = "_a.api-origin.nexgile.shop.example.", resource_record_type = "CNAME", resource_record_value = "_a.acm-validations.aws." }]
  }
}
override_resource {
  target = module.installation.module.dns.aws_acm_certificate.cdn
  values = {
    arn                       = "arn:aws:acm:us-east-1:111111111111:certificate/33333333-3333-3333-3333-333333333333"
    domain_validation_options = [{ domain_name = "app.nexgile.shop.example", resource_record_name = "_b.app.nexgile.shop.example.", resource_record_type = "CNAME", resource_record_value = "_b.acm-validations.aws." }]
  }
}
override_resource {
  target = module.installation.module.dns_frames.aws_acm_certificate.cdn
  values = {
    arn                       = "arn:aws:acm:us-east-1:111111111111:certificate/44444444-4444-4444-4444-444444444444"
    domain_validation_options = [{ domain_name = "frames.nexgile-shown.example", resource_record_name = "_c.frames.nexgile-shown.example.", resource_record_type = "CNAME", resource_record_value = "_c.acm-validations.aws." }]
  }
}

# A mocked provider gives every instance of a resource the same id, so two
# subnets or two secrets would look like one: these instances get the ids AWS
# would give them.
override_resource {
  target = module.installation.module.network.aws_subnet.private[0]
  values = { id = "subnet-0private00000000000a" }
}
override_resource {
  target = module.installation.module.network.aws_subnet.private[1]
  values = { id = "subnet-0private00000000000b" }
}
override_resource {
  target = module.installation.module.network.aws_subnet.runner[0]
  values = { id = "subnet-0runner000000000000a" }
}
override_resource {
  target = module.installation.module.network.aws_subnet.runner[1]
  values = { id = "subnet-0runner000000000000b" }
}
override_resource {
  target = module.installation.module.network.aws_subnet.public[0]
  values = { id = "subnet-0public000000000000a" }
}
override_resource {
  target = module.installation.module.network.aws_subnet.public[1]
  values = { id = "subnet-0public000000000000b" }
}
override_resource {
  target = module.installation.module.network.aws_eip.nat[0]
  values = { public_ip = "192.0.2.10" }
}
override_resource {
  target = module.installation.module.network.aws_eip.nat[1]
  values = { public_ip = "192.0.2.11" }
}
override_resource {
  target = module.installation.module.secrets.aws_secretsmanager_secret.this["INTERNAL_TLS_CERT"]
  values = { arn = "arn:aws:secretsmanager:eu-central-1:111111111111:secret:nexgile/custshop1/INTERNAL_TLS_CERT-LLLLLL" }
}
override_resource {
  target = module.installation.module.secrets.aws_secretsmanager_secret.this["INTERNAL_TLS_KEY"]
  values = { arn = "arn:aws:secretsmanager:eu-central-1:111111111111:secret:nexgile/custshop1/INTERNAL_TLS_KEY-MMMMMM" }
}

variables {
  web_headers_files = {
    app    = "../../modules/cdn-static-site/aws/tests/fixtures/web/_headers.json"
    frames = "../../modules/cdn-static-site/aws/tests/fixtures/frames/_headers.json"
  }
  customer = {
    name               = "shop1"
    account            = "111111111111"
    region             = "eu-central-1"
    zones              = ["eu-central-1a", "eu-central-1b"]
    backup_region      = "eu-west-1"
    domain             = "nexgile.shop.example"
    frames_domain      = "nexgile-shown.example"
    administrators     = ["arn:aws:iam::111111111111:role/installers"]
    platform_image     = "111111111111.dkr.ecr.eu-central-1.amazonaws.com/nexgile-custshop1/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
    runner_image       = "111111111111.dkr.ecr.eu-central-1.amazonaws.com/nexgile-custshop1/cloud-runner@sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
    sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
    monthly_budget_usd = 4000
    alert_recipients   = ["it@shop.example"]
  }
}

# The first apply: the base, before the images are in the registry, and before the
# cluster's Kubernetes API can be read. Nothing that it makes needs an image.
run "the_first_apply_makes_the_base_without_an_image" {
  command = plan
  plan_options {
    target = [
      module.installation.module.budgets,
      module.installation.module.cluster,
      module.installation.module.registry,
      module.installation.module.secrets.aws_secretsmanager_secret.this,
      module.installation.module.secrets.aws_secretsmanager_secret_policy.this,
      module.installation.module.dns.aws_route53_zone.this,
      module.installation.module.dns_frames.aws_route53_zone.this,
    ]
  }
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
    }
  }
  assert {
    condition     = output.cluster.id == "nexgile-custshop1" && toset(keys(output.registry)) == toset(["platform-api", "cloud-runner"])
    error_message = "After the first apply it is known where the images go, and the cluster is there."
  }
}

# The settings are held as a file, so that platform-api's own test reads the same
# ones with its real configuration (apps/platform-api, single-customer.test.ts).
run "the_platform_starts_for_one_organisation_with_the_company_s_sign_in" {
  command = plan
  assert {
    condition     = jsonencode(output.settings) == jsonencode(jsondecode(file("tests/settings.json")))
    error_message = "The settings are no longer those of tests/settings.json: ${jsonencode(output.settings)}"
  }
  assert {
    condition     = output.settings["PLATFORM_SINGLE_ORG"] == "1" && output.settings["PLATFORM_EMAIL_SIGNIN"] == "0" && output.settings["PLATFORM_OIDC_ISSUER"] == "https://sign-in.shop.example"
    error_message = "One organisation, and only the company's sign-in."
  }
  assert {
    condition     = output.settings["PLATFORM_PUBLIC_URL"] == "https://app.nexgile.shop.example" && output.address == "https://app.nexgile.shop.example"
    error_message = "Links carry the customer's domain."
  }
}

run "runners_reach_the_platform_where_it_listens" {
  command = plan
  assert {
    condition     = output.settings["RUNNER_K8S_PLATFORM_URL"] == "https://${module.installation.platform_api.internal_address}"
    error_message = "RUNNER_K8S_PLATFORM_URL is the address of platform-api's internal listener."
  }
}

run "only_secrets_that_are_needed_are_asked_for" {
  command = plan
  assert {
    condition     = toset(keys(output.secrets_to_fill)) == toset(["DATABASE_URL", "DATABASE_SYSTEM_URL", "DATABASE_MIGRATOR_URL", "PLATFORM_UNSUBSCRIBE_KEY", "PLATFORM_METRICS_TOKEN", "PLATFORM_OPERATOR_TOKEN", "PLATFORM_SMTP_URL", "PLATFORM_OIDC_CLIENT_SECRET", "INTERNAL_TLS_CERT", "INTERNAL_TLS_KEY", "RUNNER_TLS_CA", "RUNNER_TLS_CA_KEY"])
    error_message = "Each secret that is named has to be filled in: platform-api does not start on an empty one."
  }
}

run "the_platform_wraps_its_keys_with_one_key_and_nothing_else" {
  command = plan
  assert {
    condition     = data.aws_iam_policy_document.wrap_keys.statement[0].actions == toset(["kms:Encrypt", "kms:Decrypt"]) && aws_iam_role_policy.wrap_keys.role == "nexgile-custshop1-platform-api"
    error_message = "platform-api's role gets Encrypt and Decrypt on the workspace-secrets key."
  }
}

run "the_cloud_says_when_it_is_not_well" {
  command = plan
  assert {
    condition     = output.watched == tolist(["app-answers", "backup-failed", "database-cpu", "database-event", "database-storage"])
    error_message = "The cloud tells by email when the product does not answer or the database is not well."
  }
}

run "a_small_one_with_a_mail_server_and_a_proxy_of_its_own" {
  command = plan
  variables {
    customer = {
      name               = "b"
      account            = "111111111111"
      region             = "us-east-1"
      zones              = ["us-east-1a", "us-east-1b"]
      domain             = "code.bakery.co.uk"
      frames_domain      = "bakery-shown.co.uk"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      sign_in            = { issuer = "https://sign-in.bakery.co.uk", client_id = "nexgile" }
      platform_image     = "111111111111.dkr.ecr.us-east-1.amazonaws.com/nexgile-custb/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      mail               = { service = "own", from = "Code <code@bakery.co.uk>" }
      monthly_budget_usd = 800
      alert_recipients   = ["it@bakery.co.uk"]
      telemetry_endpoint = "https://watch.bakery.co.uk"
      proxy              = { url = "http://proxy.bakery.co.uk:3128", direct = [".bakery.co.uk"] }
      settings           = { GITHUB_APP_ID = "1" }
      secrets            = ["GITHUB_APP_PRIVATE_KEY"]
      sizes              = { max_hosts = 2, max_open_workspaces = 14 }
    }
  }
  assert {
    condition     = output.mail == null && !contains(keys(output.settings), "RUNNER_IMAGE") && output.settings["PLATFORM_EMAIL_SIGNIN"] == "0" && output.settings["PLATFORM_EMAIL_FROM"] == "Code <code@bakery.co.uk>"
    error_message = "With a mail server of its own the cloud's is not made; the sign-in of the company stays the only one; without a runner image nothing of runners is set."
  }
  assert {
    condition     = output.settings["HTTPS_PROXY"] == "http://proxy.bakery.co.uk:3128" && endswith(output.settings["NO_PROXY"], ",10.60.0.0/16,.bakery.co.uk") && contains(split(",", output.settings["NO_PROXY"]), ".amazonaws.com") && output.settings["OTEL_EXPORTER_OTLP_ENDPOINT"] == "https://watch.bakery.co.uk"
    error_message = "What leaves goes through the company's proxy, and telemetry to the company's own place."
  }
  assert {
    condition     = output.settings["PLATFORM_MAX_RUNNING_RUNNERS"] == "14" && contains(keys(output.secrets_to_fill), "GITHUB_APP_PRIVATE_KEY")
    error_message = "Single sizes, further settings and secrets are taken from the customer's file."
  }
}

# Previews of apps (CTL-16) come with one line of the customer's file. Without it
# there are none, and nothing else is another than before (settings.json above).
run "without_a_domain_for_them_there_are_no_previews" {
  command = plan
  assert {
    condition     = output.previews_address == null && toset(keys(output.name_servers)) == toset(["nexgile.shop.example", "nexgile-shown.example"]) && !contains(keys(output.settings), "PLATFORM_PREVIEWS_ADDRESS")
    error_message = "No third domain, and the platform says itself that there are no previews."
  }
}

run "previews_of_apps_on_a_domain_of_their_own" {
  command = plan

  override_resource {
    target = module.installation.module.dns_previews[0].aws_acm_certificate.cdn
    values = {
      arn                       = "arn:aws:acm:us-east-1:111111111111:certificate/55555555-5555-5555-5555-555555555555"
      domain_validation_options = [{ domain_name = "*.shop-previews.example", resource_record_name = "_d.shop-previews.example.", resource_record_type = "CNAME", resource_record_value = "_d.acm-validations.aws." }]
    }
  }
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      backup_region      = "eu-west-1"
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      platform_image     = "111111111111.dkr.ecr.eu-central-1.amazonaws.com/nexgile-custshop1/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      runner_image       = "111111111111.dkr.ecr.eu-central-1.amazonaws.com/nexgile-custshop1/cloud-runner@sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 4000
      alert_recipients   = ["it@shop.example"]
      previews_domain    = "shop-previews.example"
    }
  }
  assert {
    condition     = output.previews_address == "https://shop-previews.example" && output.settings["PLATFORM_PREVIEWS_ADDRESS"] == output.previews_address
    error_message = "The edge answers where the platform says that the previews are."
  }
  assert {
    condition     = contains(keys(output.name_servers), "shop-previews.example") && length(output.name_servers) == 3
    error_message = "Whoever owns the domain is told where to delegate it to."
  }
  assert {
    condition     = { for k, v in output.settings : k => v if k != "PLATFORM_PREVIEWS_ADDRESS" } == { for k, v in jsondecode(file("tests/settings.json")) : k => v }
    error_message = "One setting more, and no other one changes."
  }
}

# The guide, "Previews of apps": the zone alone, so that its domain can be delegated
# before anybody waits for a certificate.
run "the_zone_of_the_previews_comes_first" {
  command = plan
  plan_options {
    target = [module.installation.module.dns_previews[0].aws_route53_zone.this]
  }
  variables {
    customer = {
      name               = "shop1"
      account            = "111111111111"
      region             = "eu-central-1"
      zones              = ["eu-central-1a", "eu-central-1b"]
      backup_region      = "eu-west-1"
      domain             = "nexgile.shop.example"
      frames_domain      = "nexgile-shown.example"
      administrators     = ["arn:aws:iam::111111111111:role/installers"]
      platform_image     = "111111111111.dkr.ecr.eu-central-1.amazonaws.com/nexgile-custshop1/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      runner_image       = "111111111111.dkr.ecr.eu-central-1.amazonaws.com/nexgile-custshop1/cloud-runner@sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
      sign_in            = { issuer = "https://sign-in.shop.example", client_id = "nexgile" }
      monthly_budget_usd = 4000
      alert_recipients   = ["it@shop.example"]
      previews_domain    = "shop-previews.example"
    }
  }
}
