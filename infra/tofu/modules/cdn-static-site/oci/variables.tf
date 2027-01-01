# Contract of the cdn-static-site module (OPS-02 step 2). Every provider
# implementation keeps this file byte for byte.

variable "env" {
  description = "Environment: staging or production."
  type        = string
  validation {
    condition     = contains(["staging", "production"], var.env) || can(regex("^cust[a-z0-9]{1,6}$", var.env))
    error_message = "env must be staging or production, or cust and up to 6 lowercase letters and digits (an installation for one customer, CTL-10)."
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

variable "bucket" {
  description = "Which bucket the CDN serves: web-static (the web app on the app host) or web-frames (WEB-13's frames origin)."
  type        = string
  validation {
    condition     = contains(["web-static", "web-frames"], var.bucket)
    error_message = "bucket must be web-static or web-frames."
  }
}

variable "bucket_name" {
  description = "Name of that bucket (the object-storage module's bucket_names output)."
  type        = string
  validation {
    condition     = length(trimspace(var.bucket_name)) > 0
    error_message = "bucket_name is required."
  }
}

variable "origin" {
  description = "Where the CDN reads the bucket: object-storage's cdn_origins[bucket], the origin's host name and, where the CDN reaches it over a private connection (Azure Front Door's Private Link), the resource that connection targets. Google Cloud's load balancer names the bucket by bucket_name instead."
  type = object({
    host                   = string
    private_link_target_id = optional(string, "")
  })
  validation {
    condition     = can(regex("^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$", var.origin.host))
    error_message = "origin.host is a host name (object-storage's cdn_origins), without a scheme, port or path."
  }
}

variable "host_name" {
  description = "Host name the CDN answers on: app.<domain> or app.staging.<domain>, or frames.<frames domain>."
  type        = string
  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$", var.host_name))
    error_message = "host_name must be a lower-case host name."
  }
}

variable "certificate_id" {
  description = "Managed certificate for host_name (the dns-tls module's certificate_ids output)."
  type        = string
  validation {
    condition     = length(trimspace(var.certificate_id)) > 0
    error_message = "certificate_id is required: the CDN serves HTTPS only."
  }
}

variable "headers_file" {
  description = "Path of the _headers.json the web build writes (WEB-10: apps/web/dist/_headers.json; WEB-13: apps/web/dist-frames/_headers.json)."
  type        = string
  validation {
    condition     = endswith(var.headers_file, "_headers.json")
    error_message = "headers_file must point at a _headers.json file."
  }
}

variable "api_origin_url" {
  description = "https:// URL of the platform-api load balancer. Set on the app host only: /api/*, /mcp and /.well-known/* (except security.txt) then go there, uncached."
  type        = string
  default     = null
  validation {
    condition     = var.api_origin_url == null || can(regex("^https://[a-z0-9.-]+(:[0-9]+)?/?$", var.api_origin_url))
    error_message = "api_origin_url must be an https:// origin."
  }
}

variable "api_load_balancer" {
  description = "api-service's load_balancer output ({ id }), where the CDN reaches the API's load balancer from inside the network rather than over the internet (on AWS, a CloudFront VPC origin to the internal load balancer). Null: api_origin_url is reached over the internet. An object, so the plan knows one is given while its id does not exist yet."
  type = object({
    id = string
  })
  default = null
  validation {
    condition     = var.api_load_balancer == null || var.api_origin_url != null
    error_message = "api_load_balancer goes with api_origin_url."
  }
}

variable "api_edge" {
  description = "api-service's edge output (OPS-13 step 5), on a cloud whose CDN enforces it because only the CDN sees the client's address (AWS): the per-IP rate limit on the API's paths, with the staging-only exempt ranges, and the body-size limit. Null: the API's own load balancer enforces it."
  type = object({
    rate_limit = object({
      key            = string
      paths          = string
      requests       = number
      window_seconds = number
      status         = number
      exempt_cidrs   = list(string)
    })
    max_body = object({
      bytes  = number
      status = number
    })
  })
  default = null
  validation {
    condition     = var.api_edge == null || var.api_origin_url != null
    error_message = "api_edge goes with api_origin_url."
  }
  validation {
    condition = var.api_edge == null || try(
      var.api_edge.rate_limit.key == "client_ip" && var.api_edge.rate_limit.requests >= 60 && var.api_edge.rate_limit.requests <= 1200 &&
      var.api_edge.rate_limit.window_seconds == 60 && var.api_edge.max_body.bytes >= 1 && var.api_edge.max_body.bytes <= 50 * 1024 * 1024,
      false
    )
    error_message = "api_edge must be api-service's edge output: a per-client-IP limit of 60 to 1,200 requests a minute and a body limit of at most 50 MB (OPS-13)."
  }
}

variable "path_routes" {
  description = "Further path routes to other origins. Like the API routes, they are never cached."
  type = list(object({
    path_pattern    = string
    origin_url      = string
    websocket       = optional(bool, false)
    forward_headers = optional(list(string), ["Cookie", "Authorization", "Origin", "Idempotency-Key", "X-CSRF-Token", "Sec-Fetch-Site", "Last-Event-ID", "User-Agent"])
  }))
  default = []
  validation {
    condition = alltrue([for r in var.path_routes : (
      startswith(r.path_pattern, "/") &&
      can(regex("^https://", r.origin_url)) &&
      length(setsubtract(toset(["Cookie", "Authorization", "Origin", "Idempotency-Key"]), toset(r.forward_headers))) == 0
    )])
    error_message = "Each route needs a path starting with /, an https:// origin, and must pass Cookie, Authorization, Origin and Idempotency-Key unchanged."
  }
}

variable "minimum_tls_version" {
  description = "Lowest TLS version the CDN accepts."
  type        = string
  default     = "1.2"
  validation {
    condition     = contains(["1.2", "1.3"], var.minimum_tls_version)
    error_message = "minimum_tls_version must be 1.2 or 1.3 (no TLS 1.0 or 1.1)."
  }
}

variable "frames_only" {
  description = "Set by the frames origin's caller to confirm that host serves frame.html and its kit (WEB-13) and nothing else. Must be true for web-frames and false for web-static."
  type        = bool
  default     = false
  validation {
    condition     = var.frames_only == (var.bucket == "web-frames") && (!var.frames_only || (var.api_origin_url == null && length(var.path_routes) == 0))
    error_message = "web-frames needs frames_only = true and no API origin or path routes (it serves frame.html and its kit only); web-static needs frames_only = false."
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
