# Contract of the budgets module (OPS-02 step 2). Every provider
# implementation keeps this file byte for byte.

variable "env" {
  description = "Environment: staging, production or ops."
  type        = string
  validation {
    condition     = contains(["staging", "production", "ops"], var.env)
    error_message = "env must be staging, production or ops."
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

variable "monthly_budget_usd" {
  description = "Monthly budget of the account in US dollars. Required, no default: Aryan sets it in terraform.tfvars."
  type        = number
  validation {
    condition     = var.monthly_budget_usd > 0 && var.monthly_budget_usd < 10000000
    error_message = "monthly_budget_usd must be a positive amount in US dollars."
  }
}

variable "actual_thresholds" {
  description = "Percentages of actual spend that send an alert."
  type        = list(number)
  default     = [50, 80, 100]
  validation {
    condition     = contains(var.actual_thresholds, 100) && alltrue([for t in var.actual_thresholds : t > 0 && t <= 1000])
    error_message = "actual_thresholds must include 100 and hold percentages from 1 to 1000."
  }
}

variable "forecast_thresholds" {
  description = "Percentages of forecast spend that send an alert."
  type        = list(number)
  default     = [100]
  validation {
    condition     = contains(var.forecast_thresholds, 100) && alltrue([for t in var.forecast_thresholds : t > 0 && t <= 1000])
    error_message = "forecast_thresholds must include 100 and hold percentages from 1 to 1000."
  }
}

variable "alert_recipients" {
  description = "Where alerts go: the ops email address and the on-call channel (OPS-04)."
  type        = list(string)
  validation {
    condition     = length(var.alert_recipients) >= 1 && alltrue([for r in var.alert_recipients : length(trimspace(r)) > 0])
    error_message = "alert_recipients must name at least one recipient."
  }
}
