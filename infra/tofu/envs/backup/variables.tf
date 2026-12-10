# Inputs of the backup environment (OPS-06 step 4): the account that holds
# every environment's daily dumps, in the backup region, apart from the
# environments' own accounts, so neither a deploy role nor an operator of an
# environment can delete a copy. Values only Aryan can give (#580 A, E) are
# null or empty in terraform.tfvars, and their validations stop the plan.

variable "cloud" {
  description = "Cloud of this environment (D2). The backup account is AWS's for Nexgile's own environments; the other clouds' are tracked on #580 D."
  type        = string
  validation {
    condition     = var.cloud == "aws"
    error_message = "The backup environment exists on AWS only so far (#580 D)."
  }
}

variable "region" {
  description = "The backup region (D2: us-west-2), apart from the environments' us-east-2."
  type        = string
}

variable "account_id" {
  description = "The nexgile-backup account's 12-digit id. Aryan gives it on #580 A once the account exists."
  type        = string
  default     = null
  validation {
    condition     = var.account_id != null && can(regex("^[0-9]{12}$", coalesce(var.account_id, "-")))
    error_message = "account_id is the 12-digit id of the nexgile-backup AWS account, which Aryan gives on #580 A once the account exists."
  }
}

variable "tags" {
  description = "Tags for every resource: nexgile:owner and nexgile:cost-center (OPS-02 step 10)."
  type        = map(string)
}

variable "environments" {
  description = "The environments whose dumps this account keeps, by name, with each one's own AWS account id (staging's and production's are Aryan's, #580 A). Their dump job's role nexgile-<env>-backup-dump may only write."
  type        = map(object({ account_id = string }))
  validation {
    condition     = length(var.environments) >= 1 && alltrue([for e, v in var.environments : contains(["staging", "production"], e)])
    error_message = "environments names staging and production only."
  }
  validation {
    condition     = alltrue([for e, v in var.environments : can(regex("^[0-9]{12}$", coalesce(v.account_id, "-")))])
    error_message = "Each environment's account_id is the 12-digit id of its own AWS account, which Aryan gives on #580 A."
  }
}

variable "operator_principals" {
  description = "The IAM roles of the two people who may read the dumps for a restore (Aryan and dev170 until Aryan names someone else, #580 E): IAM Identity Center's permission set roles in this account. Empty: nobody reads."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for p in var.operator_principals : can(regex("^arn:aws[a-z-]*:iam::[0-9]{12}:role/.+$", p))])
    error_message = "operator_principals are IAM role ARNs."
  }
  validation {
    condition     = length(var.operator_principals) <= 2
    error_message = "At most two people read the backup account (the owner's answers, item 2)."
  }
}

variable "dump_retention_days" {
  description = "Days each dump is kept, under Object Lock in compliance mode: nobody, the account's root included, deletes it sooner (OPS-06: 35)."
  type        = number
  default     = 35
  validation {
    condition     = var.dump_retention_days >= 35 && var.dump_retention_days <= 400
    error_message = "Dumps are kept at least 35 days (OPS-06) and at most 400."
  }
}

variable "access_log_days" {
  description = "Days the access log of the dump buckets is kept (every read is logged; at least 400: a year and a margin)."
  type        = number
  default     = 400
  validation {
    condition     = var.access_log_days >= 400
    error_message = "Access logs are kept at least 400 days."
  }
}
