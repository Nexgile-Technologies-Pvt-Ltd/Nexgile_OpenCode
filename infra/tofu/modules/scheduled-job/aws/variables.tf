# Contract of the scheduled-job module (OPS-06 step 3): one container that runs
# to completion on a schedule, or only when started (schedule null), in the
# environment's private subnets. Every provider implementation keeps this file
# byte for byte.

variable "env" {
  description = "Environment: staging, production, backup or dr (OPS-06's accounts)."
  type        = string
  validation {
    condition     = contains(["staging", "production", "backup", "dr"], var.env)
    error_message = "env must be staging, production, backup or dr."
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

variable "name" {
  description = "The job's name, such as backup-dump, dr-drill or drill-cleanup: resources are nexgile-<env>-<name>."
  type        = string
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,30}[a-z0-9]$", var.name))
    error_message = "name must be 4 to 32 lower-case letters, digits or hyphens, starting with a letter."
  }
}

variable "image" {
  description = "The image, pinned by digest (OPS-03 pushes it): <repository>@sha256:<digest>."
  type        = string
  validation {
    condition     = can(regex("^[^@\\s]+@sha256:[0-9a-f]{64}$", var.image))
    error_message = "image must be pinned by digest (<repository>@sha256:<64 hex>), never a tag."
  }
}

variable "command" {
  description = "The command the container runs, such as [\"bun\", \"/app/dump-job.js\"]."
  type        = list(string)
  validation {
    condition     = length(var.command) >= 1 && alltrue([for c in var.command : length(c) > 0])
    error_message = "command must name at least the program."
  }
}

variable "schedule" {
  description = "When it runs, in UTC: a cron expression of 5 fields (minute hour day month weekday), such as \"0 2 * * *\" for 02:00 every day. Null: it runs only when started (a drill's workflow starts it)."
  type        = string
  default     = null
  validation {
    condition     = var.schedule == null || can(regex("^\\S+ \\S+ \\S+ \\S+ \\S+$", var.schedule))
    error_message = "schedule must be a cron expression of 5 fields, or null."
  }
}

variable "cpu" {
  description = "vCPU of the container (0.25 to 4)."
  type        = number
  default     = 1
  validation {
    condition     = contains([0.25, 0.5, 1, 2, 4], var.cpu)
    error_message = "cpu must be 0.25, 0.5, 1, 2 or 4."
  }
}

variable "memory_mb" {
  description = "Memory of the container in MB (512 to 16384)."
  type        = number
  default     = 2048
  validation {
    condition     = var.memory_mb >= 512 && var.memory_mb <= 16384 && floor(var.memory_mb) == var.memory_mb
    error_message = "memory_mb must be a whole number from 512 to 16384."
  }
}

variable "scratch_gb" {
  description = "Disk the job writes to (the dump before its upload), in GB (21 to 200)."
  type        = number
  default     = 50
  validation {
    condition     = var.scratch_gb >= 21 && var.scratch_gb <= 200 && floor(var.scratch_gb) == var.scratch_gb
    error_message = "scratch_gb must be a whole number from 21 to 200."
  }
}

variable "timeout_minutes" {
  description = "A run is stopped after this long (the dump job's own limit is shorter)."
  type        = number
  default     = 180
  validation {
    condition     = var.timeout_minutes >= 5 && var.timeout_minutes <= 720 && floor(var.timeout_minutes) == var.timeout_minutes
    error_message = "timeout_minutes must be a whole number from 5 to 720."
  }
}

variable "env_vars" {
  description = "Plain settings of the container (never a secret: those are secret_refs)."
  type        = map(string)
  default     = {}
  validation {
    condition     = alltrue([for k, v in var.env_vars : can(regex("^[A-Z][A-Z0-9_]*$", k)) && !can(regex("(PASSWORD|SECRET|TOKEN|PRIVATE_KEY|_URL|_HEADERS)$", k))])
    error_message = "env_vars names are upper-case, and a secret, a connection URL or OTLP headers go in secret_refs."
  }
}

variable "secret_refs" {
  description = "Settings read from the secrets manager, by variable name: the secrets module's secret_refs, such as DATABASE_BACKUP_URL."
  type        = map(string)
  default     = {}
  validation {
    condition     = alltrue([for k, v in var.secret_refs : can(regex("^[A-Z][A-Z0-9_]*$", k)) && length(trimspace(v)) > 0])
    error_message = "secret_refs maps upper-case variable names to secret references."
  }
}

variable "subnet_ids" {
  description = "Private subnets it runs in (the network module's private_subnet_ids): the database's, so the dump job reaches it."
  type        = list(string)
  validation {
    condition     = length(var.subnet_ids) >= 1
    error_message = "subnet_ids must list at least one private subnet."
  }
}

variable "permissions" {
  description = "What the job's own identity may do, as statements of the provider's policy language (on AWS IAM statements: { sid, actions, resources, conditions }). Nothing else is granted beyond reading its own secrets and writing its log."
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
    condition     = alltrue([for p in var.permissions : can(regex("^[A-Za-z0-9]+$", p.sid)) && length(p.actions) > 0 && length(p.resources) > 0 && !contains(p.actions, "*") && contains(["Allow", "Deny"], p.effect)])
    error_message = "Each permission needs a sid of letters and digits, at least one action (never *) and one resource, and Allow or Deny."
  }
}

variable "log_days" {
  description = "Days the job's log is kept."
  type        = number
  default     = 90
  validation {
    condition     = contains([30, 60, 90, 120, 150, 180, 365, 400], var.log_days)
    error_message = "log_days must be one of 30, 60, 90, 120, 150, 180, 365 or 400."
  }
}

variable "oci" {
  description = "Oracle Cloud only: the tenancy, the environment's compartment and the region. Null on the other clouds, which ignore it."
  type = object({
    tenancy_id     = string
    compartment_id = string
    region         = string
  })
  default = null
}
