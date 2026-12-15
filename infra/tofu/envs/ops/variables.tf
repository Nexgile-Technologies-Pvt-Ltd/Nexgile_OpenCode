variable "cloud" {
  description = "Cloud of this environment (D2): picks modules/<name>/<cloud>/. Nexgile's own environments run on aws."
  type        = string
  validation {
    condition     = contains(["aws", "gcp", "azure", "oci"], var.cloud)
    error_message = "cloud must be aws, gcp, azure or oci."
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

variable "tags" {
  description = "Tags for every resource: nexgile:owner and nexgile:cost-center (OPS-02 step 10)."
  type        = map(string)
}

variable "organization_trail" {
  description = "Record every account of the AWS Organization in one trail. Needs the ops account to be CloudTrail's delegated administrator (set once from the management account)."
  type        = bool
  default     = true
}

variable "audit_log_days" {
  description = "Days audit logs are kept before they expire (at least 400: a year and a margin)."
  type        = number
  default     = 400
  validation {
    condition     = var.audit_log_days >= 400
    error_message = "Audit logs are kept at least 400 days."
  }
}

variable "repository" {
  description = "GitHub repository whose nightly drift workflow may read the state, owner/name (OPS-03)."
  type        = string
  default     = "Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode"
  validation {
    condition     = can(regex("^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$", var.repository))
    error_message = "repository must be owner/name."
  }
}

variable "drift_environments" {
  description = "Environments the nightly drift check plans (OPS-03): each gets a role that may read only its own state."
  type        = list(string)
  default     = ["staging", "production"]
  validation {
    condition     = alltrue([for e in var.drift_environments : contains(["staging", "production"], e)])
    error_message = "drift_environments may name staging and production only."
  }
}
