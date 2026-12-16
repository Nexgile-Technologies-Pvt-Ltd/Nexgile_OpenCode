# Contract tests of the api-service module (OPS-02 M1): no cloud account
# needed. The default variables are platform-api in production.

variables {
  env           = "production"
  cluster_id    = "nexgile-production"
  image         = "registry.stub.invalid/nexgile-production/platform-api@sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
  cpu           = 1
  memory_mb     = 2048
  min_instances = 2
  max_instances = 10
  subnet_ids    = ["stub-production-private-a", "stub-production-private-b"]
  env_vars = {
    PLATFORM_PUBLIC_URL      = "https://app.example.com"
    PLATFORM_ALLOWED_ORIGINS = "https://app.example.com"
    OBJECT_STORAGE_BUCKET    = "nexgile-production-objects"
    GITHUB_API_URL           = "https://api.github.com"
  }
  secret_refs = {
    DATABASE_URL            = { ref = "stub-secret:nexgile/production/DATABASE_URL" }
    PLATFORM_OPERATOR_TOKEN = { ref = "stub-secret:nexgile/production/PLATFORM_OPERATOR_TOKEN" }
    PLATFORM_SMTP_URL       = { ref = "stub-secret:nexgile/production/PLATFORM_SMTP_URL", as = "env" }
  }
  internal_allowed_subnet_ids = ["stub-production-runners-a"]
  internal_tls = {
    cert_ref = "stub-secret:nexgile/production/INTERNAL_TLS_CERT"
    key_ref  = "stub-secret:nexgile/production/INTERNAL_TLS_KEY"
  }
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "platform_api_in_production" {
  command = plan

  assert {
    condition     = output.public_url != null && output.internal_address == "platform-api.production.internal.stub.invalid:8081" && output.service_identity != ""
    error_message = "Every output of the contract must be present; the internal listener is on 8081."
  }
  assert {
    condition     = output.environment["NEXGILE_ENV"] == "production" && output.environment["PLATFORM_PUBLIC_URL"] == "https://app.example.com"
    error_message = "NEXGILE_ENV comes from env and plain settings pass through."
  }
  assert {
    condition     = output.environment["DATABASE_URL_FILE"] == "/run/secrets/nexgile/DATABASE_URL" && !contains(keys(output.environment), "DATABASE_URL")
    error_message = "Secrets mounted as files appear only as <NAME>_FILE paths."
  }
  assert {
    condition     = output.environment["PLATFORM_PORT"] == "8080" && output.environment["PLATFORM_INTERNAL_PORT"] == "8081" && output.environment["PLATFORM_HOST"] == "0.0.0.0" && output.environment["PLATFORM_INTERNAL_HOST"] == "0.0.0.0" && output.environment["PLATFORM_INTERNAL_ALLOW_ALL_INTERFACES"] == "1"
    error_message = "The service listens on the ports the module routes to, on the pod's interfaces; the NetworkPolicy keeps the internal one private."
  }
  assert {
    condition     = output.secret_mounts["PLATFORM_SMTP_URL"].path == null && !contains(keys(output.environment), "PLATFORM_SMTP_URL_FILE")
    error_message = "A secret injected as env has no file path."
  }
  assert {
    condition     = output.health_check.liveness_path == "/healthz" && output.health_check.readiness_path == "/readyz"
    error_message = "The load balancer probes PLT-01's health paths."
  }
  assert {
    condition     = output.environment["PLATFORM_INTERNAL_TLS_CERT"] == "/run/secrets/nexgile/INTERNAL_TLS_CERT" && output.environment["PLATFORM_INTERNAL_TLS_KEY"] == "/run/secrets/nexgile/INTERNAL_TLS_KEY" && output.secret_mounts["INTERNAL_TLS_KEY"].ref == var.internal_tls.key_ref && output.secret_mounts["INTERNAL_TLS_KEY"].as == "file"
    error_message = "The internal listener's certificate and key are mounted as files, and platform-api gets their paths (D2: TLS on the internal listener)."
  }
  assert {
    condition     = !contains(keys(output.environment), "INTERNAL_TLS_KEY_FILE") && !contains(keys(output.environment), "PLATFORM_INTERNAL_PLAINTEXT_OK")
    error_message = "No <NAME>_FILE for the TLS mounts, and never plain HTTP on the internal listener."
  }
}

run "platform_api_without_internal_tls_is_refused" {
  command = plan
  variables {
    internal_tls = null
  }
  expect_failures = [var.internal_tls]
}

run "a_secret_named_like_a_tls_mount_is_refused" {
  command = plan
  variables {
    secret_refs = { INTERNAL_TLS_KEY = { ref = "stub-secret:nexgile/production/OTHER" } }
  }
  expect_failures = [var.secret_refs]
}

run "knowledge_extract_service_is_private_without_egress_or_database" {
  command = plan
  variables {
    name            = "knowledge-extract"
    public          = false
    internet_egress = false
    database_access = false
    allowed_callers = ["stub-identity:production:platform-api"]
    env_vars        = { KNOWLEDGE_EXTRACT_MODE = "service" }
    secret_refs     = { KNOWLEDGE_EXTRACT_TOKEN = { ref = "stub-secret:nexgile/production/KNOWLEDGE_EXTRACT_TOKEN" } }
    internal_tls    = null
  }

  assert {
    condition     = output.public_url == null && keys(output.secret_mounts) == ["KNOWLEDGE_EXTRACT_TOKEN"]
    error_message = "The extract service has no public URL and holds only its token."
  }
  assert {
    condition     = output.edge == null
    error_message = "A service that is not public has no edge rule."
  }
}

run "private_service_without_callers_is_refused" {
  command = plan
  variables {
    public = false
  }
  expect_failures = [var.allowed_callers]
}

run "one_instance_in_production_is_refused" {
  command = plan
  variables {
    min_instances = 1
  }
  expect_failures = [var.min_instances]
}

run "one_instance_in_staging_is_allowed" {
  command = plan
  variables {
    env           = "staging"
    min_instances = 1
    max_instances = 2
  }
}

run "image_by_tag_is_refused" {
  command = plan
  variables {
    image = "registry.stub.invalid/nexgile-production/platform-api:latest"
  }
  expect_failures = [var.image]
}

run "secret_named_setting_in_env_vars_is_refused" {
  command = plan
  variables {
    env_vars = { GITHUB_APP_WEBHOOK_SECRET = "x" }
  }
  expect_failures = [var.env_vars]
}

run "a_key_id_in_env_vars_is_refused" {
  # An access key's id is half of a credential.
  command = plan
  variables {
    env_vars = { AWS_ACCESS_KEY_ID = "x" }
  }
  expect_failures = [var.env_vars]
}

run "the_workspace_volume_key_id_is_a_setting" {
  # OPS-11: RUNNER_K8S_VOLUME_KEY_ID names the key that encrypts workspace
  # volumes (an ARN on AWS); platform-api records it on each volume claim.
  command = plan
  variables {
    env_vars = { RUNNER_K8S_VOLUME_KEY_ID = "arn:aws:kms:us-east-2:000000000000:key/00000000-0000-0000-0000-000000000000" }
  }
  assert {
    condition     = output.environment["RUNNER_K8S_VOLUME_KEY_ID"] == "arn:aws:kms:us-east-2:000000000000:key/00000000-0000-0000-0000-000000000000"
    error_message = "RUNNER_K8S_VOLUME_KEY_ID must reach platform-api as a plain setting."
  }
}

run "database_url_in_env_vars_is_refused" {
  command = plan
  variables {
    env_vars = { DATABASE_URL = "postgres://app@db/nexgile" }
  }
  expect_failures = [var.env_vars]
}

run "password_inside_a_url_is_refused" {
  command = plan
  variables {
    env_vars = { UPSTREAM = "https://user:hunter2@example.com" }
  }
  expect_failures = [var.env_vars]
}

run "private_key_value_is_refused" {
  # Built from parts so this file never holds a key-looking literal.
  command = plan
  variables {
    env_vars = { SOME_SETTING = join("", ["-----", "BEGIN PRIVATE KEY", "-----"]) }
  }
  expect_failures = [var.env_vars]
}

run "same_name_as_setting_and_secret_is_refused" {
  command = plan
  variables {
    env_vars    = { PLATFORM_OPERATOR_HINT = "a" }
    secret_refs = { PLATFORM_OPERATOR_HINT = { ref = "stub-secret:x" } }
  }
  expect_failures = [var.secret_refs]
}

run "internal_port_equal_to_public_port_is_refused" {
  command = plan
  variables {
    internal_port = 8080
  }
  expect_failures = [var.internal_port]
}

run "short_idle_timeout_is_refused" {
  command = plan
  variables {
    lb_idle_timeout_seconds = 30
  }
  expect_failures = [var.lb_idle_timeout_seconds]
}

run "open_internal_listener_is_refused" {
  command = plan
  variables {
    internal_allowed_subnet_ids = ["0.0.0.0/0"]
  }
  expect_failures = [var.internal_allowed_subnet_ids]
}

run "max_below_min_is_refused" {
  command = plan
  variables {
    max_instances = 1
  }
  expect_failures = [var.max_instances]
}

# OPS-13 step 5: the edge in front of platform-api.

run "edge_limits_by_default" {
  command = plan

  assert {
    condition     = output.edge.rate_limit.requests == 1200 && output.edge.rate_limit.window_seconds == 60 && output.edge.rate_limit.key == "client_ip" && output.edge.rate_limit.paths == "/*"
    error_message = "One client IP may send 1,200 requests per minute across all paths."
  }
  assert {
    condition     = output.edge.max_body.bytes == 52428800 && output.edge.max_body.status == 413 && output.edge.rate_limit.status == 429
    error_message = "Bodies over 50 MB are refused with 413; requests over the limit with 429."
  }
  assert {
    condition     = length(output.edge.rate_limit.exempt_cidrs) == 0
    error_message = "No address is exempt by default."
  }
}

run "edge_limit_looser_than_1200_is_refused" {
  command = plan
  variables {
    edge_rate_limit_per_minute = 1500
  }
  expect_failures = [var.edge_rate_limit_per_minute]
}

run "edge_body_over_50_mb_is_refused" {
  command = plan
  variables {
    edge_max_body_mb = 100
  }
  expect_failures = [var.edge_max_body_mb]
}

run "load_test_addresses_in_staging_are_exempt" {
  command = plan
  variables {
    env                = "staging"
    min_instances      = 1
    max_instances      = 2
    edge_allowed_cidrs = ["203.0.113.10/32", "2001:db8::/64"]
  }

  assert {
    condition     = output.edge.rate_limit.exempt_cidrs == tolist(["203.0.113.10/32", "2001:db8::/64"]) && output.edge.max_body.bytes == 52428800
    error_message = "Staging's load-test generators skip the rate limit, not the body limit."
  }
}

run "load_test_addresses_in_production_are_refused" {
  command = plan
  variables {
    edge_allowed_cidrs = ["203.0.113.10/32"]
  }
  expect_failures = [var.edge_allowed_cidrs]
}

run "open_range_past_the_edge_is_refused" {
  command = plan
  variables {
    env                = "staging"
    min_instances      = 1
    max_instances      = 2
    edge_allowed_cidrs = ["0.0.0.0/0"]
  }
  expect_failures = [var.edge_allowed_cidrs]
}

run "the_cdn_reaches_the_load_balancer_by_its_origin_host" {
  command = plan
  variables {
    origin_host_name = "api-origin.example.com"
    certificate_id   = "stub-certificate:api-origin.example.com"
    identity         = { id = "stub-identity:production:platform-api-storage" }
  }

  assert {
    condition     = output.public_url == "https://api-origin.example.com" && output.load_balancer.id == "stub-load-balancer:production:platform-api"
    error_message = "public_url is the origin host, and the CDN gets the load balancer."
  }
}

run "a_port_in_env_vars_never_moves_the_listener" {
  command = plan
  variables {
    port     = 9080
    env_vars = { PLATFORM_PORT = "1234", PLATFORM_INTERNAL_HOST = "127.0.0.1" }
  }

  assert {
    condition     = output.environment["PLATFORM_PORT"] == "9080" && output.health_check.port == 9080 && output.environment["PLATFORM_INTERNAL_HOST"] == "0.0.0.0"
    error_message = "The module's port wins over env_vars."
  }
}

run "an_origin_host_without_its_certificate_is_refused" {
  command = plan
  variables {
    origin_host_name = "api-origin.example.com"
  }
  expect_failures = [var.certificate_id]
}

run "an_origin_host_that_is_not_a_host_name_is_refused" {
  command = plan
  variables {
    origin_host_name = "https://api-origin.example.com"
    certificate_id   = "stub-certificate:api-origin.example.com"
  }
  expect_failures = [var.origin_host_name]
}

run "a_wildcard_identity_is_refused" {
  command = plan
  variables {
    identity = { id = "*" }
  }
  expect_failures = [var.identity]
}

run "a_service_without_its_cluster_is_refused" {
  command = plan
  variables {
    cluster_id = " "
  }
  expect_failures = [var.cluster_id]
}
