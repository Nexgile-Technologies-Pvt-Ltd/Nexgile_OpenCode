# Contract of the postgres module (OPS-02 step 2). Every provider
# implementation keeps this file byte for byte.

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

variable "engine_version" {
  description = "PostgreSQL major version (D7: PostgreSQL 16)."
  type        = string
  default     = "16"
  validation {
    condition     = var.engine_version == "16"
    error_message = "engine_version must be \"16\" (ADR 0007, D7)."
  }
}

variable "instance_size" {
  description = "Provider instance class, for example 2 vCPU and 8 GB in staging (sizes in OPS-02 step 3)."
  type        = string
  validation {
    condition     = length(trimspace(var.instance_size)) > 0
    error_message = "instance_size is required."
  }
}

variable "storage_gb" {
  description = "Allocated storage in GB (at least 20)."
  type        = number
  validation {
    condition     = var.storage_gb >= 20 && var.storage_gb <= 65536 && floor(var.storage_gb) == var.storage_gb
    error_message = "storage_gb must be a whole number from 20 to 65536."
  }
}

variable "max_storage_gb" {
  description = "Upper limit for storage autoscaling in GB, or null for no autoscaling."
  type        = number
  default     = null
  validation {
    condition     = var.max_storage_gb == null || try(var.max_storage_gb >= var.storage_gb, false)
    error_message = "max_storage_gb must be null or at least storage_gb."
  }
}

variable "ha" {
  description = "A standby in a second zone with automatic failover. Required in production."
  type        = bool
  default     = false
  validation {
    condition     = var.env != "production" || var.ha
    error_message = "Production needs ha = true (a standby in a second zone)."
  }
}

variable "pitr_enabled" {
  description = "Point-in-time recovery. Always on; retention and copies are set by OPS-06."
  type        = bool
  default     = true
  validation {
    condition     = var.pitr_enabled
    error_message = "Point-in-time recovery cannot be turned off (OPS-06)."
  }
}

variable "deletion_protection" {
  description = "Refuse to delete the database. Required in production."
  type        = bool
  default     = true
  validation {
    condition     = var.env != "production" || var.deletion_protection
    error_message = "Production needs deletion_protection = true."
  }
}

variable "kms_key_id" {
  description = "Key (the kms module's data key) that encrypts storage, snapshots and backups."
  type        = string
  validation {
    condition     = length(trimspace(var.kms_key_id)) > 0
    error_message = "kms_key_id is required: the database is encrypted with the environment's key."
  }
}

variable "subnet_ids" {
  description = "Private subnets (the network module's private_subnet_ids), at least two zones."
  type        = list(string)
  validation {
    condition     = length(var.subnet_ids) >= 2 && length(distinct(var.subnet_ids)) == length(var.subnet_ids)
    error_message = "subnet_ids must list at least two different private subnets."
  }
}

variable "allowed_from" {
  description = "The only identities (security groups, service accounts) that may connect: the api-service identity. Never an address range open to the internet."
  type        = list(string)
  validation {
    condition = (
      length(var.allowed_from) >= 1 &&
      alltrue([for a in var.allowed_from : !contains(["*", "0.0.0.0/0", "::/0", "0.0.0.0"], trimspace(a)) && length(trimspace(a)) > 0])
    )
    error_message = "allowed_from must name at least one identity and never * or 0.0.0.0/0 or ::/0."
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

variable "pitr_retention_days" {
  description = "Days of point-in-time recovery (OPS-06 step 3: 14). A cloud whose service keeps fewer days of transaction logs keeps its maximum (docs/cloud/backups.md)."
  type        = number
  default     = 14
  validation {
    condition     = var.pitr_retention_days >= 1 && var.pitr_retention_days <= 35 && floor(var.pitr_retention_days) == var.pitr_retention_days
    error_message = "pitr_retention_days must be a whole number from 1 to 35."
  }
}

variable "snapshot_retention_days" {
  description = "Days the provider's daily snapshots are kept (OPS-06 step 3: 35, the most any backup is kept, which OPS-07 states to users). 0 takes no daily snapshot: staging while it runs without backups (Aryan, 2026-12-16); production refuses it, and only the AWS folder takes it."
  type        = number
  default     = 35
  validation {
    condition     = (var.snapshot_retention_days == 0 && var.env != "production") || (var.snapshot_retention_days >= 7 && var.snapshot_retention_days <= 35 && floor(var.snapshot_retention_days) == var.snapshot_retention_days)
    error_message = "snapshot_retention_days must be a whole number from 7 to 35 (backups are never kept longer than 35 days), or 0 (no daily snapshot) outside production."
  }
}

variable "backup_region" {
  description = "Region the database's backups are copied to (OPS-06 step 3; docs/cloud/backups.md, Accounts and regions). Required in production; null copies nothing: a conformance run, and staging while it runs without backups (Aryan, 2026-12-16)."
  type        = string
  default     = null
  validation {
    condition     = var.backup_region != null || var.env != "production"
    error_message = "backup_region is required in production: the database's backups are copied to another region (OPS-06)."
  }
  validation {
    condition     = var.backup_region == null || can(regex("^[a-z]+(-[a-z]+)*-?[0-9]+$", var.backup_region)) || can(regex("^[a-z]+[a-z0-9]*$", var.backup_region))
    error_message = "backup_region must be a region name, such as us-west-2, us-east1, centralus or us-phoenix-1."
  }
}
