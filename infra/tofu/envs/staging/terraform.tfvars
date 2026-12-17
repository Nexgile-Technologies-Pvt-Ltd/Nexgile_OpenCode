# Nexgile's staging environment (D2: AWS us-east-2, backups in us-west-2).
# Sizes are OPS-02 step 3's Proposed ones until OPS-08 measures them. The
# values left null or empty are Aryan's (#378); the plan stops until each is set.
cloud         = "aws"
env           = "staging"
region        = "us-east-2"
backup_region = "us-west-2"
account_id    = "424151321634" # nexgile-staging (created 2026-12-16)
tags = {
  "nexgile:owner"       = "platform"
  "nexgile:cost-center" = "cloud"
}

# Staging's <domain> is under nexgileaidynamics.com, which Aryan owns (chosen
# 2026-12-16 instead of D2's staging.cloud.nexgile.com; production keeps
# cloud.nexgile.com). Aryan delegates it from Cloudflare to the zone dns-tls
# creates. The frames origin is under nexgileaicore.com, a separate domain he
# also owns (chosen the same day instead of registering nexgileusercontent.com).
# Run nothing else on the frames domain: user scripts on the frames site share it.
domain        = "staging.nexgileaidynamics.com"
frames_domain = "staging.nexgileaicore.com"

cidr  = "10.20.0.0/16"
zones = ["us-east-2a", "us-east-2b"]

# Lean staging while it is only for testing (Aryan, 2026-12-15): one NAT
# gateway, which both zones share (one fixed egress address), and the
# smaller database below. Production keeps per-zone gateways.
nat_gateways = "one"

# 2 vCPU, 4 GB, 50 GB, one zone (lean staging; OPS-08's load tests at beta
# scale take db.t4g.large, 8 GB, for their run).
postgres = { instance_size = "db.t4g.medium", storage_gb = 50, ha = false }

# image: PLT-01's image by digest, built by hand from e09d1d5d9 (2026-12-17;
# then OPS-03's pipeline).
# runner_image: the cloud-runner image of 75cf77d76, built by hand on
# 2026-12-16 (the runner itself has not changed since). It turns the workspaces on (OPS-11's kubernetes runner provider;
# docs/cloud/infrastructure.md, "Workspaces"): RUNNER_TLS_CA and
# RUNNER_TLS_CA_KEY hold the staging internal CA.
# settings, which platform-api requires (2026-12-16):
# - GITHUB_APP_*: the GitHub App nexgile-staging of Nexgile-Technologies-Pvt-Ltd
#   (docs/cloud/github-app.md); its private key, client secret and webhook
#   secret are in Secrets Manager.
# - No PLATFORM_OIDC_CLIENT_ID: the account server does not exist yet
#   (accounts.nexgile.com does not resolve), so people sign in and sign up
#   with a code sent by email, which is on by default (Aryan, 2026-12-16;
#   docs/adr/0013-email-sign-in.md). Set it when the account server has a
#   client for staging; the sign-in page then offers both.
# - PLATFORM_EMAIL_FROM: Amazon SES, domain staging.nexgileaidynamics.com.
# - PLATFORM_KEY_PROVIDER: local, with the master key in Secrets Manager, until
#   platform-api is given the workspace-secrets KMS key (Aryan, 2026-12-16;
#   docs/cloud/secrets-and-keys.md, "Moving from local to a KMS").
# - PLATFORM_TRUST_PROXY_HOPS: 2. A request reaches platform-api through
#   CloudFront's VPC origin and the internal load balancer, so X-Forwarded-For
#   ends "viewer, VPC origin" and the caller is the second address from the
#   right. Without it every caller has the load balancer's address, and the
#   limits per address are shared by everyone (docs/cloud/platform-api.md,
#   "Request pipeline").
# - RUNNER_START_TIMEOUT_SECONDS: 420. Staging keeps no runner host while
#   idle, so a start is mostly cold: a new host (about 40 s), the runner
#   image's pull (about 60 s), the sandbox's boot (about 45 s) and the
#   runner's own start came to 195 s on 2026-12-16, and the default of 120
#   ended that workspace failed (start_timeout). About 65 s on a host that is up.
# OPS-08 (docs/cloud/capacity-and-cost.md): the cap is 7 small runners on
# each of the 4 hosts.
api = {
  image               = "424151321634.dkr.ecr.us-east-2.amazonaws.com/nexgile-staging/platform-api@sha256:2bd75f949cd261eb3c9ec8e049eb0af058cd8746ebcc90fcaff3d8c02798e4b5"
  runner_image        = "424151321634.dkr.ecr.us-east-2.amazonaws.com/nexgile-staging/cloud-runner@sha256:5d38a2315dc4b14befbd3b86338d1d150bdf23c7bfb200fa222da786e95442b6"
  cpu                 = 1
  memory_mb           = 2048
  min_instances       = 1
  max_instances       = 2
  max_running_runners = 28
  settings = {
    GITHUB_APP_ID             = "6242007"
    GITHUB_APP_SLUG           = "nexgile-staging"
    GITHUB_APP_CLIENT_ID      = "Iv23lis4uERVvoSDcbDY"
    PLATFORM_EMAIL_FROM       = "Nexgile Staging <no-reply@staging.nexgileaidynamics.com>"
    PLATFORM_KEY_PROVIDER     = "local"
    PLATFORM_TRUST_PROXY_HOPS = "2"
    # A cold start takes about 195 s (see above).
    RUNNER_START_TIMEOUT_SECONDS = "420"
  }
}

# No collector yet: monitoring comes later (the Grafana Cloud stack, #580 D;
# Aryan, 2026-12-16). Its DaemonSet and Service come with the deploy, and a
# runner whose collector name does not resolve is not started. Back to true
# with the first deploy that applies the collector.
telemetry = false

# D2: EKS Auto Mode's isolated-sandbox, a Nitro Sandbox (microVM) per runner pod.
runner_hosts = {
  host_size = "8-vcpu-32-gb"
  min_hosts = 1
  max_hosts = 4
  warm_pool = 0
  # guest_user_namespaces (#437, Aryan, 2026-12-16): a Nitro Sandbox's guest
  # kernel gives bubblewrap no user namespace, so a runner there refused every
  # connection. Each runner pod now starts with one privileged init container
  # (privileged inside its own microVM only) and its runner container runs
  # without the runtime's seccomp profile; the namespace's admission policy
  # admits that shape alone. Not reviewed by OPS-11's owner yet: production
  # leaves it off.
  runtime            = { isolation = "microvm", runtime_class = "isolated-sandbox", user_namespaces = false, guest_user_namespaces = true }
  internal_dns_zones = ["cluster.local", "us-east-2.compute.internal"]
}

# admin_identities: the engineers' IAM Identity Center role and the break-glass
# role in nexgile-staging.
cluster = {
  kubernetes_version = "1.37"
  admin_identities = [
    "arn:aws:iam::424151321634:role/aws-reserved/sso.amazonaws.com/us-east-2/AWSReservedSSO_NexgileEngineer_bfe395b7c65a6cd2",
    "arn:aws:iam::424151321634:role/nexgile-break-glass",
  ]
}

monthly_budget_usd = 500                  # Aryan, 2026-12-16 (lean staging is about US$395 a month idle)
alert_recipients   = ["info@nexgile.com"] # Aryan, 2026-12-16: the budget and break-glass alerts (the on-call channel comes with OPS-04)

# OPS-02 step 8: the IAM roles of IAM Identity Center's permission sets for the
# operators and the support people Aryan names (#580).
access = { operator_principals = [], support_principals = [] }

# OPS-06: image set in M3 to the cloud-backup image by digest (then OPS-03's
# pipeline); otlp_endpoint is the environment's collector (OPS-04), whose
# headers are the secret OTEL_EXPORTER_OTLP_HEADERS. dr_drill: the weekly DR drill's job and its workflow role (OPS-06 step 9).
# dump: the daily dump to the backup account's bucket. Staging runs without
# the backup and DR accounts until it is tested (Aryan, 2026-12-15), so both
# are off. copies and snapshots: staging also runs without backups (Aryan,
# 2026-12-16): nothing is copied to us-west-2, the database takes no daily
# snapshot and keeps RDS's 1-day minimum of point-in-time recovery.
backups = { image = null, otlp_endpoint = null, dr_drill = false, dump = false, copies = false, snapshots = false }
