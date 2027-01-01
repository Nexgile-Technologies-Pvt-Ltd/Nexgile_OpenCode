# Contract of the cluster module (OPS-02 M2, D2): the environment's managed
# Kubernetes cluster, which platform-api (api-service) and the runners
# (runner-hosts) share. Every provider implementation keeps this file byte for
# byte.

variable "env" {
  description = "Environment: staging or production, or conf<run> for an OPS-17 conformance run (conf and up to 6 lowercase letters and digits, so no name is longer than production's)."
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.env) || can(regex("^conf[a-z0-9]{1,6}$", var.env)) || can(regex("^cust[a-z0-9]{1,6}$", var.env))
    error_message = "env must be staging or production, or conf and up to 6 lowercase letters and digits (an OPS-17 conformance run), or cust and up to 6 lowercase letters and digits (an installation for one customer, CTL-10)."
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

variable "kubernetes_version" {
  description = "Kubernetes minor version, 1.36 or later: AWS's microVM runtime class (Nitro Sandboxes) needs it, and user namespaces for pods are stable from it (RUN-09)."
  type        = string
  validation {
    condition     = can(regex("^1\\.[0-9]+$", var.kubernetes_version)) && try(tonumber(split(".", var.kubernetes_version)[1]) >= 36, false)
    error_message = "kubernetes_version must be a minor version such as 1.37, and at least 1.36."
  }
}

variable "subnet_ids" {
  description = "Private subnets (the network module's private_subnet_ids) for the control plane's network interfaces and the cluster's own system nodes, in at least two zones. Workloads run on the node pools that api-service and runner-hosts add."
  type        = list(string)
  validation {
    condition     = length(var.subnet_ids) >= 2 && length(distinct(var.subnet_ids)) == length(var.subnet_ids)
    error_message = "subnet_ids must name at least two distinct subnets (two zones)."
  }
}

variable "runner_subnet_ids" {
  description = "The runner subnets (the network module's runner_subnet_ids), where runner-hosts puts the runners' node pool. GCP attaches them to the cluster with their pod ranges (a node pool may use only a subnet its cluster has); the other clouds give a node pool its subnet directly and ignore this."
  type        = list(string)
  default     = []
  validation {
    condition     = length(distinct(var.runner_subnet_ids)) == length(var.runner_subnet_ids)
    error_message = "runner_subnet_ids must name each subnet once."
  }
}

variable "kms_key_id" {
  description = "The environment's data key (the kms module's key_ids[\"data\"]): Kubernetes Secrets are encrypted with it, and so are the volumes the cluster creates."
  type        = string
  validation {
    condition     = length(trimspace(var.kms_key_id)) > 0
    error_message = "kms_key_id must name the data key."
  }
}

variable "admin_identities" {
  description = "The only identities with cluster-admin rights: the break-glass role and the engineers' role that applies envs/<env>. The cluster's creator gets no rights of its own."
  type        = list(string)
  validation {
    condition     = length(var.admin_identities) >= 1 && alltrue([for i in var.admin_identities : length(trimspace(i)) > 0 && !contains(["*"], trimspace(i))])
    error_message = "admin_identities must name at least one identity, and never *."
  }
}

variable "deployer_identities" {
  description = "Identities that may change workloads in deployer_namespaces and nowhere else: ci-access's deploy_principal_id (OPS-03)."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for i in var.deployer_identities : length(trimspace(i)) > 0 && trimspace(i) != "*"]) && length(setintersection(toset(var.deployer_identities), toset(var.admin_identities))) == 0
    error_message = "deployer_identities must name identities, never *, and none that is also in admin_identities."
  }
}

variable "deployer_namespaces" {
  description = "The namespaces deployer_identities may change: those of the api-service instances (nexgile-<name>)."
  type        = list(string)
  default     = ["nexgile-platform-api"]
  validation {
    condition     = length(var.deployer_namespaces) >= 1 && alltrue([for n in var.deployer_namespaces : can(regex("^nexgile-[a-z0-9-]{1,54}$", n))])
    error_message = "deployer_namespaces must list at least one nexgile-<name> namespace; never kube-system or the runners' namespace."
  }
  validation {
    condition     = !contains(var.deployer_namespaces, "nexgile-runners")
    error_message = "The deploy identity never changes the runners' namespace: platform-api creates runner pods (OPS-11)."
  }
}

variable "api_allowed_cidrs" {
  description = "Address ranges that may reach the Kubernetes API from the internet, for example an engineer's address while staging opens. Empty (the default): the API answers only inside the network."
  type        = list(string)
  default     = []
  validation {
    condition     = alltrue([for c in var.api_allowed_cidrs : can(cidrhost(c, 0)) && !contains(["0.0.0.0/0", "::/0"], c)])
    error_message = "api_allowed_cidrs must list address ranges, never 0.0.0.0/0 or ::/0."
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
