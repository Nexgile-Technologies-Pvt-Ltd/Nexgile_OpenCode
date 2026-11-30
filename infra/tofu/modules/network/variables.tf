# Contract of the network module (OPS-02 step 2). Every provider
# implementation keeps this file byte for byte.

variable "env" {
  description = "Environment: staging, production or ops."
  type        = string
  validation {
    condition     = contains(["staging", "production", "ops"], var.env)
    error_message = "env must be staging, production or ops."
  }
}

variable "cidr" {
  description = "Private IPv4 range of the network (RFC 1918), from /16 to /20."
  type        = string
  validation {
    condition = try(
      cidrnetmask(var.cidr) != "" &&
      can(regex("^(10\\.|172\\.(1[6-9]|2[0-9]|3[01])\\.|192\\.168\\.)", var.cidr)) &&
      tonumber(split("/", var.cidr)[1]) >= 16 &&
      tonumber(split("/", var.cidr)[1]) <= 20,
      false
    )
    error_message = "cidr must be a private (RFC 1918) IPv4 range from /16 to /20, for example 10.20.0.0/16."
  }
}

variable "zones" {
  description = "Availability zones, at least two and at most six; one private, one public and one runner subnet each."
  type        = list(string)
  validation {
    condition     = length(var.zones) >= 2 && length(var.zones) <= 6 && length(distinct(var.zones)) == length(var.zones)
    error_message = "zones must list two to six different availability zones."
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
