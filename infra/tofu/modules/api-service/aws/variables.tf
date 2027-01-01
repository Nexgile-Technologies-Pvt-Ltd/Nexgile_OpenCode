# Contract of the api-service module (OPS-02 step 2). Every provider
# implementation keeps this file byte for byte.

variable "env" {
  description = "Environment: staging or production."
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.env) || can(regex("^cust[a-z0-9]{1,6}$", var.env))
    error_message = "env must be staging or production, or cust and up to 6 lowercase letters and digits (an installation for one customer, CTL-10)."
  }
}

variable "tags" {
  description = "Tags for every resource. Must set nexgile:owner and nexgile:cost-center; the module sets nexgile:env and nexgile:service."
  type        = map(string)
  validation {
    condition     = contains(keys(var.tags), "nexgile:owner") && contains(keys(var.tags), "nexgile:cost-center")
    error_message = "tags must set nexgile:owner and nexgile:cost-center (OPS-02 step 10)."
  }
}

variable "name" {
  description = "Service name: platform-api, or knowledge-extract for SAG-02's extract service (a second instance of this module)."
  type        = string
  default     = "platform-api"
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,30}$", var.name))
    error_message = "name must be 2 to 31 lower-case letters, digits or hyphens."
  }
}

variable "image" {
  description = "Image pinned by digest, <registry>/<repository>@sha256:<64 hex>. Set by OPS-03 (by hand in OPS-02 M3)."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9./:_-]*@sha256:[0-9a-f]{64}$", var.image))
    error_message = "image must be pinned by digest: <registry>/<repository>@sha256:<64 lower-case hex>."
  }
}

variable "cpu" {
  description = "vCPUs per instance (0.25 to 16)."
  type        = number
  validation {
    condition     = var.cpu >= 0.25 && var.cpu <= 16
    error_message = "cpu must be from 0.25 to 16 vCPUs."
  }
}

variable "memory_mb" {
  description = "Memory per instance in MB (512 to 65536)."
  type        = number
  validation {
    condition     = var.memory_mb >= 512 && var.memory_mb <= 65536 && floor(var.memory_mb) == var.memory_mb
    error_message = "memory_mb must be a whole number from 512 to 65536."
  }
}

variable "min_instances" {
  description = "Fewest running instances. At least two in production, spread over two zones."
  type        = number
  validation {
    condition     = var.min_instances >= 1 && floor(var.min_instances) == var.min_instances && (var.env != "production" || var.min_instances >= 2)
    error_message = "min_instances must be a whole number of at least 1, and at least 2 in production."
  }
}

variable "max_instances" {
  description = "Most running instances (production at most 10, OPS-02 step 3)."
  type        = number
  validation {
    condition     = var.max_instances >= var.min_instances && var.max_instances <= 50 && floor(var.max_instances) == var.max_instances
    error_message = "max_instances must be a whole number from min_instances to 50."
  }
}

variable "subnet_ids" {
  description = "Private subnets the instances run in (the network module's private_subnet_ids), at least two zones."
  type        = list(string)
  validation {
    condition     = length(var.subnet_ids) >= 2 && length(distinct(var.subnet_ids)) == length(var.subnet_ids)
    error_message = "subnet_ids must list at least two different private subnets."
  }
}

variable "cluster_id" {
  description = "The cluster module's cluster_id: the service runs on the environment's shared Kubernetes cluster (D2), on a node pool of its own."
  type        = string
  validation {
    condition     = length(trimspace(var.cluster_id)) > 0
    error_message = "cluster_id must name the environment's cluster (the cluster module's cluster_id)."
  }
}

variable "identity" {
  description = "Workload identity the service runs as when another module made it: { id = object-storage's platform_api_identity }, which may read and write the buckets (on AWS an IAM role that trusts EKS Pod Identity). The module adds the reads of secret_refs to it. Null: the module makes an identity of its own. An object, so the plan knows one is given while its id does not exist yet."
  type = object({
    id = string
  })
  default = null
  validation {
    condition     = var.identity == null || try(length(trimspace(var.identity.id)) > 0 && var.identity.id != "*", false)
    error_message = "identity must be null or { id = <one workload identity> }, never empty or *."
  }
}

variable "origin_host_name" {
  description = "Host name the CDN reaches the public load balancer by, with certificate_id's certificate: public_url is then https://<origin_host_name>. Needed where the load balancer serves the CDN with a managed certificate (AWS); null for a service that is not public."
  type        = string
  default     = null
  validation {
    condition     = var.origin_host_name == null || can(regex("^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$", coalesce(var.origin_host_name, "x")))
    error_message = "origin_host_name must be a lower-case host name such as api-origin.example.com."
  }
}

variable "certificate_id" {
  description = "dns-tls's managed certificate for origin_host_name (certificate_ids[origin_host_name]), in the service's own region."
  type        = string
  default     = null
  validation {
    condition     = (var.certificate_id == null) == (var.origin_host_name == null)
    error_message = "Set origin_host_name and certificate_id together, or neither."
  }
}

variable "port" {
  description = "Public listener of the service (PLATFORM_PORT; platform-api's default 8080)."
  type        = number
  default     = 8080
  validation {
    condition     = var.port >= 1024 && var.port <= 65535
    error_message = "port must be from 1024 to 65535."
  }
}

variable "internal_port" {
  description = "Internal listener (PLATFORM_INTERNAL_PORT: PLT-15's runner API, /metrics, operator routes; default 8081). Never routed from the public load balancer."
  type        = number
  default     = 8081
  validation {
    condition     = var.internal_port >= 1024 && var.internal_port <= 65535 && var.internal_port != var.port
    error_message = "internal_port must be from 1024 to 65535 and differ from port."
  }
}

variable "internal_allowed_subnet_ids" {
  description = "Subnets that may reach the internal listener: the runner subnets (OPS-11) and the telemetry collector's (OPS-04). Empty until they exist."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for s in var.internal_allowed_subnet_ids : !contains(["*", "0.0.0.0/0", "::/0"], s)])
    error_message = "internal_allowed_subnet_ids must name subnets, never * or an open range."
  }
}

variable "health_path" {
  description = "Liveness path the load balancer probes (PLT-01)."
  type        = string
  default     = "/healthz"
  validation {
    condition     = startswith(var.health_path, "/")
    error_message = "health_path must start with /."
  }
}

variable "readiness_path" {
  description = "Readiness path the load balancer probes before sending traffic (PLT-01)."
  type        = string
  default     = "/readyz"
  validation {
    condition     = startswith(var.readiness_path, "/")
    error_message = "readiness_path must start with /."
  }
}

variable "lb_idle_timeout_seconds" {
  description = "Load-balancer idle timeout. 3600 s keeps the gateway's WebSockets open (it pings every 30 s, PLT-08)."
  type        = number
  default     = 3600
  validation {
    condition     = var.lb_idle_timeout_seconds >= 60 && var.lb_idle_timeout_seconds <= 4000
    error_message = "lb_idle_timeout_seconds must be from 60 to 4000."
  }
}

variable "edge_rate_limit_per_minute" {
  description = "OPS-13 step 5: requests one client IP may send per minute across all paths. The load balancer or WAF refuses more (429) before they reach the service; at most 1,200."
  type        = number
  default     = 1200
  validation {
    condition     = var.edge_rate_limit_per_minute >= 60 && var.edge_rate_limit_per_minute <= 1200 && floor(var.edge_rate_limit_per_minute) == var.edge_rate_limit_per_minute
    error_message = "edge_rate_limit_per_minute must be a whole number from 60 to 1200 (OPS-13's edge limit is 1,200 per IP per minute or stricter)."
  }
}

variable "edge_max_body_mb" {
  description = "OPS-13 step 5: the largest request body in MB. The load balancer or WAF refuses a larger one (413) before it reaches the service; at most 50."
  type        = number
  default     = 50
  validation {
    condition     = var.edge_max_body_mb >= 1 && var.edge_max_body_mb <= 50 && floor(var.edge_max_body_mb) == var.edge_max_body_mb
    error_message = "edge_max_body_mb must be a whole number from 1 to 50 (OPS-13's edge refuses bodies over 50 MB)."
  }
}

variable "edge_allowed_cidrs" {
  description = "OPS-13 step 5, staging only: the load-test generators' addresses (OPS-08), and the penetration testers' addresses during their window (OPS-15, removed within 24 hours after it), that the per-IP limit does not apply to. The body limit still applies. Production allows none."
  type        = list(string)
  default     = []
  validation {
    condition = alltrue([for c in var.edge_allowed_cidrs : (
      can(cidrhost(c, 0)) && (strcontains(c, ":") ? tonumber(split("/", c)[1]) >= 64 : tonumber(split("/", c)[1]) >= 24)
    )])
    error_message = "edge_allowed_cidrs must be the generators' own ranges: IPv4 /24 or narrower, IPv6 /64 or narrower, never an open range."
  }
  validation {
    condition     = var.env == "staging" || length(var.edge_allowed_cidrs) == 0
    error_message = "edge_allowed_cidrs is for staging only (OPS-08's load tests, OPS-15's penetration test): production lets no address past the edge limit."
  }
}

variable "env_vars" {
  description = "Non-secret settings (NEXGILE_ENV is set from env). A name or value that looks like a secret is refused: secrets go through secret_refs. RUNNER_K8S_VOLUME_KEY_ID and PLATFORM_KMS_KEY_ID are let through: each names a key in the cloud's key service (OPS-11: the key of workspace volumes; PLT-20: the one that wraps platform-api's own keys) and is not a key."
  type        = map(string)
  default     = {}
  validation {
    condition = alltrue([for k, v in var.env_vars : (
      can(regex("^[A-Z][A-Z0-9_]{0,127}$", k)) &&
      (contains(["RUNNER_K8S_VOLUME_KEY_ID", "PLATFORM_KMS_KEY_ID"], k) || !can(regex("(SECRET|PASSWORD|PASSWD|TOKEN|PRIVATE|CREDENTIAL|_KEY$|_KEY_ID$|_DSN$|^DATABASE_[A-Z_]*URL$|_SMTP_URL$)", k))) &&
      !can(regex("(-{5}BEGIN|ghs_|ghp_|gho_|github_[p]at_|sk-|AKIA[A-Z0-9]{16}|xox[abps]-|://[^/@\\s:]+:[^/@\\s]+@)", v))
    )])
    error_message = "env_vars must use upper-case names and hold no secret: names such as *_SECRET, *_TOKEN, *_KEY, DATABASE_URL, and values with keys, tokens or passwords in URLs, belong in secret_refs."
  }
}

variable "secret_refs" {
  description = "Secrets by environment variable name: ref is the secrets module's reference; as = \"file\" mounts it at /run/secrets/nexgile/<NAME> and sets <NAME>_FILE, as = \"env\" lets the platform inject it as <NAME> at start (only for settings that do not read _FILE). The value never enters OpenTofu."
  type = map(object({
    ref = string
    as  = optional(string, "file")
  }))
  default = {}
  validation {
    condition = alltrue([for k, s in var.secret_refs : (
      can(regex("^[A-Z][A-Z0-9_]{0,127}$", k)) && length(trimspace(s.ref)) > 0 && contains(["file", "env"], s.as)
    )])
    error_message = "secret_refs need upper-case names, a non-empty ref and as = file or env."
  }
  validation {
    condition     = length(setintersection(toset(keys(var.secret_refs)), toset(keys(var.env_vars)))) == 0
    error_message = "A name cannot be both a plain setting (env_vars) and a secret (secret_refs)."
  }
  validation {
    condition     = length(setintersection(toset(keys(var.secret_refs)), toset(["INTERNAL_TLS_CERT", "INTERNAL_TLS_KEY"]))) == 0
    error_message = "INTERNAL_TLS_CERT and INTERNAL_TLS_KEY are the mounts of internal_tls; secret_refs cannot use those names."
  }
}

variable "internal_tls" {
  description = "D2: the internal listener's certificate and its key (PEM), issued by the environment's internal CA, as references in the secrets module. They are mounted as files at /run/secrets/nexgile/INTERNAL_TLS_CERT and /run/secrets/nexgile/INTERNAL_TLS_KEY, which PLATFORM_INTERNAL_TLS_CERT and PLATFORM_INTERNAL_TLS_KEY name, since platform-api reads those two as paths. Null: the internal listener serves plain HTTP, which D2 allows in neither staging nor production for platform-api."
  type = object({
    cert_ref = string
    key_ref  = string
  })
  default = null
  validation {
    condition     = var.internal_tls == null || try(length(trimspace(var.internal_tls.cert_ref)) > 0 && length(trimspace(var.internal_tls.key_ref)) > 0 && var.internal_tls.cert_ref != var.internal_tls.key_ref, false)
    error_message = "internal_tls needs two different secret references, the certificate's and the key's."
  }
  validation {
    condition     = var.internal_tls != null || var.name != "platform-api"
    error_message = "platform-api's internal listener uses TLS in staging and production (D2): set internal_tls."
  }
}

variable "public" {
  description = "Behind the public load balancer. False for the knowledge extract service, which only platform-api reaches."
  type        = bool
  default     = true
}

variable "internet_egress" {
  description = "Outbound internet through the NAT (GitHub, the sign-in, email and billing providers, object storage, the runner provider, the collector). False for the knowledge extract service."
  type        = bool
  default     = true
}

variable "database_access" {
  description = "Allowed to connect to PostgreSQL. False for the knowledge extract service."
  type        = bool
  default     = true
}

variable "allowed_callers" {
  description = "For a service that is not public: the only identities that may call it (the knowledge extract service: platform-api)."
  type        = list(string)
  default     = []
  validation {
    condition     = var.public || length(var.allowed_callers) >= 1
    error_message = "A service that is not public must name the identities allowed to call it."
  }
}

variable "task_commands" {
  description = "One-off tasks of the service's image (OPS-02 step 8; the access module's task_commands): Kubernetes group to the commands its members may start. A task is a Job in the service's namespace that the cluster admits only as the service's own pod (its image, identity, environment, secrets and hosts) with one of these commands; args true lets arguments follow. Empty: nobody starts a task."
  type = map(list(object({
    command = list(string)
    args    = bool
  })))
  default = {}
  validation {
    condition = alltrue([for g, cs in var.task_commands : (
      can(regex("^[a-z0-9][a-z0-9:._-]{0,62}$", g)) && !startswith(g, "system:") && !startswith(g, "eks:") && length(cs) >= 1 &&
      alltrue([for c in cs : length(c.command) >= 1 && alltrue([for a in c.command : can(regex("^[A-Za-z0-9_./:=-]+$", a))])])
    )])
    error_message = "task_commands maps a Kubernetes group (never system: or eks:) to at least one command, each a list of plain words (letters, digits and _./:=-)."
  }
}

variable "oci" {
  description = "Oracle Cloud only: the tenancy, the environment's compartment and the region, which the OCI provider cannot tell a module (each environment has its own compartment, ADR 0002). Null on the other clouds, which ignore it."
  type = object({
    tenancy_id     = string
    compartment_id = string
    region         = string
  })
  default = null
  validation {
    condition = var.oci == null || try(
      can(regex("^ocid1\\.tenancy\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+$", var.oci.tenancy_id)) &&
      can(regex("^ocid1\\.(compartment|tenancy)\\.oc[0-9]+\\.[a-z0-9-]*\\.[a-z0-9]+$", var.oci.compartment_id)) &&
      can(regex("^[a-z]+-[a-z]+-[0-9]+$", var.oci.region)),
      false
    )
    error_message = "oci must be null, or set tenancy_id to the tenancy's OCID, compartment_id to a compartment OCID (ocid1.compartment.oc1..<id>) and region to a region identifier (us-ashburn-1)."
  }
}
