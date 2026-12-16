# Tests of envs/production (OPS-02 M4) on mocked AWS and Kubernetes providers:
# no account. Run with `tofu init -backend=false` first. The composition is
# envs/staging's, byte for byte (scripts/__tests__/tofu-modules.test.ts checks
# it); these runs plan it with production's terraform.tfvars. That file leaves
# Aryan's values unset, so the file-level variables below stand in for them
# with test values (account 111111111111, example.invalid), and the first run
# shows the committed file stops the plan.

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
      region = "us-east-2"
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
        node_role_arn = "arn:aws:iam::111111111111:role/nexgile-production-node"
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
      cidr_block = "10.30.32.0/20"
    }
  }
  mock_data "aws_secretsmanager_secret" {
    defaults = {
      kms_key_id = "arn:aws:kms:us-east-2:111111111111:key/11111111-1111-1111-1111-111111111111"
    }
  }
  mock_data "aws_ec2_managed_prefix_list" {
    defaults = {
      id = "pl-0cf0cf0cf0cf0cf0c"
    }
  }
  mock_resource "aws_kms_replica_key" {
    defaults = {
      arn    = "arn:aws:kms:us-west-2:111111111111:key/mrk-11111111111111111111111111111111"
      key_id = "mrk-11111111111111111111111111111111"
    }
  }
  mock_resource "aws_kms_key" {
    defaults = {
      arn    = "arn:aws:kms:us-east-2:111111111111:key/11111111-1111-1111-1111-111111111111"
      key_id = "11111111-1111-1111-1111-111111111111"
    }
  }
  mock_resource "aws_s3_bucket" {
    defaults = {
      arn                         = "arn:aws:s3:::nexgile-production-bucket"
      bucket_regional_domain_name = "nexgile-production-bucket.s3.us-east-2.amazonaws.com"
    }
  }
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::111111111111:role/nexgile-production-platform-api"
    }
  }
  mock_resource "aws_iam_openid_connect_provider" {
    defaults = {
      arn = "arn:aws:iam::111111111111:oidc-provider/token.actions.githubusercontent.com"
    }
  }
  mock_resource "aws_security_group" {
    defaults = {
      id = "sg-0aaaaaaaaaaaaaaaa"
    }
  }
  mock_resource "aws_eks_cluster" {
    defaults = {
      endpoint              = "https://0123456789ABCDEF.gr7.us-east-2.eks.amazonaws.com"
      certificate_authority = [{ data = "LS0tLS1CRUdJTiBDRVJUSUZJQ0FURS0tLS0t" }]
    }
  }
  mock_resource "aws_eip" {
    defaults = {
      public_ip = "192.0.2.10"
    }
  }
  mock_resource "aws_ecr_repository" {
    defaults = {
      repository_url = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-production/image"
    }
  }
  mock_resource "aws_ecs_cluster" {
    defaults = {
      arn = "arn:aws:ecs:us-east-2:111111111111:cluster/nexgile-production-job"
    }
  }
  mock_resource "aws_ecs_task_definition" {
    defaults = {
      arn                  = "arn:aws:ecs:us-east-2:111111111111:task-definition/nexgile-production-job:1"
      arn_without_revision = "arn:aws:ecs:us-east-2:111111111111:task-definition/nexgile-production-job"
    }
  }
  mock_resource "aws_backup_vault" {
    defaults = {
      arn = "arn:aws:backup:us-west-2:111111111111:backup-vault:nexgile-production-postgres-copies"
    }
  }
  mock_resource "aws_db_instance" {
    defaults = {
      address = "nexgile-production-postgres.abcdefghijkl.us-east-2.rds.amazonaws.com"
      arn     = "arn:aws:rds:us-east-2:111111111111:db:nexgile-production-postgres"
      port    = 5432
      master_user_secret = [{
        secret_arn    = "arn:aws:secretsmanager:us-east-2:111111111111:secret:rds!db-0000-AbCdEf"
        kms_key_id    = "arn:aws:kms:us-east-2:111111111111:key/11111111-1111-1111-1111-111111111111"
        secret_status = "active"
      }]
    }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = {
      arn = "arn:aws:logs:us-east-2:111111111111:log-group:/nexgile/production/log-group"
    }
  }
  mock_resource "aws_sns_topic" {
    defaults = {
      arn = "arn:aws:sns:us-east-2:111111111111:nexgile-production-break-glass"
    }
  }
  mock_resource "aws_cloudwatch_event_rule" {
    defaults = {
      arn = "arn:aws:events:us-east-2:111111111111:rule/nexgile-production-break-glass-assumed"
    }
  }
  mock_resource "aws_secretsmanager_secret" {
    defaults = {
      arn = "arn:aws:secretsmanager:us-east-2:111111111111:secret:nexgile/production/secret-AbCdEf"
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
      arn = "arn:aws:elasticloadbalancing:us-east-2:111111111111:loadbalancer/app/nexgile-production-platform-api/0123456789abcdef"
    }
  }
  mock_resource "aws_lb_target_group" {
    defaults = {
      arn = "arn:aws:elasticloadbalancing:us-east-2:111111111111:targetgroup/nexgile-production-platform-api/0123456789abcdef"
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
      arn = "arn:aws:cloudfront::111111111111:function/nexgile-production-headers"
    }
  }
  mock_resource "aws_wafv2_web_acl" {
    defaults = {
      arn = "arn:aws:wafv2:us-east-1:111111111111:global/webacl/nexgile-production-web/00000000-0000-0000-0000-000000000000"
    }
  }
  mock_resource "aws_wafv2_ip_set" {
    defaults = {
      arn = "arn:aws:wafv2:us-east-1:111111111111:global/ipset/nexgile-production-edge-exempt/00000000-0000-0000-0000-000000000000"
    }
  }
}

mock_provider "kubernetes" {}

# Certificates: CloudFront takes them only from us-east-1, the load balancer
# only from the environment's region.
# The mock gives every IAM role one ARN; access checks that the role it lets
# into the cluster for the launch check is ci-access's.
override_resource {
  target = module.ci_access.aws_iam_role.launch_status
  values = {
    arn = "arn:aws:iam::111111111111:role/nexgile-production-launch-status"
  }
}
override_resource {
  target = module.ci_access.aws_iam_role.drift
  values = {
    arn = "arn:aws:iam::111111111111:role/nexgile-production-drift"
  }
}
override_resource {
  target = module.dns.aws_acm_certificate.this
  values = {
    arn                       = "arn:aws:acm:us-east-2:111111111111:certificate/22222222-2222-2222-2222-222222222222"
    domain_validation_options = [{ domain_name = "api-origin.cloud.nexgile.com", resource_record_name = "_a.api-origin.cloud.nexgile.com.", resource_record_type = "CNAME", resource_record_value = "_a.acm-validations.aws." }]
  }
}
override_resource {
  target = module.dns.aws_acm_certificate.cdn
  values = {
    arn                       = "arn:aws:acm:us-east-1:111111111111:certificate/33333333-3333-3333-3333-333333333333"
    domain_validation_options = [{ domain_name = "app.cloud.nexgile.com", resource_record_name = "_b.app.cloud.nexgile.com.", resource_record_type = "CNAME", resource_record_value = "_b.acm-validations.aws." }]
  }
}
override_resource {
  target = module.dns_frames.aws_acm_certificate.cdn
  values = {
    arn                       = "arn:aws:acm:us-east-1:111111111111:certificate/44444444-4444-4444-4444-444444444444"
    domain_validation_options = [{ domain_name = "frames.nexgileaicore.com", resource_record_name = "_c.frames.nexgileaicore.com.", resource_record_type = "CNAME", resource_record_value = "_c.acm-validations.aws." }]
  }
}

# A mocked provider gives every instance of a resource the same id, so two
# subnets or two secrets would look like one: these instances get the ids AWS
# would give them.
override_resource {
  target = module.network.aws_subnet.private[0]
  values = { id = "subnet-0private00000000000a" }
}
override_resource {
  target = module.network.aws_subnet.private[1]
  values = { id = "subnet-0private00000000000b" }
}
override_resource {
  target = module.network.aws_subnet.runner[0]
  values = { id = "subnet-0runner000000000000a" }
}
override_resource {
  target = module.network.aws_subnet.runner[1]
  values = { id = "subnet-0runner000000000000b" }
}
override_resource {
  target = module.network.aws_subnet.public[0]
  values = { id = "subnet-0public000000000000a" }
}
override_resource {
  target = module.network.aws_subnet.public[1]
  values = { id = "subnet-0public000000000000b" }
}
override_resource {
  target = module.network.aws_eip.nat[0]
  values = { public_ip = "192.0.2.10" }
}
override_resource {
  target = module.network.aws_eip.nat[1]
  values = { public_ip = "192.0.2.11" }
}
override_resource {
  target = module.secrets.aws_secretsmanager_secret.this["INTERNAL_TLS_CERT"]
  values = { arn = "arn:aws:secretsmanager:us-east-2:111111111111:secret:nexgile/production/INTERNAL_TLS_CERT-LLLLLL" }
}
override_resource {
  target = module.secrets.aws_secretsmanager_secret.this["INTERNAL_TLS_KEY"]
  values = { arn = "arn:aws:secretsmanager:us-east-2:111111111111:secret:nexgile/production/INTERNAL_TLS_KEY-MMMMMM" }
}

# Stand-ins for Aryan's values (test values only), and PLT-01's image.
variables {
  web_headers_files = {
    app    = "../../modules/cdn-static-site/aws/tests/fixtures/web/_headers.json"
    frames = "../../modules/cdn-static-site/aws/tests/fixtures/frames/_headers.json"
  }
  account_id = "111111111111"
  api        = { image = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-production/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", cpu = 1, memory_mb = 2048, min_instances = 2, max_instances = 10, max_running_runners = 300 }
  cluster = {
    kubernetes_version = "1.37"
    admin_identities   = ["arn:aws:iam::111111111111:role/nexgile-break-glass"]
  }
  monthly_budget_usd = 2000
  alert_recipients   = ["ops@example.invalid"]
  backups = {
    image         = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-production/cloud-backup@sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
    otlp_endpoint = "https://otlp.example.invalid"
    dr_drill      = false
  }
}

run "the_committed_values_wait_for_aryan" {
  command = plan
  # terraform.tfvars as committed: no account, admin roles, budget or alert
  # recipients yet. (A missing image is refused by api-service's own rule,
  # which its contract tests cover.)
  variables {
    account_id = null
    cluster = {
      kubernetes_version = "1.37"
      admin_identities   = []
    }
    monthly_budget_usd = null
    alert_recipients   = []
  }
  expect_failures = [var.account_id, var.cluster, var.monthly_budget_usd, var.alert_recipients]
}

# The first apply (README): the base, before PLT-01's image exists and before
# the cluster's Kubernetes API can be read. Nothing it creates needs the image.
run "the_first_apply_creates_the_base_without_the_image" {
  command = plan
  plan_options {
    target = [
      module.budgets,
      module.cluster,
      module.registry,
      module.secrets.aws_secretsmanager_secret.this,
      module.secrets.aws_secretsmanager_secret_policy.this,
      module.dns.aws_route53_zone.this,
      module.dns_frames.aws_route53_zone.this,
    ]
  }
  variables {
    api = { image = null, cpu = 1, memory_mb = 2048, min_instances = 2, max_instances = 10, max_running_runners = 300 }
  }

  assert {
    condition     = output.cluster_id == "nexgile-production" && length(output.registry_urls) == 3
    error_message = "The first apply gives the cluster and the registry PLT-01's image is pushed to."
  }
}

run "production_runs_on_aws_in_us_east_2_with_d2s_domains" {
  command = plan

  assert {
    condition     = output.app_url == "https://app.cloud.nexgile.com" && output.frames_url == "https://frames.nexgileaicore.com"
    error_message = "D2's domains: the app on app.cloud.nexgile.com, the frames on their own registrable domain."
  }
  assert {
    condition     = startswith(module.dns.certificate_ids["app.cloud.nexgile.com"], "arn:aws:acm:us-east-1:") && startswith(module.dns.certificate_ids["api-origin.cloud.nexgile.com"], "arn:aws:acm:us-east-2:") && startswith(module.dns_frames.certificate_ids["frames.nexgileaicore.com"], "arn:aws:acm:us-east-1:")
    error_message = "The app and frames hosts are certified in us-east-1 for CloudFront, platform-api's origin host in the environment's region for its load balancer."
  }
  assert {
    condition     = output.cluster_id == "nexgile-production" && module.cluster.namespaces.runners == "nexgile-runners" && module.runner_hosts.runner_settings.namespace == "nexgile-runners"
    error_message = "One EKS cluster, nexgile-production, which platform-api and the runners share; the runners keep to their own namespace."
  }
  assert {
    condition     = output.deploy_role_id != "" && module.ci_access.oidc_subject == "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:production"
    error_message = "The deploy role trusts only this repository's production jobs."
  }
  assert {
    condition     = length(module.budgets.alerts) == 4 && contains([for a in module.budgets.alerts : a.amount_usd], 2000)
    error_message = "The budget is the one Aryan sets, with alerts at 50, 80 and 100 percent and on the forecast."
  }
}

run "until_aryan_names_people_only_the_launch_check_starts_a_task" {
  command = plan

  assert {
    condition     = module.access.operator_role_id == "" && module.access.support_role_id == "" && jsonencode(module.access.task_commands) == jsonencode({ "nexgile:launch-status" = [{ command = ["bun", "scripts/launch-status.ts"], args = false }] })
    error_message = "With no operator or support named (#580), nobody takes those roles and only the launch-status role starts a task: the launch status."
  }
  assert {
    condition     = module.access.break_glass_alert_id == "arn:aws:sns:us-east-2:111111111111:nexgile-production-break-glass"
    error_message = "Taking the break-glass role raises the alert on the environment's topic, which the ops email and OPS-04's paging take."
  }
}

run "the_people_aryan_names_take_the_operator_and_support_roles" {
  command = plan
  variables {
    access = {
      operator_principals = ["arn:aws:iam::111111111111:role/aws-reserved/sso.amazonaws.com/us-east-2/AWSReservedSSO_NexgileOperator_0123456789abcdef"]
      support_principals  = ["arn:aws:iam::111111111111:role/aws-reserved/sso.amazonaws.com/us-east-2/AWSReservedSSO_NexgileSupport_0123456789abcdef"]
    }
  }

  assert {
    condition     = module.access.operator_role_id != "" && module.access.support_role_id != "" && sort(keys(module.access.task_commands)) == tolist(["nexgile:launch-status", "nexgile:operators"])
    error_message = "Operators and support get their roles; operators start the admin command and the launch status."
  }
}

run "the_database_is_private_and_reached_only_by_platform_api" {
  command = plan

  assert {
    condition     = !module.postgres.publicly_accessible && module.postgres.port == 5432 && output.database_endpoint == "nexgile-production-postgres.abcdefghijkl.us-east-2.rds.amazonaws.com"
    error_message = "PostgreSQL is never public; the role bootstrap reads its address from the environment's outputs."
  }
}

run "platform_api_reads_its_secrets_as_files_and_serves_tls_inside" {
  command = plan

  assert {
    condition     = module.api.environment["NEXGILE_ENV"] == "production" && module.api.environment["PLATFORM_PUBLIC_URL"] == "https://app.cloud.nexgile.com" && module.api.environment["DATABASE_URL_FILE"] == "/run/secrets/nexgile/DATABASE_URL"
    error_message = "platform-api gets NEXGILE_ENV=production, the app's origin, and its secrets as files."
  }
  assert {
    condition     = module.api.environment["OBJECT_STORAGE_REGION"] == "us-east-2" && module.api.environment["OBJECT_STORAGE_BUCKET"] == "nexgile-production-objects" && module.api.environment["OBJECT_STORAGE_EXPORTS_BUCKET"] == "nexgile-production-exports" && module.api.environment["OBJECT_STORAGE_PUBLIC_ENDPOINT"] == "https://s3.us-east-2.amazonaws.com"
    error_message = "platform-api's s3 driver signs for the buckets' region (object-storage's driver_settings; its default is us-east-1)."
  }
  assert {
    condition     = module.api.environment["PLATFORM_INTERNAL_TLS_CERT"] == "/run/secrets/nexgile/INTERNAL_TLS_CERT" && module.api.environment["PLATFORM_INTERNAL_TLS_KEY"] == "/run/secrets/nexgile/INTERNAL_TLS_KEY" && !contains(keys(module.api.environment), "PLATFORM_INTERNAL_PLAINTEXT_OK")
    error_message = "D2: the internal listener serves TLS in production, and PLATFORM_INTERNAL_PLAINTEXT_OK is never set."
  }
  assert {
    condition     = !contains(keys(module.api.environment), "DATABASE_MIGRATOR_URL_FILE") && alltrue([for k, m in module.api.secret_mounts : m.as == "file"])
    error_message = "platform-api never gets the migrator's credentials, and every secret is a file."
  }
  assert {
    condition     = module.api.public_url == "https://api-origin.cloud.nexgile.com" && startswith(module.api.load_balancer.id, "arn:aws:elasticloadbalancing:us-east-2:")
    error_message = "The CDN reaches platform-api's load balancer at api-origin.<domain>, by the load balancer's ARN (a VPC origin)."
  }
}

run "platform_api_takes_the_settings_other_owners_give_but_never_over_the_compositions" {
  command = plan
  variables {
    api = {
      image               = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-production/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      cpu                 = 1
      memory_mb           = 2048
      min_instances       = 2
      max_instances       = 10
      max_running_runners = 300
      settings = {
        PLATFORM_EMAIL_FROM = "Nexgile <no-reply@production.example.invalid>"
        PLATFORM_PUBLIC_URL = "https://elsewhere.example.invalid"
      }
    }
  }

  assert {
    condition     = module.api.environment["PLATFORM_EMAIL_FROM"] == "Nexgile <no-reply@production.example.invalid>" && module.api.environment["PLATFORM_PUBLIC_URL"] == "https://app.cloud.nexgile.com"
    error_message = "api.settings reach platform-api, but never replace a setting the composition makes."
  }
}

run "workspaces_wait_for_the_runner_image" {
  command = plan

  assert {
    condition     = alltrue([for k in keys(module.api.environment) : !startswith(k, "RUNNER_K8S_") && !startswith(k, "RUNNER_TLS_") && k != "RUNNER_IMAGE"])
    error_message = "Without api.runner_image platform-api gets no setting of the kubernetes runner provider, so the provider stays unset (config.ts) and platform-api starts."
  }
  assert {
    condition     = !contains(keys(module.secrets.secret_refs), "RUNNER_TLS_CA") && !contains(keys(module.secrets.secret_refs), "RUNNER_TLS_CA_KEY")
    error_message = "Without api.runner_image there is no entry for the runner CA: platform-api does not start on an empty secret."
  }
}

run "a_runner_image_turns_the_runner_provider_on" {
  command = plan
  variables {
    api = {
      image               = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-production/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      runner_image        = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-production/cloud-runner@sha256:fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210"
      cpu                 = 1
      memory_mb           = 2048
      min_instances       = 2
      max_instances       = 10
      max_running_runners = 300
    }
  }

  assert {
    condition     = module.api.environment["RUNNER_IMAGE"] == "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-production/cloud-runner@sha256:fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210" && module.api.environment["RUNNER_K8S_NAMESPACE"] == "nexgile-runners" && module.api.environment["RUNNER_K8S_REGION"] == "us-east-2"
    error_message = "OPS-11: platform-api gets the runner image by digest, the runners' namespace and the region."
  }
  assert {
    condition     = module.api.environment["RUNNER_K8S_VOLUME_KEY_ID"] == module.kms.key_ids["data"] && module.runner_hosts.volume_policy.encrypted_with == module.kms.key_ids["data"]
    error_message = "RUNNER_K8S_VOLUME_KEY_ID is the key runner-hosts' storage class encrypts workspace volumes with."
  }
  assert {
    condition     = module.api.environment["RUNNER_K8S_PLATFORM_URL"] == "https://${module.api.internal_address}"
    error_message = "A runner reaches platform-api's internal listener at api-service's internal_address, over TLS."
  }
  assert {
    condition     = !contains(keys(module.api.environment), "RUNNER_K8S_GUEST_USER_NAMESPACES") && !module.runner_hosts.runner_settings.guest_user_namespaces
    error_message = "Production leaves the guest kernel's privileged init container off until OPS-11's owner has reviewed it (#437); its runners' namespace stays at restricted."
  }
  assert {
    condition     = module.api.environment["RUNNER_TLS_CA_FILE"] == "/run/secrets/nexgile/RUNNER_TLS_CA" && module.api.environment["RUNNER_TLS_CA_KEY_FILE"] == "/run/secrets/nexgile/RUNNER_TLS_CA_KEY"
    error_message = "platform-api reads the internal CA's certificate and key as files."
  }
  assert {
    condition     = contains(keys(module.secrets.secret_refs), "RUNNER_TLS_CA") && contains(keys(module.secrets.secret_refs), "RUNNER_TLS_CA_KEY") && module.api.secret_mounts["RUNNER_TLS_CA_KEY"].as == "file"
    error_message = "The runner CA's certificate and key are secrets of the environment, mounted as files."
  }
}

run "a_runner_image_must_be_the_cloud_runner_by_digest" {
  command = plan
  variables {
    api = {
      image               = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-production/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      runner_image        = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-production/cloud-runner:latest"
      cpu                 = 1
      memory_mb           = 2048
      min_instances       = 2
      max_instances       = 10
      max_running_runners = 300
    }
  }
  expect_failures = [var.api]
}

run "production_runs_with_its_collector" {
  command = plan
  variables {
    telemetry = false
  }
  expect_failures = [var.telemetry]
}

run "the_cdn_routes_the_api_and_enforces_the_edge" {
  command = plan

  assert {
    condition     = [for r in module.cdn_app.routes : r.path_pattern] == ["/api/*", "/mcp", "/.well-known/*"] && alltrue([for r in module.cdn_app.routes : r.origin_url == module.api.public_url]) && length(module.cdn_frames.routes) == 0
    error_message = "The app host routes the API paths to platform-api; the frames host routes nothing."
  }
  assert {
    condition     = module.api.edge.rate_limit.requests == 1200 && module.api.edge.max_body.bytes == 52428800 && length(module.api.edge.rate_limit.exempt_cidrs) == 0
    error_message = "OPS-13's edge: 1,200 requests a minute per IP and 50 MB bodies, and production exempts nobody."
  }
  assert {
    condition     = module.cdn_app.minimum_tls_version == "1.2" && contains(module.cdn_frames.removed_response_headers, "Set-Cookie") && length(module.cdn_app.removed_response_headers) == 0
    error_message = "TLS 1.2 or later at the CDN; the frames origin never sets a cookie (WEB-13)."
  }
}

run "runners_run_in_nitro_sandboxes_in_their_own_subnets" {
  command = plan

  assert {
    condition     = module.runner_hosts.runner_settings.isolation == "microvm" && module.runner_hosts.runner_settings.runtime_class == "isolated-sandbox" && !module.runner_hosts.runner_settings.user_namespaces
    error_message = "D2: one Nitro Sandbox (microVM) per runner pod, through EKS Auto Mode's isolated-sandbox."
  }
  assert {
    condition     = toset(module.runner_hosts.network_rules.dns_refused_zones) == toset(["cluster.local", "us-east-2.compute.internal"]) && alltrue([for c in ["10.30.0.0/20", "10.30.16.0/20"] : contains(module.runner_hosts.network_rules.egress_denied_cidrs, c)])
    error_message = "Runners resolve no internal zone and reach neither the database's nor platform-api's subnets."
  }
}

run "the_cluster_api_is_never_open_to_everyone" {
  command = plan
  variables {
    cluster_api_allowed_cidrs = ["0.0.0.0/0"]
  }
  expect_failures = [var.cluster_api_allowed_cidrs]
}

run "the_frames_never_share_the_apps_registrable_domain" {
  command = plan
  variables {
    frames_domain = "frames.cloud.nexgile.com"
  }
  expect_failures = [var.frames_domain]
}

run "only_an_environment_of_d2_is_accepted" {
  command = plan
  variables {
    env = "dev"
  }
  expect_failures = [var.env]
}

run "an_account_id_is_twelve_digits" {
  command = plan
  variables {
    account_id = "nexgile-production"
  }
  expect_failures = [var.account_id]
}

# Production's own rules (OPS-02 step 3, OPS-11, OPS-13): the same variables
# as staging, refused where production needs more.
run "production_refuses_a_database_without_a_standby" {
  command = plan
  variables {
    postgres = { instance_size = "db.m7g.xlarge", storage_gb = 100, max_storage_gb = 500, ha = false }
  }
  expect_failures = [var.postgres]
}

run "production_runs_two_platform_api_instances_at_least" {
  command = plan
  variables {
    api = { image = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-production/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", cpu = 1, memory_mb = 2048, min_instances = 1, max_instances = 10, max_running_runners = 300 }
  }
  expect_failures = [var.api]
}

run "production_lets_nobody_past_the_edge_limit" {
  command = plan
  variables {
    api = { image = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-production/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef", cpu = 1, memory_mb = 2048, min_instances = 2, max_instances = 10, max_running_runners = 300, edge_allowed_cidrs = ["198.51.100.0/24"] }
  }
  expect_failures = [var.api]
}

run "production_keeps_two_runner_hosts" {
  command = plan
  variables {
    runner_hosts = {
      host_size          = "16-vcpu-64-gb"
      min_hosts          = 1
      max_hosts          = 20
      warm_pool          = 0
      runtime            = { isolation = "microvm", runtime_class = "isolated-sandbox", user_namespaces = false }
      internal_dns_zones = ["cluster.local", "us-east-2.compute.internal"]
    }
  }
  expect_failures = [var.runner_hosts]
}

# OPS-06: the daily dump at 02:00 UTC; production's drills run from the DR
# account (#580 A), so it has no drill job or workflow role.
run "the_database_is_dumped_daily_without_a_drill_role" {
  command = plan

  assert {
    condition     = module.backup_dump[0].job_id == "nexgile-production-backup-dump"
    error_message = "The dump job is nexgile-production-backup-dump."
  }
  assert {
    condition     = output.backup_jobs.drill_job == null && output.backup_jobs.drill_role_arn == ""
    error_message = "Production has no DR drill job or workflow role."
  }
}

run "production_refuses_a_drill_role" {
  command = plan
  variables {
    backups = {
      image         = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-production/cloud-backup@sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
      otlp_endpoint = "https://otlp.example.invalid"
      dr_drill      = true
    }
  }
  expect_failures = [var.backups]
}

run "production_refuses_to_skip_the_daily_dump" {
  command = plan
  variables {
    backups = {
      image         = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-production/cloud-backup@sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
      otlp_endpoint = "https://otlp.example.invalid"
      dump          = false
    }
  }
  expect_failures = [var.backups]
}

run "production_refuses_to_run_without_backups" {
  command = plan
  variables {
    backups = {
      image         = "111111111111.dkr.ecr.us-east-2.amazonaws.com/nexgile-production/cloud-backup@sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
      otlp_endpoint = "https://otlp.example.invalid"
      copies        = false
      snapshots     = false
    }
  }
  expect_failures = [var.backups]
}

run "production_keeps_a_nat_gateway_per_zone" {
  command = plan

  assert {
    condition     = var.nat_gateways == "per-zone" && length(module.network.nat_egress_ips) == 2
    error_message = "Production has a NAT gateway and a fixed egress address in each zone."
  }
}

run "production_refuses_one_nat_gateway" {
  command = plan
  variables {
    nat_gateways = "one"
  }
  expect_failures = [var.nat_gateways]
}

run "keys_and_secrets_have_copies_in_the_backup_region" {
  command = plan

  assert {
    condition     = toset(keys(module.kms.replica_key_ids)) == toset(["data", "workspace-secrets", "backups"])
    error_message = "Every key has a replica in the backup region (OPS-06), so a region loss keeps the organisation keys readable."
  }
  assert {
    condition     = alltrue([for s in module.secrets.secret_refs : s != ""]) && length(module.secrets.secret_refs) > 0
    error_message = "The secrets exist."
  }
}

run "the_drift_role_reads_the_cluster_as_its_own_group" {
  command = plan

  assert {
    condition     = output.drift_role_id == "arn:aws:iam::111111111111:role/nexgile-production-drift" && module.access.kubernetes_groups["drift"] == "nexgile:drift"
    error_message = "OPS-03's drift role is ci-access's, and the access module lets it into the cluster as nexgile:drift, which only reads the kept objects."
  }
}
