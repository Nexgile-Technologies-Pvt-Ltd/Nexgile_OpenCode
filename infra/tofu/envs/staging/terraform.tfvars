# Nexgile's staging environment (D2: AWS us-east-2, backups in us-west-2).
# Sizes are OPS-02 step 3's Proposed ones until OPS-08 measures them. The
# values left null or empty are Aryan's (#378); the plan stops until each is set.
cloud         = "aws"
env           = "staging"
region        = "us-east-2"
backup_region = "us-west-2"
account_id    = null # nexgile-staging's account id
tags = {
  "nexgile:owner"       = "platform"
  "nexgile:cost-center" = "cloud"
}

# D2: staging's <domain>, delegated by Aryan to the zone dns-tls creates, and
# the frames origin under the proposed separate domain, which Aryan registers.
domain        = "staging.cloud.nexgile.com"
frames_domain = "staging.nexgileusercontent.com"

cidr  = "10.20.0.0/16"
zones = ["us-east-2a", "us-east-2b"]

# 2 vCPU, 8 GB, 50 GB, one zone.
postgres = { instance_size = "db.t4g.large", storage_gb = 50, ha = false }

# image: set in M3 to PLT-01's image by digest (then OPS-03's pipeline).
# settings: M3 adds PLATFORM_OIDC_CLIENT_ID, GITHUB_APP_ID, GITHUB_APP_SLUG,
# GITHUB_APP_CLIENT_ID and PLATFORM_EMAIL_FROM, which platform-api requires.
# OPS-08 (docs/cloud/capacity-and-cost.md): the cap is 7 small runners on
# each of the 4 hosts.
api = { image = null, cpu = 1, memory_mb = 2048, min_instances = 1, max_instances = 2, max_running_runners = 28 }

# D2: EKS Auto Mode's isolated-sandbox, a Nitro Sandbox (microVM) per runner pod.
runner_hosts = {
  host_size          = "8-vcpu-32-gb"
  min_hosts          = 1
  max_hosts          = 4
  warm_pool          = 0
  runtime            = { isolation = "microvm", runtime_class = "isolated-sandbox", user_namespaces = false }
  internal_dns_zones = ["cluster.local", "us-east-2.compute.internal"]
}

# admin_identities: the engineers' IAM Identity Center role and the break-glass
# role in nexgile-staging.
cluster = { kubernetes_version = "1.37", admin_identities = [] }

monthly_budget_usd = null # D2 suggests 500
alert_recipients   = []   # the ops email and the on-call channel (OPS-04)

# OPS-02 step 8: the IAM roles of IAM Identity Center's permission sets for the
# operators and the support people Aryan names (#580).
access = { operator_principals = [], support_principals = [] }

# OPS-06: image set in M3 to the cloud-backup image by digest (then OPS-03's
# pipeline); otlp_endpoint is the environment's collector (OPS-04), whose
# headers are the secret OTEL_EXPORTER_OTLP_HEADERS. dr_drill: the weekly DR drill's job and its workflow role (OPS-06 step 9).
backups = { image = null, otlp_endpoint = null, dr_drill = true }
