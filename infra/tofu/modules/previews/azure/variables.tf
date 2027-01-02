# Contract of the previews module (CTL-16): the addresses of apps that run in a
# workspace (docs/cloud/previews.md), each a name of its own below one domain.
# Every provider implementation keeps this file byte for byte.

variable "env" {
  description = "Environment: staging, production or ops, or conf<run> for an OPS-17 conformance run (conf and up to 6 lowercase letters and digits, so no name is longer than production's)."
  type        = string
  validation {
    condition     = contains(["staging", "production", "ops"], var.env) || can(regex("^conf[a-z0-9]{1,6}$", var.env)) || can(regex("^cust[a-z0-9]{1,6}$", var.env))
    error_message = "env must be staging, production or ops, or conf and up to 6 lowercase letters and digits (an OPS-17 conformance run), or cust and up to 6 lowercase letters and digits (an installation for one customer, CTL-10)."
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

variable "domain" {
  description = "Domain that the previews have their names below (brave-otter-41.<domain>): a registered domain with nothing else on it, because there runs the code of whoever wrote the app."
  type        = string
  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$", var.domain))
    error_message = "domain must be a lowercase DNS name without a trailing dot and without a star, for example shop-previews.example."
  }
}

variable "certificate_id" {
  description = "Certificate for every name below domain (the dns-tls module's certificate_ids[\"*.<domain>\"])."
  type        = string
  validation {
    condition     = length(trimspace(var.certificate_id)) > 0
    error_message = "certificate_id is required: previews answer over HTTPS only."
  }
}

variable "api_origin_url" {
  description = "https:// URL of platform-api's load balancer (api-service's public_url). Every request for a preview goes there."
  type        = string
  validation {
    condition     = can(regex("^https://[a-z0-9.-]+(:[0-9]+)?/?$", var.api_origin_url))
    error_message = "api_origin_url must be an https:// origin."
  }
}

variable "api_load_balancer" {
  description = "api-service's load_balancer output ({ id }): the edge reaches it from inside the network, never over the internet."
  type = object({
    id = string
  })
}

variable "api_cdn_origin_id" {
  description = "cdn-static-site's api_cdn_origin_id of the app. AWS only: the VPC origin that CloudFront reaches the API through, which both distributions share. Null on the other clouds, which ignore it."
  type        = string
  default     = null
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
