variable "cloud" {
  description = "Cloud of this environment (D2): picks modules/<name>/<cloud>/. envs/conformance-oci is the Oracle Cloud run, so only oci."
  type        = string
  validation {
    condition     = var.cloud == "oci"
    error_message = "envs/conformance-oci runs on oci: its provider and stand-ins are Oracle's."
  }
}

variable "run" {
  description = "The conformance run (OPS-17): up to six lowercase letters and digits, the workflow run's id in base 36. Every name carries it (env conf<run>), so a run never meets the names an earlier one left behind."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9]{1,6}$", var.run))
    error_message = "run must be one to six lowercase letters and digits."
  }
}

variable "expires_at" {
  description = "When the clean-up job may delete what this run left (RFC 3339, UTC, at most 24 hours ahead): every resource carries it as nexgile:expires."
  type        = string
  validation {
    condition     = can(regex("^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$", var.expires_at)) && can(formatdate("YYYY", var.expires_at))
    error_message = "expires_at must be an RFC 3339 time in UTC, like 2026-12-04T09:00:00Z."
  }
}

variable "oci" {
  description = "The conformance tenancy, the compartment the runs share (#378 item 2) and the region, from the workflow's repository variables. Every name in it is the run's own."
  type = object({
    tenancy_id     = string
    compartment_id = string
    region         = string
  })
}

variable "zones" {
  description = "Names of the run's two subnets of each kind (OCI subnets are regional)."
  type        = list(string)
  default     = ["ad-1", "ad-2"]
  validation {
    condition     = length(var.zones) == 2
    error_message = "A conformance run uses two zones."
  }
}

variable "cidr" {
  description = "The run's private range."
  type        = string
  default     = "10.40.0.0/16"
}

variable "admin_identities" {
  description = "Group or dynamic group OCIDs that administer the run's cluster: the workflow's own, so its suites can reach the cluster through a Bastion session."
  type        = list(string)
}

variable "monthly_budget_usd" {
  description = "The conformance compartment's monthly budget (OPS-17 step 4)."
  type        = number
}

variable "alert_recipients" {
  description = "Where budget alerts go: email addresses only on OCI: the ops address and the on-call channel's email integration (OPS-04)."
  type        = list(string)
}

variable "tags" {
  description = "Tags for every resource: nexgile:owner and nexgile:cost-center (OPS-02 step 10)."
  type        = map(string)
}
