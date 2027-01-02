# What one customer's installation is made of (CTL-10). envs/customer-<cloud>
# passes the values of one small file, customers/<name>.tfvars, on to here.

variable "cloud" {
  description = "Cloud of the installation: picks modules/<name>/<cloud>/. AWS and Azure have every module that an installation needs."
  type        = string
  validation {
    condition     = contains(["aws", "azure"], var.cloud)
    error_message = "An installation for one customer runs on aws or azure."
  }
}

variable "customer" {
  description = "The values of one customer. What is left out has the default of its size."
  type = object({
    # One to six lowercase letters and digits. Every name carries it, as
    # nexgile-cust<name>, also those that are one of a kind in the whole world
    # (buckets, key stores), so it stays as it is for good.
    name = string
    # The account (AWS, 12 digits) or the subscription (Azure, a GUID): whoever
    # applies with the sign-in of another one is refused by the provider.
    account = string
    region  = string
    zones   = list(string)
    # Where the database's and the files' second copy is kept. Null: none.
    backup_region = optional(string)

    # The product answers at app.<domain>. What an agent made is shown from
    # frames_domain, which has to be a domain of its own: a script on it must
    # never be able to read a cookie of the product.
    domain        = string
    frames_domain = string
    # Previews of apps (docs/cloud/previews.md) have their names below one more
    # registered domain with nothing else on it, because there runs the code of
    # whoever wrote the app. Null: this installation has no previews.
    previews_domain = optional(string)
    # Azure alone: the certificate for *.<previews_domain>, which Front Door does
    # not make for a name with a star: the id of a Key Vault of the same
    # subscription that holds nothing else, and the certificate's name in it.
    # Front Door takes a newer version of it by itself.
    previews_certificate = optional(object({
      key_vault_id = string
      name         = string
    }))

    # How many people: small up to 50, medium up to 250, large up to 1,000
    # (local.sizes). Single numbers are set over it with sizes.
    size = optional(string, "small")
    sizes = optional(object({
      nat_gateways        = optional(string)
      database            = optional(string)
      database_gb         = optional(number)
      database_max_gb     = optional(number)
      database_standby    = optional(bool)
      platform_cpu        = optional(number)
      platform_memory_mb  = optional(number)
      platform_min        = optional(number)
      platform_max        = optional(number)
      host                = optional(string)
      min_hosts           = optional(number)
      max_hosts           = optional(number)
      max_open_workspaces = optional(number)
    }), {})
    cidr = optional(string, "10.60.0.0/16")

    # Who may reach the cluster as its administrator (IAM role ARNs, or Microsoft
    # Entra object ids), and from which addresses while they work on it.
    administrators          = list(string)
    administrator_addresses = optional(list(string), [])

    # The images of the version that runs, by digest, in the installation's own
    # registry (docs/cloud/single-customer.md, "A new version"). Null until they
    # are copied there, as on the first apply.
    platform_image = optional(string)
    runner_image   = optional(string)

    # The sign-in of the company (OpenID Connect), and no other way in beside it.
    # Required: platform-api does not start for one customer without it.
    sign_in = optional(object({
      issuer    = string
      client_id = string
      name      = optional(string)
    }))

    # Email. "cloud" makes the cloud's own mail service ready for the domain;
    # "own" uses a mail server of the company (only the secret
    # PLATFORM_SMTP_URL says which); "none" sends nothing.
    mail = optional(object({
      service       = optional(string, "cloud")
      from          = optional(string)
      reports_to    = optional(string)
      data_location = optional(string, "United States")
    }), {})

    # Everything that the installation reaches outside goes through one proxy of
    # the company, which knows the list of allowed names. Null: the network's own
    # way out. The names are those of docs/cloud/single-customer.md, "Nothing
    # goes home".
    proxy = optional(object({
      url     = string
      direct  = optional(list(string), [])
      private = optional(list(string), [])
    }))

    # Where metrics and traces go (OTLP over HTTPS). Null: nowhere.
    telemetry_endpoint = optional(string)

    # Further settings of platform-api (docs/cloud/platform-api.md), such as the
    # numbers of the company's GitHub App. Never a secret: api-service refuses
    # what looks like one. Secrets are named in secrets and filled in by hand.
    settings = optional(map(string), {})
    secrets  = optional(list(string), [])

    monthly_budget_usd = number
    alert_recipients   = list(string)
    cost_center        = optional(string, "customer")
  })

  validation {
    condition     = anytrue([for r in var.customer.alert_recipients : strcontains(r, "@")])
    error_message = "customer.alert_recipients names at least one email address: somebody has to hear that the installation does not answer."
  }
  validation {
    condition     = can(regex("^[a-z0-9]{1,6}$", var.customer.name))
    error_message = "customer.name is one to six lowercase letters and digits."
  }
  validation {
    condition     = var.cloud == "aws" ? can(regex("^[0-9]{12}$", var.customer.account)) : can(regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", var.customer.account))
    error_message = "customer.account is the 12-digit AWS account id, or the Azure subscription id (a lowercase GUID)."
  }
  validation {
    condition     = length(var.customer.zones) >= 2
    error_message = "customer.zones names at least two zones: the database has its standby in the second one."
  }
  validation {
    condition     = var.customer.backup_region != var.customer.region
    error_message = "customer.backup_region is another region than customer.region, or null."
  }
  validation {
    # Compared is the part that somebody registered: two labels, or three where a
    # country sells names under its own co, com and the like (shop.co.uk).
    condition = length(distinct([
      for d in [var.customer.domain, var.customer.frames_domain] :
      try(regex("[^.]+\\.(?:ac|co|com|edu|go|gov|ne|net|or|org)\\.[a-z]{2}$", d), regex("[^.]+\\.[^.]+$", d))
    ])) == 2
    error_message = "customer.frames_domain is on a registered domain of its own, never the product's domain or a name beside or under it (WEB-13)."
  }
  validation {
    condition = var.customer.previews_domain == null || !contains([
      for d in [var.customer.domain, var.customer.frames_domain] :
      try(regex("[^.]+\\.(?:ac|co|com|edu|go|gov|ne|net|or|org)\\.[a-z]{2}$", d), regex("[^.]+\\.[^.]+$", d))
      ], try(
      regex("[^.]+\\.(?:ac|co|com|edu|go|gov|ne|net|or|org)\\.[a-z]{2}$", coalesce(var.customer.previews_domain, "-")),
      regex("[^.]+\\.[^.]+$", coalesce(var.customer.previews_domain, "-")),
      "-"
    ))
    error_message = "customer.previews_domain is on a registered domain of its own: neither the product's domain nor the frames', and no name beside or under them, because there runs the code of whoever wrote an app (SHW-1)."
  }
  validation {
    condition     = var.customer.previews_domain == null || can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$", coalesce(var.customer.previews_domain, "-")))
    error_message = "customer.previews_domain is a lowercase domain without a star, for example shop-previews.example: the previews have their names below it."
  }
  validation {
    condition     = (var.customer.previews_certificate != null) == (var.cloud == "azure" && var.customer.previews_domain != null)
    error_message = "customer.previews_certificate goes with customer.previews_domain on Azure, which needs a certificate of yours for every name below it. AWS makes it by itself."
  }
  validation {
    condition     = contains(["small", "medium", "large"], var.customer.size)
    error_message = "customer.size is small, medium or large."
  }
  validation {
    condition     = length(var.customer.administrators) >= 1
    error_message = "customer.administrators names at least one administrator of the cluster, else nobody could ever work on it."
  }
  validation {
    condition     = alltrue([for c in var.customer.administrator_addresses : can(cidrhost(c, 0)) && !contains(["0.0.0.0/0", "::/0"], c)])
    error_message = "customer.administrator_addresses lists address ranges, never the whole internet."
  }
  validation {
    condition     = var.customer.runner_image == null || var.customer.platform_image != null
    error_message = "customer.runner_image needs customer.platform_image: the platform starts the workspaces."
  }
  validation {
    condition     = var.customer.sign_in != null && can(regex("^https://[^\\s/]+", var.customer.sign_in.issuer))
    error_message = "customer.sign_in is required: the issuer (an address that begins with https://) and the client_id of the company's own sign-in."
  }
  validation {
    condition     = contains(["cloud", "own", "none"], var.customer.mail.service)
    error_message = "customer.mail.service is cloud, own or none."
  }
  validation {
    condition     = var.customer.proxy == null || can(regex("^http://[^\\s/@]+:[0-9]+$", var.customer.proxy.url))
    error_message = "customer.proxy.url is http://host:port, without a name or password in it."
  }
  validation {
    condition     = var.customer.telemetry_endpoint == null || can(regex("^https://[^\\s/]+", coalesce(var.customer.telemetry_endpoint, "-")))
    error_message = "customer.telemetry_endpoint is an address that begins with https://."
  }
  validation {
    condition     = length(setintersection(toset(keys(var.customer.settings)), toset(["PLATFORM_SINGLE_ORG", "NEXGILE_CLOUD", "PLATFORM_PUBLIC_URL", "PLATFORM_ALLOWED_ORIGINS", "PLATFORM_PREVIEWS_ADDRESS"]))) == 0
    error_message = "customer.settings does not set what makes the installation one for a single customer (PLATFORM_SINGLE_ORG) or where it answers (customer.domain and customer.previews_domain do)."
  }
  validation {
    condition     = alltrue([for s in var.customer.secrets : can(regex("^[A-Z][A-Z0-9_]{2,60}$", s))])
    error_message = "customer.secrets lists names, such as GITHUB_APP_PRIVATE_KEY, never values."
  }
}

variable "web_headers_files" {
  description = "The _headers.json files of the web build (bun run web:build), which the CDN reads when OpenTofu plans. Relative to the folder where OpenTofu runs."
  type = object({
    app    = string
    frames = string
  })
}
