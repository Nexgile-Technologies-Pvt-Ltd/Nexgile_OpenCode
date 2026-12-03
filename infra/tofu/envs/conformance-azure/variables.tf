variable "cloud" {
  description = "Cloud of this environment (D2): picks modules/<name>/<cloud>/. envs/conformance-azure is the Azure run, so only azure."
  type        = string
  validation {
    condition     = var.cloud == "azure"
    error_message = "envs/conformance-azure runs on azure: its provider and stand-ins are Azure's."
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

variable "subscription_id" {
  description = "The conformance subscription's id (#378 item 2), from the workflow's repository variable."
  type        = string
  validation {
    condition     = can(regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", var.subscription_id))
    error_message = "subscription_id must be an Azure subscription id (a lowercase GUID)."
  }
}

variable "location" {
  description = "Region of the run."
  type        = string
  default     = "eastus2"
}

variable "zones" {
  description = "Two zones of location, as <location>-<number>."
  type        = list(string)
  default     = ["eastus2-1", "eastus2-2"]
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
  description = "Microsoft Entra object ids that administer the run's cluster: the workflow's own identity, so its suites can reach the cluster."
  type        = list(string)
}

variable "api_allowed_cidrs" {
  description = "The workflow job's own address, so its suites reach the cluster's API. Empty (the default) keeps the API inside the network."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for c in var.api_allowed_cidrs : can(regex("^[0-9.]+/32$", c)) && can(cidrhost(c, 0))])
    error_message = "api_allowed_cidrs must list single IPv4 addresses (/32): a run opens its API to the workflow's job and nothing else."
  }
}

variable "deployer_cidrs" {
  description = "The workflow job's own address (one /32), which the run's Key Vault firewall admits: creating the run's keys and secret entries, writing the database's admin password and deleting them again are calls to the vault itself. The workflow finds it before the apply."
  type        = list(string)
  validation {
    condition     = length(var.deployer_cidrs) == 1 && alltrue([for c in var.deployer_cidrs : can(regex("^[0-9.]+/32$", c)) && can(cidrhost(c, 0))])
    error_message = "deployer_cidrs must hold the workflow job's own IPv4 address as one /32: the run's vault admits that job and nothing else."
  }
}

variable "monthly_budget_usd" {
  description = "The conformance subscription's monthly budget (OPS-17 step 4)."
  type        = number
}

variable "alert_recipients" {
  description = "Where budget alerts go: the ops email address and the on-call channel (OPS-04)."
  type        = list(string)
}

variable "tags" {
  description = "Tags for every resource: nexgile:owner and nexgile:cost-center (OPS-02 step 10)."
  type        = map(string)
}
