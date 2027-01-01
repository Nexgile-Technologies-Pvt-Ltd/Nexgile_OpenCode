# The values of one customer: customers/<name>.tfvars beside this folder's files.
# single-customer/variables.tf says what each one means, checks it and gives the
# defaults; customers/example.tfvars shows all of them.

variable "customer" {
  description = "The values of one customer (infra/tofu/single-customer, variable customer)."
  type        = any
}

variable "web_headers_files" {
  description = "The _headers.json files of the version's web build, relative to this folder (docs/cloud/deploy.md, "Web build values")."
  type = object({
    app    = optional(string, "../../../../apps/web/dist/_headers.json")
    frames = optional(string, "../../../../apps/web/dist-frames/_headers.json")
  })
  default = {}
}
