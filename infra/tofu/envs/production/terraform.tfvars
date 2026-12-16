# Nexgile's production environment (D2: AWS us-east-2, backups in us-west-2).
# The same variables as envs/staging, with production's values: sizes are
# OPS-02 step 3's Proposed ones until OPS-08 measures them. The values left
# null or empty are Aryan's (#378); the plan stops until each is set.
cloud         = "aws"
env           = "production"
region        = "us-east-2"
backup_region = "us-west-2"
account_id    = null # nexgile-production's account id
tags = {
  "nexgile:owner"       = "platform"
  "nexgile:cost-center" = "cloud"
}

# D2: production's <domain>, delegated by Aryan to the zone dns-tls creates,
# and the frames origin on nexgileaicore.com, a separate domain Aryan already
# owns (chosen 2026-12-16 instead of registering nexgileusercontent.com). Run
# nothing else on that domain: user scripts on the frames site share it.
domain        = "cloud.nexgile.com"
frames_domain = "nexgileaicore.com"

cidr  = "10.30.0.0/16"
zones = ["us-east-2a", "us-east-2b"]

# A NAT gateway and a fixed egress address in each zone (the network module
# refuses one in production).
nat_gateways = "per-zone"

# 4 vCPU, 16 GB, 100 GB growing to 500 GB, a standby in the second zone.
postgres = { instance_size = "db.m7g.xlarge", storage_gb = 100, max_storage_gb = 500, ha = true }

# image: set to PLT-01's image by digest by OPS-03's pipeline.
# settings: PLATFORM_OIDC_CLIENT_ID, GITHUB_APP_ID, GITHUB_APP_SLUG,
# GITHUB_APP_CLIENT_ID and PLATFORM_EMAIL_FROM, which platform-api requires.
# OPS-08 (docs/cloud/capacity-and-cost.md): 1 vCPU, as platform-api is one Bun
# process; the cap is 15 small runners on each of the 20 hosts.
api = { image = null, cpu = 1, memory_mb = 2048, min_instances = 2, max_instances = 10, max_running_runners = 300 }

# OPS-04: platform-api and the runners send to the environment's collector.
# Production refuses false (staging runs without one until its first deploy
# applies the collector).
telemetry = true

# D2: EKS Auto Mode's isolated-sandbox, a Nitro Sandbox (microVM) per runner pod.
runner_hosts = {
  host_size          = "16-vcpu-64-gb"
  min_hosts          = 2
  max_hosts          = 20
  warm_pool          = 0
  runtime            = { isolation = "microvm", runtime_class = "isolated-sandbox", user_namespaces = false }
  internal_dns_zones = ["cluster.local", "us-east-2.compute.internal"]
}

# admin_identities: the engineers' IAM Identity Center role and the break-glass
# role in nexgile-production.
cluster = { kubernetes_version = "1.37", admin_identities = [] }

monthly_budget_usd = null # Aryan's (#378)
alert_recipients   = []   # the ops email and the on-call channel (OPS-04)

# OPS-02 step 8: the IAM roles of IAM Identity Center's permission sets for the
# operators and the support people Aryan names (#580).
access = { operator_principals = [], support_principals = [] }

# OPS-06: image set in M3 to the cloud-backup image by digest (then OPS-03's
# pipeline); otlp_endpoint is the environment's collector (OPS-04), whose
# headers are the secret OTEL_EXPORTER_OTLP_HEADERS. dr_drill: production's drills run from the DR account (#580 A).
backups = { image = null, otlp_endpoint = null, dr_drill = false, dump = true }
