# Tests of the Google Cloud network folder (OPS-02 M2) on a mocked provider: no
# project needed.

mock_provider "google" {
  mock_data "google_client_config" {
    defaults = {
      region  = "us-central1"
      project = "nexgile-staging"
    }
  }
  mock_resource "google_compute_address" {
    defaults = {
      address   = "198.51.100.20"
      self_link = "https://www.googleapis.com/compute/v1/projects/nexgile-staging/regions/us-central1/addresses/nat"
    }
  }
}

variables {
  env   = "staging"
  cidr  = "10.20.0.0/16"
  zones = ["us-central1-a", "us-central1-b"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "subnets_follow_the_contract_plan" {
  command = plan

  assert {
    condition     = !google_compute_network.this.auto_create_subnetworks
    error_message = "A custom-mode network: no automatic subnets."
  }
  assert {
    condition     = [for s in google_compute_subnetwork.private : s.ip_cidr_range] == ["10.20.0.0/20", "10.20.16.0/20"] && [for s in google_compute_subnetwork.public : s.ip_cidr_range] == ["10.20.128.0/20", "10.20.144.0/20"]
    error_message = "Private and public subnets use the contract's blocks."
  }
  assert {
    condition     = [for s in google_compute_subnetwork.runner : s.ip_cidr_range] == ["10.20.96.0/22", "10.20.100.0/22"]
    error_message = "Runner subnets use the contract's blocks."
  }
  assert {
    condition     = alltrue([for s in concat(google_compute_subnetwork.private, google_compute_subnetwork.runner) : s.private_ip_google_access && s.region == "us-central1"])
    error_message = "Every subnet is in the provider's region and reaches Google APIs privately."
  }
}

run "egress_is_natted_and_everything_else_denied" {
  command = plan

  assert {
    condition     = length(google_compute_address.nat) == 2 && google_compute_router_nat.this.nat_ip_allocate_option == "MANUAL_ONLY"
    error_message = "Cloud NAT uses one reserved address per zone."
  }
  assert {
    condition     = google_compute_firewall.deny_ingress.priority == 65534 && google_compute_firewall.deny_egress.direction == "EGRESS"
    error_message = "Lowest-priority rules deny all ingress and egress."
  }
}

run "outputs_come_from_the_resources" {
  command = apply

  assert {
    condition     = output.nat_egress_ips == ["198.51.100.20", "198.51.100.20"]
    error_message = "nat_egress_ips are the reserved NAT addresses."
  }
  assert {
    condition     = google_compute_router_nat.this.source_subnetwork_ip_ranges_to_nat == "LIST_OF_SUBNETWORKS" && alltrue([for s in google_compute_router_nat.this.subnetwork : s.source_ip_ranges_to_nat == toset(["ALL_IP_RANGES"])])
    error_message = "NAT serves only the listed (private and runner) subnets, never the public ones."
  }
  assert {
    condition     = length(output.runner_subnet_ids) == 2 && output.network_id != ""
    error_message = "Every contract output is present."
  }
}
