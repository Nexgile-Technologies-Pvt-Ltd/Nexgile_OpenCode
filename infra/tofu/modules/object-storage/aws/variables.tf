# Contract of the object-storage module (OPS-02 step 2). Every provider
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

variable "name_prefix" {
  description = "First part of every bucket name: <name_prefix>-<env>-<bucket>."
  type        = string
  default     = "nexgile"
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,20}$", var.name_prefix))
    error_message = "name_prefix must be 2 to 21 lower-case letters, digits or hyphens."
  }
}

variable "buckets" {
  description = "Buckets by name (objects, exports, web-static, web-frames, backups). Every bucket is encrypted and never public; settings of objects and exports follow PLT-17 step 10."
  type = map(object({
    versioning = bool
    kms_key_id = string
    public     = optional(bool, false)
    lifecycle = optional(object({
      expire_days                     = optional(number)
      noncurrent_expire_days          = optional(number)
      abort_incomplete_multipart_days = optional(number, 1)
    }), {})
    cors = optional(list(object({
      allowed_methods = list(string)
      allowed_origins = list(string)
      allowed_headers = optional(list(string), [])
      expose_headers  = optional(list(string), [])
      max_age_seconds = optional(number, 3600)
    })), [])
  }))

  validation {
    condition     = length(var.buckets) >= 1 && alltrue([for k, b in var.buckets : can(regex("^[a-z][a-z0-9-]{1,30}[a-z0-9]$", k))])
    error_message = "Bucket names must be 3 to 32 lower-case letters, digits or hyphens."
  }
  validation {
    condition     = alltrue([for k, b in var.buckets : !b.public])
    error_message = "No bucket is public: public access is blocked everywhere, and web-static and web-frames are served only through the CDN."
  }
  validation {
    condition     = alltrue([for k, b in var.buckets : length(trimspace(b.kms_key_id)) > 0])
    error_message = "Every bucket is encrypted with the environment's key: kms_key_id is required."
  }
  validation {
    condition = alltrue(flatten([for k, b in var.buckets : [for rule in b.cors : [
      for o in rule.allowed_origins : can(regex("^https://[a-z0-9.-]+(:[0-9]+)?$", o))
    ]]]))
    error_message = "CORS origins must be https:// origins without a path; never a wildcard."
  }
  validation {
    condition = alltrue(flatten([for k, b in var.buckets : [for rule in b.cors : [
      for m in rule.allowed_methods : contains(k == "exports" ? ["PUT", "GET"] : ["PUT"], m)
    ]]]))
    error_message = "CORS methods: PUT on objects, PUT and GET on exports (PLT-17 step 10)."
  }
  validation {
    condition     = alltrue([for k, b in var.buckets : length(b.cors) == 0 if !contains(["objects", "exports"], k)])
    error_message = "Only objects and exports accept browser requests; other buckets have no CORS rules."
  }
  validation {
    condition     = !contains(keys(var.buckets), "objects") || try(var.buckets["objects"].versioning && var.buckets["objects"].lifecycle.noncurrent_expire_days >= 35, false)
    error_message = "objects must be versioned, with non-current versions kept at least 35 days (PLT-17 step 10, OPS-06)."
  }
  validation {
    condition     = !contains(keys(var.buckets), "exports") || try(!var.buckets["exports"].versioning && var.buckets["exports"].lifecycle.expire_days >= 8, false)
    error_message = "exports is not versioned and expires objects after 8 days or more, behind the 7-day sweep (PLT-17 step 10)."
  }
  validation {
    condition     = !contains(keys(var.buckets), "backups") || try(var.buckets["backups"].versioning, false)
    error_message = "backups must be versioned (OPS-06)."
  }
  validation {
    condition = alltrue([for k, b in var.buckets : (
      b.lifecycle.abort_incomplete_multipart_days >= 1 && b.lifecycle.abort_incomplete_multipart_days <= 7 &&
      (b.lifecycle.expire_days == null || try(b.lifecycle.expire_days >= 1, false)) &&
      (b.lifecycle.noncurrent_expire_days == null || try(b.lifecycle.noncurrent_expire_days >= 1 && b.versioning, false))
    )])
    error_message = "Lifecycle days must be positive; incomplete uploads are aborted within 1 to 7 days; non-current expiry needs versioning."
  }
}

variable "allowed_cidrs" {
  description = "Public IPv4 addresses that may reach the buckets a CDN serves (web-static and web-frames) where the provider filters them by network: on Azure each is the website of an account whose firewall admits only these and the CDN's private connection, so this is the deploy job's own address (/32), which uploads the build and sets the website while it applies. The other clouds ignore this. Empty: no address is admitted."
  type        = list(string)
  default     = []
  validation {
    condition = alltrue([for c in var.allowed_cidrs : try(
      !strcontains(c, ":") && tonumber(split("/", c)[1]) >= 24 && tonumber(split("/", c)[1]) <= 32 &&
      !anytrue([for r in ["0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.168.0.0/16"] :
      cidrhost("${cidrhost(c, 0)}/${split("/", r)[1]}", 0) == cidrhost(r, 0)]),
      false
    )])
    error_message = "allowed_cidrs must list public IPv4 ranges of /24 or narrower (the deploy job's own /32), never a private, link-local or open range."
  }
}

variable "deletion_protection" {
  description = "Refuse to delete a bucket that holds objects. Required in production."
  type        = bool
  default     = true
  validation {
    condition     = var.env != "production" || var.deletion_protection
    error_message = "Production needs deletion_protection = true."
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
  description = "Region the objects bucket is copied to (OPS-06 step 5; docs/cloud/backups.md, Each cloud's copies): a replica bucket where the cloud replicates between buckets (AWS), the second region of the bucket where the cloud keeps one bucket in two (a dual-region bucket on Google Cloud, geo-zone-redundant storage on Azure, which copies to the region's pair). Staging and production set it to their backup_region; null copies nothing."
  type        = string
  default     = null
  validation {
    condition     = var.replica_region == null || can(regex("^[a-z]+(-[a-z]+)*-?[0-9]+$", var.replica_region)) || can(regex("^[a-z]+[a-z0-9]*$", var.replica_region))
    error_message = "replica_region must be a region name, such as us-west-2, us-east1, centralus or us-phoenix-1."
  }
}
