# Contract of the runner-hosts module (OPS-11 step 3): the hosts that run one
# isolated runner per workspace, their volumes and their network rules. Every
# provider implementation keeps this file byte for byte. D2 (ADR 0002) names
# the provider; until then only the stub exists.

variable "env" {
  description = "Environment: staging or production, or conf<run> for an OPS-17 conformance run (conf and up to 6 lowercase letters and digits, so no name is longer than production's)."
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.env) || can(regex("^conf[a-z0-9]{1,6}$", var.env)) || can(regex("^cust[a-z0-9]{1,6}$", var.env))
    error_message = "env must be staging or production, or conf and up to 6 lowercase letters and digits (an OPS-17 conformance run), or cust and up to 6 lowercase letters and digits (an installation for one customer, CTL-10)."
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

variable "cluster_id" {
  description = "The environment's cluster (the cluster module's cluster_id), which the runners' node pool joins (D2)."
  type        = string
  validation {
    condition     = length(trimspace(var.cluster_id)) > 0
    error_message = "cluster_id must name the environment's cluster."
  }
}

variable "namespace" {
  description = "The runners' namespace (the cluster module's namespaces.runners). Only platform-api creates pods in it (OPS-11)."
  type        = string
  default     = "nexgile-runners"
  validation {
    condition     = can(regex("^nexgile-[a-z0-9-]{1,54}$", var.namespace))
    error_message = "namespace must be a nexgile-<name> namespace."
  }
}

variable "subnet_ids" {
  description = "Runner subnets (the network module's runner_subnet_ids): no database or service runs in them. At least two zones in production."
  type        = list(string)
  validation {
    condition     = length(var.subnet_ids) >= 1 && length(distinct(var.subnet_ids)) == length(var.subnet_ids) && alltrue([for s in var.subnet_ids : s != "" && !contains(["*", "0.0.0.0/0", "::/0"], s)])
    error_message = "subnet_ids must name at least one subnet, each once, never * or an open range."
  }
  validation {
    condition     = var.env != "production" || length(var.subnet_ids) >= 2
    error_message = "Production runs runners in at least two zones (two runner subnets)."
  }
}

variable "subnet_cidrs" {
  description = "IPv4 range of each runner subnet (the network module's runner_subnet_cidrs), in the order of subnet_ids; a runner never reaches another runner's address in them."
  type        = list(string)
  validation {
    condition     = alltrue([for c in var.subnet_cidrs : can(cidrnetmask(c)) && !contains(["0.0.0.0/0", "::/0"], c)])
    error_message = "subnet_cidrs must be IPv4 ranges, never an open range."
  }
}

variable "host_size" {
  description = "Size of one host as <vcpu>-vcpu-<memory>-gb, for example 8-vcpu-32-gb (OPS-08 measures how many runners fit)."
  type        = string
  validation {
    condition     = can(regex("^[1-9][0-9]*-vcpu-[1-9][0-9]*-gb$", var.host_size))
    error_message = "host_size must look like 8-vcpu-32-gb."
  }
}

variable "min_hosts" {
  description = "Fewest hosts. At least two in production, so losing one host leaves room to run its runners again (OPS-06)."
  type        = number
  validation {
    condition     = var.min_hosts >= 1 && floor(var.min_hosts) == var.min_hosts && (var.env != "production" || var.min_hosts >= 2)
    error_message = "min_hosts must be a whole number of at least 1, and at least 2 in production."
  }
}

variable "max_hosts" {
  description = "Most hosts autoscaling may add (scale-in only removes hosts with no running runner)."
  type        = number
  validation {
    condition     = var.max_hosts >= var.min_hosts && var.max_hosts <= 200 && floor(var.max_hosts) == var.max_hosts
    error_message = "max_hosts must be a whole number from min_hosts to 200."
  }
}

variable "runtime" {
  description = "The isolation boundary: a sandboxed container runtime (gVisor, Kata) on dedicated hosts, or a microVM per pod (AWS's isolated-sandbox, D2). Never a plain container: tenants must not share a kernel (plan §7.2, RUN-09). user_namespaces is RUN-09's hostUsers: false. Only a microVM runtime may leave it false, since each pod already has its own guest kernel: AWS's isolated-sandbox does not start a pod with hostUsers: false (#437). guest_user_namespaces is for such a class whose guest kernel gives an unprivileged process no user namespace either (AWS's): each runner then starts with one privileged init container that sets the pod's own guest kernel, and the namespace's admission policy admits that container alone (pod-security.tf)."
  type = object({
    isolation             = string
    runtime_class         = optional(string, "nexgile-runner")
    user_namespaces       = optional(bool, true)
    guest_user_namespaces = optional(bool, false)
  })
  validation {
    condition     = contains(["sandboxed-runtime", "microvm"], var.runtime.isolation)
    error_message = "runtime.isolation must be sandboxed-runtime or microvm; a plain container is not an isolation boundary between tenants."
  }
  validation {
    condition     = var.runtime.user_namespaces || var.runtime.isolation == "microvm"
    error_message = "runtime.user_namespaces must be true with a sandboxed runtime: RUN-09's profile runs every runner in its own user namespace (hostUsers: false). Only a microVM runtime, where each pod has its own guest kernel, may leave it false."
  }
  validation {
    condition     = !var.runtime.guest_user_namespaces || (var.runtime.isolation == "microvm" && !var.runtime.user_namespaces)
    error_message = "runtime.guest_user_namespaces is for a microVM runtime without pod user namespaces (isolation = \"microvm\", user_namespaces = false): its init container is privileged, which stays inside the pod only where each pod has a guest kernel of its own."
  }
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,62}$", var.runtime.runtime_class))
    error_message = "runtime.runtime_class must be 2 to 63 lower-case letters, digits or hyphens."
  }
}

variable "warm_pool" {
  description = "Empty runners kept started so a wake can claim one (0 by default; OPS-08 decides)."
  type        = number
  default     = 0
  validation {
    condition     = var.warm_pool >= 0 && var.warm_pool <= 100 && floor(var.warm_pool) == var.warm_pool
    error_message = "warm_pool must be a whole number from 0 to 100."
  }
}

variable "resource_classes" {
  description = "PLT-07's RESOURCE_CLASSES (apps/platform-api/src/modules/runners/provider.ts); a test keeps the two equal. Sizes are Proposed until OPS-08 measures them."
  type = map(object({
    cpus       = number
    memory_mib = number
    disk_gib   = number
    pids       = number
  }))
  default = {
    small  = { cpus = 1, memory_mib = 2048, disk_gib = 10, pids = 1024 }
    medium = { cpus = 2, memory_mib = 4096, disk_gib = 20, pids = 2048 }
    large  = { cpus = 4, memory_mib = 8192, disk_gib = 40, pids = 4096 }
  }
  validation {
    condition     = toset(keys(var.resource_classes)) == toset(["small", "medium", "large"]) && alltrue([for c in values(var.resource_classes) : c.cpus > 0 && c.memory_mib >= 512 && c.disk_gib >= 1 && c.pids >= 64])
    error_message = "resource_classes must define small, medium and large, each with cpus above 0, memory_mib of 512 or more, disk_gib of 1 or more and pids of 64 or more."
  }
}

variable "volume_default_gb" {
  description = "Size of a new workspace volume when the resource class names none (Proposed 10)."
  type        = number
  default     = 10
  validation {
    condition     = var.volume_default_gb >= 1 && floor(var.volume_default_gb) == var.volume_default_gb
    error_message = "volume_default_gb must be a whole number of at least 1."
  }
}

variable "volume_max_gb" {
  description = "Largest workspace volume (Proposed 50); must hold the largest resource class's disk and the default."
  type        = number
  default     = 50
  validation {
    condition     = var.volume_max_gb >= var.volume_default_gb && var.volume_max_gb >= max([for c in values(var.resource_classes) : c.disk_gib]...) && var.volume_max_gb <= 1024
    error_message = "volume_max_gb must be at least volume_default_gb and the largest resource class's disk_gib, and at most 1024."
  }
}

variable "kms_key_id" {
  description = "The environment's data key (the kms module's key_ids[\"data\"]); every volume and snapshot is encrypted with it."
  type        = string
  validation {
    condition     = length(trimspace(var.kms_key_id)) > 0
    error_message = "kms_key_id is required: workspace volumes are always encrypted."
  }
}

variable "image_repository" {
  description = "The private registry repository of RUN-02's runner image (the registry module's repository_urls[\"cloud-runner\"]); hosts pull only from it, by digest."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9./_-]*[a-z0-9]$", var.image_repository)) && !can(regex("[:@]", var.image_repository))
    error_message = "image_repository must be a repository URL without a tag or digest (the adapter adds @sha256:<digest>)."
  }
}

variable "ingress_identities" {
  description = "Identities that may reach a runner's RPC and health ports: platform-api (the gateway, PLT-08, and callRunner, PLT-15). Nothing else, and never from the internet."
  type        = list(string)
  validation {
    condition     = length(var.ingress_identities) >= 1 && alltrue([for i in var.ingress_identities : i != "" && !contains(["*", "0.0.0.0/0", "::/0"], i)])
    error_message = "ingress_identities must name at least one identity, never * or an open range."
  }
}

variable "rpc_port" {
  description = "The runner's RPC port (RUN-01 NEXGILE_RPC_PORT)."
  type        = number
  default     = 9100
  validation {
    condition     = var.rpc_port >= 1024 && var.rpc_port <= 65535 && floor(var.rpc_port) == var.rpc_port
    error_message = "rpc_port must be a whole number from 1024 to 65535."
  }
}

variable "health_port" {
  description = "The runner's health port (RUN-01 NEXGILE_HEALTH_PORT)."
  type        = number
  default     = 9101
  validation {
    condition     = var.health_port >= 1024 && var.health_port <= 65535 && floor(var.health_port) == var.health_port && var.health_port != var.rpc_port
    error_message = "health_port must be a whole number from 1024 to 65535, other than rpc_port."
  }
}

variable "platform_internal" {
  description = "platform-api's internal listener as runners reach it (PLATFORM_INTERNAL_PORT, PLT-15's /internal/v1/runner/ API): the only platform-api address and port a runner may reach."
  type = object({
    address = string
    port    = number
  })
  validation {
    condition     = length(trimspace(var.platform_internal.address)) > 0 && !can(regex("[/:\\s]", var.platform_internal.address)) && var.platform_internal.port >= 1 && var.platform_internal.port <= 65535
    error_message = "platform_internal must be a host name or address without a port or path, and a port from 1 to 65535."
  }
}

variable "otlp_collector" {
  description = "The environment's OpenTelemetry collector for runners (OPS-04, RUN-12): OTLP/HTTP only. Null until OPS-04 runs one."
  type = object({
    address = string
    port    = optional(number, 4318)
  })
  default = null
  validation {
    condition     = var.otlp_collector == null || try(length(trimspace(var.otlp_collector.address)) > 0 && !can(regex("[/:\\s]", var.otlp_collector.address)) && var.otlp_collector.port >= 1 && var.otlp_collector.port <= 65535, false)
    error_message = "otlp_collector must be null, or a host name or address without a port or path and a port from 1 to 65535."
  }
}

variable "egress" {
  description = "Where runner traffic leaves: RUN-09's egress gateway port inside the runner network, and the fixed public addresses of the environment's NAT (the network module's nat_egress_ips)."
  type = object({
    nat_egress_ips = list(string)
    gateway_port   = optional(number, 3128)
  })
  validation {
    condition     = length(var.egress.nat_egress_ips) >= 1 && alltrue([for ip in var.egress.nat_egress_ips : can(cidrhost("${ip}/32", 0))]) && var.egress.gateway_port >= 1 && var.egress.gateway_port <= 65535
    error_message = "egress.nat_egress_ips must list at least one IPv4 address, and egress.gateway_port must be from 1 to 65535."
  }
}

variable "denied_cidrs" {
  description = "Internal ranges no runner may reach besides the always-denied ones: the database's and platform-api's subnets (the network module's private_subnet_cidrs), the control plane, other internal services. The two allowed exceptions are platform_internal and otlp_collector, address and port only."
  type        = list(string)
  validation {
    condition     = length(var.denied_cidrs) >= 1 && alltrue([for c in var.denied_cidrs : can(cidrnetmask(c)) && !contains(["0.0.0.0/0"], c)])
    error_message = "denied_cidrs must list at least one IPv4 range (the private subnets), never 0.0.0.0/0."
  }
}

variable "metadata_hosts" {
  description = "The provider's metadata host names, refused like the link-local range (OPS-11 step 5)."
  type        = list(string)
  default     = ["metadata.google.internal", "metadata.internal", "metadata.azure.com", "instance-data"]
  validation {
    condition     = alltrue([for h in var.metadata_hosts : can(regex("^[a-z0-9][a-z0-9.-]*$", h))])
    error_message = "metadata_hosts must be lower-case host names."
  }
}

variable "internal_dns_zones" {
  description = "Internal DNS zones the runners' resolver never answers (OPS-11 step 5): the zones of platform-api, the database and the control plane."
  type        = list(string)
  validation {
    condition     = length(var.internal_dns_zones) >= 1 && alltrue([for z in var.internal_dns_zones : can(regex("^[a-z0-9][a-z0-9.-]*[a-z0-9]$", z))])
    error_message = "internal_dns_zones must list at least one lower-case zone name."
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
