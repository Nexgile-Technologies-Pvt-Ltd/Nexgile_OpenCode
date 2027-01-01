# Contract of the kms module (OPS-02 step 2). Every provider
# implementation keeps this file byte for byte.

variable "env" {
  description = "Environment: staging, production or ops, or conf<run> for an OPS-17 conformance run (conf and up to 6 lowercase letters and digits, so no name is longer than production's)."
  type        = string
  validation {
    condition     = contains(["staging", "production", "ops"], var.env) || can(regex("^conf[a-z0-9]{1,6}$", var.env)) || can(regex("^cust[a-z0-9]{1,6}$", var.env))
    error_message = "env must be staging, production or ops, or conf and up to 6 lowercase letters and digits (an OPS-17 conformance run), or cust and up to 6 lowercase letters and digits (an installation for one customer, CTL-10)."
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

variable "purposes" {
  description = "One key per purpose: data at rest, workspace secrets (PLT-09) and backups (OPS-06)."
  type        = list(string)
  default     = ["data", "workspace-secrets", "backups"]
  validation {
    condition = (
      length(distinct(var.purposes)) == length(var.purposes) &&
      length(setsubtract(toset(["data", "workspace-secrets", "backups"]), toset(var.purposes))) == 0 &&
      alltrue([for p in var.purposes : can(regex("^[a-z][a-z0-9-]{1,30}$", p))])
    )
    error_message = "purposes must hold data, workspace-secrets and backups, each once, in lower case."
  }
}

variable "rotation_enabled" {
  description = "Yearly automatic rotation of every key. Always on."
  type        = bool
  default     = true
  validation {
    condition     = var.rotation_enabled
    error_message = "Key rotation cannot be turned off."
  }
}

variable "deletion_window_days" {
  description = "Days a key waits after a deletion request before it is destroyed (7 to 30)."
  type        = number
  default     = 30
  validation {
    condition     = var.deletion_window_days >= 7 && var.deletion_window_days <= 30 && floor(var.deletion_window_days) == var.deletion_window_days
    error_message = "deletion_window_days must be a whole number from 7 to 30."
  }
}

variable "subnet_ids" {
  description = "Private subnets (the network module's private_subnet_ids) whose workloads read the store's secrets. Azure Key Vault has a firewall, which admits these subnets through the network's service endpoint (AKS mounts secrets from there); the other clouds' key stores are reached through IAM alone and ignore this. Empty: no subnet is admitted."
  type        = list(string)
  default     = []
  validation {
    condition     = length(distinct(var.subnet_ids)) == length(var.subnet_ids) && alltrue([for s in var.subnet_ids : length(trimspace(s)) > 0 && !contains(["*", "0.0.0.0/0", "::/0"], s)])
    error_message = "subnet_ids must name distinct subnets, never * or an open range."
  }
}

variable "allowed_cidrs" {
  description = "Public IPv4 addresses the firewall of a key store that has one (Azure Key Vault) admits besides trusted Azure services and subnet_ids: creating keys and secret entries, writing the database's admin password and reading them back at the next plan are calls to the vault itself, so this is the deploy job's own address (/32) while it plans and applies. The other clouds ignore this. Empty: no address is admitted."
  type        = list(string)
  default     = []
  validation {
    condition = alltrue([for c in var.allowed_cidrs : try(
      !strcontains(c, ":") && tonumber(split("/", c)[1]) >= 24 && tonumber(split("/", c)[1]) <= 32 &&
      !anytrue([for r in ["0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.168.0.0/16"] :
      cidrhost("${cidrhost(c, 0)}/${split("/", r)[1]}", 0) == cidrhost(r, 0)]),
      false
    )])
    error_message = "allowed_cidrs must list public IPv4 ranges of /24 or narrower (the deploy job's own /32), never a private, link-local or open range: Key Vault's firewall takes public IPv4 addresses only."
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

variable "replica_region" {
  description = "Region each key is copied to (OPS-06; docs/cloud/backups.md, Each cloud's copies), so what is encrypted under it (the database's and objects' copies, the platform secrets' replicas, PLT-09's wrapped organisation keys) stays readable when the environment's region is lost. On AWS every key becomes multi-Region with a replica there. The other clouds refuse it until their conformance accounts (#580 D). Staging and production set it to their backup_region; null copies nothing."
  type        = string
  default     = null
  validation {
    condition     = var.replica_region == null || can(regex("^[a-z]+(-[a-z]+)*-?[0-9]+$", var.replica_region)) || can(regex("^[a-z]+[a-z0-9]*$", var.replica_region))
    error_message = "replica_region must be a region name, such as us-west-2, us-east1, centralus or us-phoenix-1."
  }
}
