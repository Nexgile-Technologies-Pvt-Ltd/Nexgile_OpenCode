# Inputs of the composition fixture: the values envs/<env>/terraform.tfvars
# will hold (OPS-02 step 3, Proposed sizes). Staging and production differ
# only in these values.

variable "env" {
  description = "staging or production."
  type        = string
}

variable "domain" {
  description = "Delegated sub-domain of nexgile.com for this environment (placeholder until Aryan delegates it)."
  type        = string
}

variable "frames_domain" {
  description = "The frames origin's separate registrable domain, or its staging sub-domain (WEB-13)."
  type        = string
  # WEB-13 requirement 1: a registrable domain of its own, so no cookie the app
  # sets for its parent domain ever reaches the frames. Compared on the last two
  # labels (a public suffix such as co.uk needs Aryan's domain to be checked by
  # hand) and on neither name being inside the other.
  validation {
    condition = (
      var.frames_domain != var.domain &&
      !endswith(var.frames_domain, ".${var.domain}") &&
      !endswith(var.domain, ".${var.frames_domain}") &&
      try(join(".", slice(split(".", var.frames_domain), length(split(".", var.frames_domain)) - 2, length(split(".", var.frames_domain)))) != join(".", slice(split(".", var.domain), length(split(".", var.domain)) - 2, length(split(".", var.domain)))), false)
    )
    error_message = "frames_domain must be on its own registrable domain, never the app's domain or a name under it (WEB-13)."
  }
}

variable "cidr" {
  description = "Private range of the environment's network."
  type        = string
}

variable "zones" {
  description = "Availability zones of the region D2 picks."
  type        = list(string)
}

variable "postgres" {
  description = "Database size."
  type = object({
    instance_size  = string
    storage_gb     = number
    max_storage_gb = optional(number)
    ha             = bool
  })
}

variable "api" {
  description = "platform-api size and the image digest OPS-03 deploys."
  type = object({
    image         = string
    cpu           = number
    memory_mb     = number
    min_instances = number
    max_instances = number
    # OPS-13: PLATFORM_MAX_RUNNING_RUNNERS, the most runners the environment
    # runs at once (Proposed: the runner hosts' vCPUs at the default class, 1
    # vCPU each, until OPS-08 measures), and staging's load-test generators.
    max_running_runners = number
    edge_allowed_cidrs  = optional(list(string), [])
  })
}

variable "runner_hosts" {
  description = "Runner host pool (OPS-11 step 3; sizes Proposed until OPS-08 measures them)."
  type = object({
    host_size = string
    min_hosts = number
    max_hosts = number
    warm_pool = number
    isolation = string
  })
}

variable "cluster" {
  description = "The environment's Kubernetes cluster: its version and the identities with cluster-admin rights (the break-glass role and the engineers' role)."
  type = object({
    kubernetes_version = string
    admin_identities   = list(string)
  })
}

variable "monthly_budget_usd" {
  description = "Monthly budget set by Aryan."
  type        = number
}

variable "alert_recipients" {
  description = "Ops email and on-call channel (OPS-04)."
  type        = list(string)
}

variable "access" {
  description = "Who takes the operator and support roles (OPS-02 step 8)."
  type = object({
    operator_principals = list(string)
    support_principals  = list(string)
  })
  default = { operator_principals = [], support_principals = [] }
}
