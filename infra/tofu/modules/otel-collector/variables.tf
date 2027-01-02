# Contract inputs of the otel-collector module (OPS-04 step 2): what the
# environment's OpenTelemetry Collector needs from its cloud, beyond what the
# deploy applies with each release. Every provider implementation keeps this
# file byte for byte.

variable "env" {
  description = "Environment: staging or production (each has its own collector and Grafana Cloud stack)."
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.env) || can(regex("^cust[a-z0-9]{1,6}$", var.env))
    error_message = "env must be staging or production, or cust and up to 6 lowercase letters and digits (an installation for one customer, CTL-10)."
  }
}

variable "cluster_id" {
  description = "The environment's cluster (cluster's cluster_id), on whose every node the collector runs."
  type        = string
  validation {
    condition     = length(trimspace(var.cluster_id)) > 0
    error_message = "cluster_id must name the cluster."
  }
}

variable "secret_refs" {
  description = "The secrets module's references of what the collector reads as files: Grafana Cloud's OTLP token (otlp_token, #580 D), platform-api's PLATFORM_METRICS_TOKEN (metrics_token) and the internal listener's certificate (internal_tls_cert, INTERNAL_TLS_CERT, public: the collector trusts exactly that certificate)."
  type = object({
    otlp_token        = string
    metrics_token     = string
    internal_tls_cert = string
  })
  validation {
    condition     = alltrue([for v in [var.secret_refs.otlp_token, var.secret_refs.metrics_token, var.secret_refs.internal_tls_cert] : length(trimspace(v)) > 0])
    error_message = "secret_refs needs all three references."
  }
}

variable "tags" {
  description = "Tags on every resource; nexgile:owner and nexgile:cost-center are required."
  type        = map(string)
  validation {
    condition     = contains(keys(var.tags), "nexgile:owner") && contains(keys(var.tags), "nexgile:cost-center")
    error_message = "tags must include nexgile:owner and nexgile:cost-center."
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
