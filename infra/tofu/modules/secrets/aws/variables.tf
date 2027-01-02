# Contract of the secrets module (OPS-02 step 2). Every provider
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

variable "names" {
  description = "Secret names (step 7 of OPS-02). Entries are created empty: a person sets each value in the secret manager, so no value is ever an input or reaches state."
  type        = list(string)
  validation {
    condition = (
      length(var.names) >= 1 &&
      length(distinct(var.names)) == length(var.names) &&
      alltrue([for n in var.names : can(regex("^[A-Z][A-Z0-9_]{1,127}$", n))])
    )
    error_message = "names must be distinct upper-case environment variable names, for example DATABASE_URL."
  }
}

variable "kms_key_id" {
  description = "Key (the kms module's data key) that encrypts the secret values."
  type        = string
  validation {
    condition     = length(trimspace(var.kms_key_id)) > 0
    error_message = "kms_key_id is required."
  }
}

variable "readers" {
  description = "Workload identities allowed to read each secret, by secret name. A name missing here is readable by nobody but the break-glass role."
  type        = map(list(string))
  default     = {}
  validation {
    condition     = alltrue([for n, ids in var.readers : contains(var.names, n) && alltrue([for id in ids : id != "*" && length(trimspace(id)) > 0])])
    error_message = "readers may only name secrets listed in names, and never a wildcard reader."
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

variable "replica" {
  description = "Region every secret is copied to, with the key (the kms module's replica of the data key) that encrypts the copies there (OPS-06; docs/runbooks/region-failover.md): the platform comes back in the backup region with its secrets. On AWS each secret gets a Secrets Manager replica, which keeps the value, its versions and the resource policy in step. The other clouds refuse it until their conformance accounts (#580 D). Null copies nothing."
  type = object({
    region     = string
    kms_key_id = string
  })
  default = null
  validation {
    condition = var.replica == null || try(
      (can(regex("^[a-z]+(-[a-z]+)*-?[0-9]+$", var.replica.region)) || can(regex("^[a-z]+[a-z0-9]*$", var.replica.region))) &&
      length(trimspace(var.replica.kms_key_id)) > 0,
      false
    )
    error_message = "replica must be null, or name a region (us-west-2) and the key in that region."
  }
}
