# Proposed staging values (OPS-02 step 3); domains are placeholders until
# Aryan delegates them.
env                = "staging"
domain             = "staging.example.com"
frames_domain      = "staging.example-frames.com"
cidr               = "10.20.0.0/16"
zones              = ["zone-a", "zone-b"]
postgres           = { instance_size = "2-vcpu-8-gb", storage_gb = 50, ha = false }
api                = { image = "registry.stub.invalid/nexgile-staging/platform-api@sha256:1111111111111111111111111111111111111111111111111111111111111111", cpu = 1, memory_mb = 2048, min_instances = 1, max_instances = 2, max_running_runners = 28 }
cluster            = { kubernetes_version = "1.37", admin_identities = ["stub-staging-break-glass"] }
runner_hosts       = { host_size = "8-vcpu-32-gb", min_hosts = 1, max_hosts = 4, warm_pool = 0, isolation = "sandboxed-runtime" }
monthly_budget_usd = 500
alert_recipients   = ["ops@example.invalid", "oncall-channel"]
