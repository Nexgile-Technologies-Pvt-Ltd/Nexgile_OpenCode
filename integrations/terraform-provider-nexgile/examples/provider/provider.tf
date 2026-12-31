terraform {
  required_providers {
    nexgile = {
      source  = "nexgile-technologies-pvt-ltd/nexgile"
      version = "~> 1.0"
    }
  }
}

# The token comes from NEXGILE_TOKEN in the environment.
provider "nexgile" {
  url          = "https://app.example.com"
  organization = "acme"
}
