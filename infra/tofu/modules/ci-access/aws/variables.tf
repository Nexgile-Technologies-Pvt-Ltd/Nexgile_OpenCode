# Contract of the ci-access module (OPS-02 step 2). Every provider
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

variable "repository" {
  description = "GitHub repository whose workflows may deploy, owner/name."
  type        = string
  default     = "Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode"
  validation {
    condition     = can(regex("^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$", var.repository))
    error_message = "repository must be owner/name, without wildcards."
  }
}

variable "github_environment" {
  description = "GitHub environment whose jobs get the deploy role. Must equal env, so a staging job can never get the production role."
  type        = string
  validation {
    condition     = var.github_environment == var.env
    error_message = "github_environment must equal env (staging or production)."
  }
}

variable "max_session_seconds" {
  description = "Longest session of the deploy role (15 minutes to 12 hours)."
  type        = number
  default     = 3600
  validation {
    condition     = var.max_session_seconds >= 900 && var.max_session_seconds <= 43200
    error_message = "max_session_seconds must be from 900 to 43200."
  }
}

variable "dr_drill_permissions" {
  description = "OPS-06: what the role of the DR drill workflow (.github/workflows/dr-drill.yml, GitHub environment <env>-dr-drill) may do: the drill job's starter_permissions (scheduled-job), which start that job and read its log, and nothing else. Empty: no such role. Staging only (production's drills are run from the DR account). On AWS IAM statements."
  type = list(object({
    sid       = string
    actions   = list(string)
    resources = list(string)
    effect    = optional(string, "Allow")
    conditions = optional(list(object({
      test     = string
      variable = string
      values   = list(string)
    })), [])
  }))
  default = []
  validation {
    condition     = var.env == "staging" || length(var.dr_drill_permissions) == 0
    error_message = "Only staging has a DR drill workflow role; production's drills run from the DR account (docs/cloud/backups.md)."
  }
  validation {
    condition     = alltrue([for p in var.dr_drill_permissions : can(regex("^[A-Za-z0-9]+$", p.sid)) && length(p.actions) > 0 && length(p.resources) > 0 && !contains(p.actions, "*") && !contains(p.resources, "*") && contains(["Allow", "Deny"], p.effect)])
    error_message = "Each dr_drill_permissions statement needs a sid of letters and digits, actions and resources (never *), and Allow or Deny."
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

variable "oci_token_exchange" {
  description = "Oracle Cloud only: the identity domain that exchanges a job's GitHub token for an OCI session token (identity_domain_url, https://idcs-<id>.identity.oraclecloud.com), and the client id of that domain's confidential application, the one client allowed to call the exchange. A person creates the application and stores its id and secret in the GitHub environments <env> and <env>-launch-status; OpenTofu never creates it, so its secret never reaches state (#416). Null on the other clouds, which ignore it."
  type = object({
    identity_domain_url = string
    client_id           = string
  })
  default = null
  validation {
    condition = var.oci_token_exchange == null || try(
      can(regex("^https://idcs-[a-z0-9]+\\.identity\\.oraclecloud\\.com(:443)?$", var.oci_token_exchange.identity_domain_url)) &&
      can(regex("^[A-Za-z0-9_-]{8,128}$", var.oci_token_exchange.client_id)),
      false
    )
    error_message = "oci_token_exchange must be null, or set identity_domain_url to the identity domain's URL (https://idcs-<id>.identity.oraclecloud.com, optionally with :443) and client_id to its confidential application's client id (8 to 128 letters, digits, - or _)."
  }
}
