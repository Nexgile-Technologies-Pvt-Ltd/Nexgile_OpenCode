# Inputs of an environment (OPS-02 step 3): terraform.tfvars holds them, and
# staging and production differ only there. Values only Aryan can give (#378)
# are null or empty in terraform.tfvars, and their validations stop the plan
# with what is missing, so no value is ever guessed.

variable "cloud" {
  description = "Cloud of this environment (D2): picks modules/<name>/<cloud>/. Nexgile's own environments run on aws."
  type        = string
  validation {
    condition     = contains(["aws", "gcp", "azure", "oci"], var.cloud)
    error_message = "cloud must be aws, gcp, azure or oci."
  }
}

variable "env" {
  description = "staging or production."
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.env)
    error_message = "env must be staging or production."
  }
}

variable "region" {
  description = "Region of the environment (D2: us-east-2 for Nexgile's own environments)."
  type        = string
}

variable "backup_region" {
  description = "Region backups are copied to (D2: us-west-2; OPS-06)."
  type        = string
}

variable "account_id" {
  description = "The environment's own AWS account (D2: nexgile-staging or nexgile-production). The aws provider refuses every other account. Aryan gives it on #378 once the account exists."
  type        = string
  default     = null
  validation {
    condition     = var.account_id != null && can(regex("^[0-9]{12}$", coalesce(var.account_id, "-")))
    error_message = "account_id is the 12-digit id of the environment's own AWS account (nexgile-staging or nexgile-production), which Aryan gives on #378 once the account exists."
  }
}

variable "tags" {
  description = "Tags for every resource: nexgile:owner and nexgile:cost-center (OPS-02 step 10)."
  type        = map(string)
}

variable "domain" {
  description = "The environment's <domain> (D2): the app is app.<domain> and the CDN reaches platform-api at api-origin.<domain>. Aryan delegates it to the zone dns-tls creates."
  type        = string
}

variable "frames_domain" {
  description = "The frames origin's separate registrable domain, or its staging sub-domain (WEB-13, D2)."
  type        = string
  # WEB-13 requirement 1: a registrable domain of its own, so no cookie the app
  # sets for its parent domain ever reaches the frames. Compared on the last two
  # labels and on neither name being inside the other (tests/compose has the same rule).
  validation {
    condition = (
      var.frames_domain != var.domain &&
      !endswith(var.frames_domain, ".${var.domain}") &&
      !endswith(var.domain, ".${var.frames_domain}") &&
      try(join(".", slice(split(".", var.frames_domain), length(split(".", var.frames_domain)) - 2, length(split(".", var.frames_domain)))) != join(".", slice(split(".", var.domain), length(split(".", var.domain)) - 2, length(split(".", var.domain)))), false)
    )
    error_message = "frames_domain must be on its own registrable domain, never the app's domain or a name under it (WEB-13)."
  }
}

variable "web_headers_files" {
  description = "The _headers.json files of WEB-01's build (bun run web:build), which the CDN reads when OpenTofu plans: WEB-10's for the app and WEB-13's for the frames. Relative to this folder."
  type = object({
    app    = string
    frames = string
  })
  default = {
    app    = "../../../../apps/web/dist/_headers.json"
    frames = "../../../../apps/web/dist-frames/_headers.json"
  }
}

variable "cidr" {
  description = "Private range of the environment's network."
  type        = string
}

variable "zones" {
  description = "Two availability zones of the region."
  type        = list(string)
}

variable "nat_gateways" {
  description = "The network's NAT gateways: per-zone, or one that every zone shares (staging while it is only for testing, Aryan 2026-12-15)."
  type        = string
  default     = "per-zone"
  validation {
    condition     = contains(["per-zone", "one"], var.nat_gateways) && (var.env != "production" || var.nat_gateways == "per-zone")
    error_message = "nat_gateways is per-zone or one, and production keeps a NAT gateway in each zone: per-zone."
  }
}

variable "postgres" {
  description = "Database size: instance_size is the cloud's instance class (on AWS an RDS class)."
  type = object({
    instance_size  = string
    storage_gb     = number
    max_storage_gb = optional(number)
    ha             = bool
  })
  # OPS-02 step 3: production keeps a standby in a second zone (the postgres
  # module refuses it too; this stops the plan before any module is read).
  validation {
    condition     = var.env != "production" || var.postgres.ha
    error_message = "Production's database has a standby in a second zone: postgres.ha = true."
  }
}

variable "api" {
  description = "platform-api: its size, the image digest that M3 sets by hand and OPS-03's pipeline sets after that, and the runner image that turns the workspaces on."
  type = object({
    image = optional(string)
    # OPS-11: the runner image by digest (RUNNER_IMAGE), of the environment's
    # cloud-runner repository. Null: platform-api runs no workspace (they
    # answer 503 runner_provider_not_configured). Set it once RUNNER_TLS_CA
    # and RUNNER_TLS_CA_KEY hold the internal CA: the entries come with a
    # targeted apply of module.secrets, as on the first apply.
    runner_image  = optional(string)
    cpu           = number
    memory_mb     = number
    min_instances = number
    max_instances = number
    # OPS-13: PLATFORM_MAX_RUNNING_RUNNERS, the most runners the environment
    # runs at once, and staging's load-test generators.
    max_running_runners = number
    edge_allowed_cidrs  = optional(list(string), [])
    # Settings that other owners give and platform-api refuses to start
    # without in staging and production (config.ts): GITHUB_APP_ID,
    # GITHUB_APP_SLUG and GITHUB_APP_CLIENT_ID (the environment's GitHub App),
    # PLATFORM_EMAIL_FROM (D9: a sender SES has verified), and
    # PLATFORM_OIDC_CLIENT_ID (the web app's client at the account server, D4)
    # where the sign-in by email is off (ADR 0013). Never a secret:
    # api-service refuses secret-looking names and values.
    settings = optional(map(string), {})
  })
  # No validation of image here: OpenTofu evaluated one even in the first
  # apply's targeted plan, which never plans platform-api. api-service refuses
  # an image that is not pinned by digest, null included, whenever
  # platform-api is planned.
  validation {
    condition     = var.api.runner_image == null || can(regex("^[a-z0-9][a-z0-9./_:-]*/cloud-runner@sha256:[0-9a-f]{64}$", coalesce(var.api.runner_image, "-")))
    error_message = "api.runner_image is the cloud-runner image pinned by digest: <registry>/<path>/cloud-runner@sha256:<64 hex>."
  }
  validation {
    condition     = var.api.runner_image == null || var.api.image != null
    error_message = "api.runner_image needs api.image: platform-api starts the runners."
  }
  validation {
    condition     = var.env != "production" || (var.api.min_instances >= 2 && length(var.api.edge_allowed_cidrs) == 0)
    error_message = "Production runs at least two platform-api instances (one in each zone), and lets no address past OPS-13's edge limit (edge_allowed_cidrs is for staging's load tests)."
  }
}

variable "telemetry" {
  description = "OPS-04: whether platform-api and the runners are given the environment's collector (NEXGILE_OTEL_ENABLED, OTEL_EXPORTER_OTLP_ENDPOINT, RUNNER_OTLP_ENDPOINT, and the runners' network rule to it). The collector's DaemonSet and Service come with the deploy (infra/observability/apply.ts), which needs the Grafana Cloud stack (#580 D). false until then, in staging only: a runner pod has no resolver, so the provider refuses to start a runner whose collector name does not resolve."
  type        = bool
  default     = true
  validation {
    condition     = var.env != "production" || var.telemetry
    error_message = "Production runs with its collector: telemetry = false is for a staging without one."
  }
}

variable "runner_hosts" {
  description = "Runner host pool (OPS-11 step 3; sizes Proposed until OPS-08 measures them), its runtime (D2: a microVM per pod) and the internal DNS zones the runners' resolver refuses."
  type = object({
    host_size = string
    min_hosts = number
    max_hosts = number
    warm_pool = number
    runtime = object({
      isolation             = string
      runtime_class         = optional(string)
      user_namespaces       = optional(bool)
      guest_user_namespaces = optional(bool)
    })
    internal_dns_zones = list(string)
  })
  validation {
    condition     = var.env != "production" || var.runner_hosts.min_hosts >= 2
    error_message = "Production keeps at least two runner hosts, one in each runner subnet (OPS-11)."
  }
}

variable "cluster" {
  description = "The environment's Kubernetes cluster: its version and the identities with cluster-admin rights."
  type = object({
    kubernetes_version = string
    admin_identities   = list(string)
  })
  validation {
    condition     = length(var.cluster.admin_identities) > 0
    error_message = "cluster.admin_identities names the roles with cluster-admin rights: the IAM Identity Center role of the engineers who apply this environment and the break-glass role. Aryan creates both in the environment's account (#378)."
  }
}

variable "cluster_api_allowed_cidrs" {
  description = "Ranges that may reach the cluster's Kubernetes API from the internet. Empty (the default): only from inside the network. Whoever applies from outside passes their own address for that apply: -var 'cluster_api_allowed_cidrs=[\"<address>/32\"]'."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for c in var.cluster_api_allowed_cidrs : can(cidrhost(c, 0)) && !contains(["0.0.0.0/0", "::/0"], c)])
    error_message = "cluster_api_allowed_cidrs lists address ranges, never 0.0.0.0/0 or ::/0."
  }
}

variable "key_store_allowed_cidrs" {
  description = "Public addresses the key store's firewall admits besides the private subnets, and the web sites' buckets' firewalls admit besides the CDN, on a cloud that has them (Azure Key Vault and storage accounts): whoever applies passes their own address for that apply, -var 'key_store_allowed_cidrs=[\"<address>/32\"]'. The kms and object-storage modules refuse private and open ranges. Empty (the default): none."
  type        = list(string)
  default     = []
}

variable "monthly_budget_usd" {
  description = "Monthly budget of the environment, set by Aryan (#378; D2 suggests US$500 a month for staging)."
  type        = number
  default     = null
  validation {
    condition     = var.monthly_budget_usd != null
    error_message = "monthly_budget_usd is Aryan's to set on #378 for each environment (D2 suggests US$500 a month for staging)."
  }
}

variable "alert_recipients" {
  description = "Where budget alerts go: the ops email and the on-call channel (OPS-04)."
  type        = list(string)
  validation {
    condition     = length(var.alert_recipients) > 0
    error_message = "alert_recipients lists the ops email and the on-call channel (OPS-04), which Aryan sets up (#378)."
  }
}

variable "access" {
  description = "Who may take the operator and read-only support roles (OPS-02 step 8; the access module): on AWS the IAM roles of IAM Identity Center's permission sets for the people Aryan names (#580). Empty: nobody takes them, and only the launch-status role starts a task."
  type = object({
    operator_principals = list(string)
    support_principals  = list(string)
  })
  default = { operator_principals = [], support_principals = [] }
}

variable "backups" {
  description = "OPS-06 (docs/cloud/backups.md): the backup image cloud-backup by digest (M3 sets it by hand, then OPS-03's pipeline, like api.image), the OTLP collector its jobs report to, and in staging the weekly DR drill's job and workflow role."
  type = object({
    image         = optional(string)
    otlp_endpoint = optional(string)
    dr_drill      = optional(bool, false)
    # The daily dump to the backup account's bucket (OPS-06 step 6). Staging
    # turns it off while it runs without the backup account (Aryan,
    # 2026-12-15: staging only until it is tested); RDS's own backups and
    # their copies in the backup region are set by copies and snapshots.
    dump = optional(bool, true)
    # Staging without backups (Aryan, 2026-12-16: the least that keeps the app
    # running). copies = false keeps nothing in the backup region: no key
    # replicas, secret replicas, objects replica or copies of the database's
    # backups. snapshots = false takes no daily snapshot of the database and
    # keeps its point-in-time recovery at the 1-day minimum. Production refuses
    # both.
    copies    = optional(bool, true)
    snapshots = optional(bool, true)
  })
  default = {}
  # No validation of image here, as for api.image: scheduled-job refuses an
  # image that is not pinned by digest whenever a job is planned.
  validation {
    condition     = var.env == "staging" || !var.backups.dr_drill
    error_message = "Only staging runs the DR drill workflow; production's drills run from the DR account (#580 A)."
  }
  validation {
    condition     = var.env != "production" || var.backups.dump
    error_message = "Production dumps its database daily to the backup account (OPS-06): backups.dump stays true."
  }
  validation {
    condition     = var.env != "production" || (var.backups.copies && var.backups.snapshots)
    error_message = "Production keeps its database's daily snapshots and every copy in the backup region (OPS-06): backups.copies and backups.snapshots stay true."
  }
  validation {
    condition     = var.backups.otlp_endpoint == null || can(regex("^https://[^\\s/]+", coalesce(var.backups.otlp_endpoint, "-")))
    error_message = "backups.otlp_endpoint is the collector's https:// URL."
  }
  validation {
    condition     = var.backups.image == null || var.backups.otlp_endpoint != null
    error_message = "The backup jobs report to the environment's collector, which the alerts read: set backups.otlp_endpoint with backups.image."
  }
}
