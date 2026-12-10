# Inputs of the DR environment (OPS-06 steps 4 and 10): the isolated account
# where the monthly production drills restore a copy, apart from every
# environment's own account and from the backup account. Values only Aryan can
# give (#580 A) are null in terraform.tfvars, and their validations stop the
# plan.

variable "cloud" {
  description = "Cloud of this environment (D2). The DR account is AWS's for Nexgile's own environments; the other clouds' are tracked on #580 D."
  type        = string
  validation {
    condition     = var.cloud == "aws"
    error_message = "The DR environment exists on AWS only so far (#580 D)."
  }
}

variable "region" {
  description = "Region of the drills' copies: the backup region (D2: us-west-2), where the dumps and the database's copies are."
  type        = string
  validation {
    condition     = can(regex("^[a-z]{2}(-[a-z]+)+-[0-9]$", var.region))
    error_message = "region is an AWS region name, such as us-west-2."
  }
}

variable "account_id" {
  description = "The nexgile-dr account's 12-digit id. Aryan gives it on #580 A once the account exists."
  type        = string
  default     = null
  validation {
    condition     = var.account_id != null && can(regex("^[0-9]{12}$", coalesce(var.account_id, "-")))
    error_message = "account_id is the 12-digit id of the nexgile-dr AWS account, which Aryan gives on #580 A once the account exists."
  }
}

variable "tags" {
  description = "Tags for every resource: nexgile:owner and nexgile:cost-center (OPS-02 step 10)."
  type        = map(string)
  validation {
    condition     = contains(keys(var.tags), "nexgile:owner") && contains(keys(var.tags), "nexgile:cost-center")
    error_message = "tags must set nexgile:owner and nexgile:cost-center."
  }
}

variable "repository" {
  description = "GitHub repository whose clean-up workflow (.github/workflows/dr-cleanup.yml) may take the clean-up role, owner/name."
  type        = string
  validation {
    condition     = can(regex("^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$", var.repository))
    error_message = "repository must be owner/name, without wildcards."
  }
}

variable "github_environment" {
  description = "The GitHub environment the clean-up workflow runs in; the role trusts only its jobs' tokens."
  type        = string
  default     = "dr-cleanup"
  validation {
    condition     = can(regex("^[A-Za-z0-9_.-]+$", var.github_environment))
    error_message = "github_environment is a GitHub environment name, without wildcards."
  }
}

variable "max_age_hours" {
  description = "Hours a drill's copy may live before the clean-up deletes it (OPS-06's privacy rule: DR account copies are destroyed within 24 h). The workflow passes it to cleanup-drill.ts; this environment only documents it in its output."
  type        = number
  default     = 24
  validation {
    condition     = var.max_age_hours >= 1 && var.max_age_hours <= 24 && floor(var.max_age_hours) == var.max_age_hours
    error_message = "max_age_hours is a whole number of hours from 1 to 24: a drill's copy never outlives a day."
  }
}
