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
