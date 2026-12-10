# Proposed production values (OPS-02 step 3); domains are placeholders until
# Aryan delegates them.
env                = "production"
domain             = "example.com"
frames_domain      = "example-frames.com"
cidr               = "10.30.0.0/16"
zones              = ["zone-a", "zone-b"]
postgres           = { instance_size = "4-vcpu-16-gb", storage_gb = 100, max_storage_gb = 500, ha = true }
api                = { image = "registry.stub.invalid/nexgile-production/platform-api@sha256:2222222222222222222222222222222222222222222222222222222222222222", cpu = 2, memory_mb = 4096, min_instances = 2, max_instances = 10, max_running_runners = 320 }
cluster            = { kubernetes_version = "1.37", admin_identities = ["stub-production-break-glass"] }
runner_hosts       = { host_size = "16-vcpu-64-gb", min_hosts = 2, max_hosts = 20, warm_pool = 0, isolation = "sandboxed-runtime" }
monthly_budget_usd = 2000
alert_recipients   = ["ops@example.invalid", "oncall-channel"]
