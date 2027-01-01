# Contract of the dns-tls module (OPS-02 step 2). Every provider
# implementation keeps this file byte for byte.

variable "env" {
  description = "Environment: staging, production or ops."
  type        = string
  validation {
    condition     = contains(["staging", "production", "ops"], var.env) || can(regex("^cust[a-z0-9]{1,6}$", var.env))
    error_message = "env must be staging, production or ops, or cust and up to 6 lowercase letters and digits (an installation for one customer, CTL-10)."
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

variable "zone_name" {
  description = "DNS zone of the environment: a sub-domain of nexgile.com delegated to this zone (Aryan delegates it), or the separate frames domain (WEB-13)."
  type        = string
  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$", var.zone_name))
    error_message = "zone_name must be a lower-case DNS name without a trailing dot, for example staging.example.com."
  }
}

variable "cdn_shared_with" {
  description = "Azure only: a certificate id of the environment's other zone (its certificate_ids), whose Front Door profile this zone's names join, since an environment has one profile. In a list, because the id is known only after the first apply. The other clouds ignore it."
  type        = list(string)
  default     = []
  validation {
    condition     = length(var.cdn_shared_with) <= 1
    error_message = "cdn_shared_with holds one certificate id at most."
  }
}

variable "records" {
  description = "Records of the zone. Names are relative to the zone (\"@\" for the apex)."
  type = list(object({
    name   = string
    type   = string
    ttl    = optional(number, 300)
    values = list(string)
  }))
  default = []
  validation {
    condition = alltrue([for r in var.records : (
      contains(["A", "AAAA", "CNAME", "TXT", "MX", "CAA", "NS"], r.type) &&
      length(r.values) >= 1 && r.ttl >= 60 && r.ttl <= 86400 &&
      can(regex("^(@|[a-z0-9_*]([a-z0-9_.-]{0,250}[a-z0-9_])?)$", r.name))
    )])
    error_message = "Each record needs a type of A, AAAA, CNAME, TXT, MX, CAA or NS, at least one value, a TTL from 60 to 86400 and a relative name."
  }
}

variable "certificate_names" {
  description = "Host names that get a managed TLS certificate, each inside zone_name."
  type        = list(string)
  validation {
    condition = alltrue([for n in var.certificate_names : (
      n == var.zone_name || endswith(n, ".${var.zone_name}")
    )]) && length(distinct(var.certificate_names)) == length(var.certificate_names)
    error_message = "Each certificate name must be zone_name or a host inside it, listed once."
  }
}

variable "cdn_certificate_names" {
  description = "The certificate_names the CDN serves (the app and frames hosts). A cloud whose CDN takes certificates from one place issues these there: on AWS, CloudFront uses only us-east-1. Clouds whose CDN takes the usual certificates ignore it."
  type        = list(string)
  default     = []
  validation {
    condition     = length(setsubtract(toset(var.cdn_certificate_names), toset(var.certificate_names))) == 0
    error_message = "Each CDN certificate name must also be in certificate_names."
  }
}

variable "cdn_own_certificates" {
  description = "Azure only: certificates of the customer's own for names that Front Door serves, by host name, in the call that makes the environment's Front Door profile. Each is a certificate (not a secret) of a Key Vault in the same subscription; Front Door reads the newest version of it by itself. A name for everything below a domain (*.example.com) needs one, because Front Door does not renew a managed certificate for it. The other clouds make that certificate themselves and ignore this."
  type = map(object({
    key_vault_id = string
    name         = string
  }))
  default = {}
  validation {
    condition = alltrue([for host, c in var.cdn_own_certificates : (
      can(regex("^(\\*\\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$", host)) &&
      can(regex("(?i)^/subscriptions/[^/]+/resourceGroups/[^/]+/providers/Microsoft\\.KeyVault/vaults/[a-z0-9-]{3,24}$", c.key_vault_id)) &&
      can(regex("^[A-Za-z0-9-]{1,127}$", c.name))
    )])
    error_message = "Each certificate has a host name as its key, the id of its Key Vault (/subscriptions/<id>/resourceGroups/<group>/providers/Microsoft.KeyVault/vaults/<name>) and its name there."
  }
}

variable "own_certificate_ids" {
  description = "Azure only: which of certificate_names have a certificate of the customer's own, by host name (cdn_own_certificate_ids of the call that makes the profile). The other clouds ignore it."
  type        = map(string)
  default     = {}
  validation {
    condition     = length(setsubtract(toset(keys(var.own_certificate_ids)), toset(var.certificate_names))) == 0
    error_message = "Each name in own_certificate_ids must also be in certificate_names."
  }
}

variable "email" {
  description = "Email sending records for the sending domain (values from the email provider chosen under D9; PLT-12 sends the mail). Null until the provider is chosen."
  type = object({
    domain       = string
    spf          = string
    dkim         = list(object({ selector = string, value = string }))
    dmarc_policy = optional(string, "quarantine")
    dmarc_rua    = optional(string)
  })
  default = null
  validation {
    condition = var.email == null || try(
      (var.email.domain == var.zone_name || endswith(var.email.domain, ".${var.zone_name}")) &&
      can(regex("^v=spf1 .* [-~]all$", var.email.spf)) &&
      length(var.email.dkim) >= 1 &&
      alltrue([for d in var.email.dkim : can(regex("^[a-z0-9][a-z0-9-]{0,62}$", d.selector)) && length(d.value) > 0]) &&
      contains(["none", "quarantine", "reject"], var.email.dmarc_policy) &&
      (var.email.dmarc_rua == null || can(regex("^[^@\\s]+@[^@\\s]+$", var.email.dmarc_rua))),
      false
    )
    error_message = "email needs a domain in the zone, an SPF record starting v=spf1 and ending -all or ~all, at least one DKIM selector, a DMARC policy of none, quarantine or reject, and an optional report address."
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
