# Contract of the access module (OPS-02 step 8). Every provider
# implementation keeps this file byte for byte.

variable "env" {
  description = "Environment: staging or production."
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.env)
    error_message = "env must be staging or production."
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
  description = "The environment's cluster (the cluster module's cluster_id): the operator, support and launch-status identities get their Kubernetes groups in it."
  type        = string
  validation {
    condition     = length(trimspace(var.cluster_id)) > 0
    error_message = "cluster_id must name the cluster."
  }
}

variable "operator_principals" {
  description = "Who may take the operator role: on AWS the IAM role ARNs of the IAM Identity Center permission set Aryan gives the on-call engineers (a * only in the role's path or after its name, for Identity Center's suffix). Empty: no operator role."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for p in var.operator_principals : length(trimspace(p)) > 0 && trimspace(p) != "*"]) && length(distinct(var.operator_principals)) == length(var.operator_principals)
    error_message = "operator_principals must name identities, each once, never *."
  }
}

variable "support_principals" {
  description = "Who may take the read-only support role, as operator_principals (the permission set Aryan gives support). Empty: no support role."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for p in var.support_principals : length(trimspace(p)) > 0 && trimspace(p) != "*"]) && length(distinct(var.support_principals)) == length(var.support_principals)
    error_message = "support_principals must name identities, each once, never *."
  }
}

variable "launch_status_role_id" {
  description = "ci-access's launch_status_role_id (OPS-10): it gets the Kubernetes group that may start only platform-api's scripts/launch-status.ts task."
  type        = string
  validation {
    condition     = length(trimspace(var.launch_status_role_id)) > 0
    error_message = "launch_status_role_id must name ci-access's launch-status role."
  }
}

variable "drift_role_id" {
  description = "ci-access's drift_role_id (OPS-03): it gets the Kubernetes group that may read the objects OpenTofu keeps in the cluster, for the nightly drift plan, and never a Secret."
  type        = string
  validation {
    condition     = length(trimspace(var.drift_role_id)) > 0
    error_message = "drift_role_id must name ci-access's drift role."
  }
}

variable "break_glass_role_name" {
  description = "The break-glass role Aryan makes by hand in the environment's account (#580): every session of it raises the break-glass alert. The module never creates or changes it."
  type        = string
  default     = "nexgile-break-glass"
  validation {
    condition     = can(regex("^[A-Za-z0-9+=,.@_-]{1,64}$", var.break_glass_role_name))
    error_message = "break_glass_role_name must be a role name (letters, digits and +=,.@_-, at most 64 characters)."
  }
}

variable "alert_recipients" {
  description = "Email addresses told of every break-glass session (the ops address, OPS-04); OPS-04's paging integration subscribes to break_glass_alert_id by hand, so its address never enters the state."
  type        = list(string)
  validation {
    condition     = length(var.alert_recipients) >= 1 && alltrue([for r in var.alert_recipients : can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", r))])
    error_message = "alert_recipients must list at least one email address."
  }
}

variable "data_key_id" {
  description = "The environment's data key (the kms module's key_ids[\"data\"]): a database the operator restores is encrypted with it."
  type        = string
  validation {
    condition     = length(trimspace(var.data_key_id)) > 0
    error_message = "data_key_id must name the data key."
  }
}

variable "database_id" {
  description = "The database the operator restores from (the postgres module's identifier); restores go to new instances only, named <database_id>-restore-<name>."
  type        = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,40}$", var.database_id))
    error_message = "database_id must be the database instance's name (lower case, at most 41 characters, so a restore's name fits)."
  }
}

variable "restore_buckets" {
  description = "Buckets whose earlier object versions the operator may restore (the object-storage module's bucket_names[\"objects\"]): OPS-06's restore-object.ts."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for b in var.restore_buckets : can(regex("^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$", b))])
    error_message = "restore_buckets must list bucket names."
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
