terraform {
  required_version = "1.13.10"
  required_providers {
    oci = {
      source  = "oracle/oci"
      version = "9.14.0"
    }
    kubernetes = {
      source  = "hashicorp/kubernetes"
      version = "3.5.0"
    }
    helm = {
      source  = "hashicorp/helm"
      version = "3.3.0"
    }
  }
}
