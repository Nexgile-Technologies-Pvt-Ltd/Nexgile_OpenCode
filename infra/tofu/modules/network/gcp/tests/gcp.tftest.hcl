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
    condition     = [for s in google_compute_subnetwork.runner : [for r in s.secondary_ip_range : "${r.range_name}=${r.ip_cidr_range}"]] == [["runner-pods=100.64.0.0/20"], ["runner-pods=100.64.16.0/20"]]
    error_message = "Each runner subnet holds its runners' pod addresses: a /20 of the shared address space per zone, outside the network's own range (runner-hosts/gcp, OPS-17)."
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

run "one_nat_gateway_has_one_address" {
  command = apply
  variables {
    nat_gateways = "one"
  }

  assert {
    condition     = length(google_compute_address.nat) == 1 && length(google_compute_router_nat.this.nat_ips) == 1 && length(output.nat_egress_ips) == 1
    error_message = "With nat_gateways = one, Cloud NAT holds one fixed address."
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

run "google_apis_are_reached_on_an_internal_address" {
  command = plan

  assert {
    condition     = google_compute_global_address.google_apis.address == "10.20.240.2" && google_compute_global_address.google_apis.address_type == "INTERNAL" && google_compute_global_address.google_apis.purpose == "PRIVATE_SERVICE_CONNECT"
    error_message = "The Private Service Connect endpoint takes an internal address in the last /20 of the network, which no subnet uses."
  }
  assert {
    condition     = google_compute_global_forwarding_rule.google_apis.target == "all-apis" && google_compute_global_forwarding_rule.google_apis.name == "nexgilestaging" && length(google_compute_global_forwarding_rule.google_apis.name) <= 20
    error_message = "The endpoint serves every Google API, under a name Google accepts (20 lower-case letters and digits at most)."
  }
  assert {
    condition     = alltrue([for c in concat(local.private_subnet_cidrs, local.public_subnet_cidrs, local.runner_subnet_cidrs) : !(cidrhost(c, 0) == cidrhost("${google_compute_global_address.google_apis.address}/${split("/", c)[1]}", 0))])
    error_message = "The endpoint's address is in no subnet."
  }
  assert {
    condition     = toset([for z in google_dns_managed_zone.google_apis : z.dns_name]) == toset(["googleapis.com.", "gcr.io.", "pkg.dev."]) && alltrue([for z in google_dns_managed_zone.google_apis : z.visibility == "private"])
    error_message = "googleapis.com, gcr.io and pkg.dev resolve privately, inside the network only."
  }
  assert {
    condition     = alltrue([for r in google_dns_record_set.google_apis : r.type == "A" && r.rrdatas == tolist(["10.20.240.2"])]) && alltrue([for k, r in google_dns_record_set.google_apis_wildcard : r.type == "CNAME" && r.name == "*.${google_dns_managed_zone.google_apis[k].dns_name}" && r.rrdatas == tolist([google_dns_managed_zone.google_apis[k].dns_name])])
    error_message = "Each name and every name under it point at the endpoint."
  }
  assert {
    condition     = google_compute_firewall.google_apis.direction == "EGRESS" && google_compute_firewall.google_apis.priority < google_compute_firewall.deny_egress.priority && google_compute_firewall.google_apis.destination_ranges == toset(["10.20.240.2/32"]) && one(google_compute_firewall.google_apis.allow).protocol == "tcp" && one(google_compute_firewall.google_apis.allow).ports == tolist(["443"])
    error_message = "Only HTTPS to the endpoint's address is let out, ahead of the deny-all rule; no public range is opened."
  }
}

run "a_smaller_network_keeps_the_endpoint_outside_its_subnets" {
  command = plan
  variables {
    env   = "production"
    cidr  = "10.30.0.0/20"
    zones = ["us-central1-a", "us-central1-b", "us-central1-c", "us-central1-d", "us-central1-e", "us-central1-f"]
  }

  assert {
    condition     = google_compute_global_address.google_apis.address == "10.30.15.2" && google_compute_global_forwarding_rule.google_apis.name == "nexgileproduction"
    error_message = "In a /20 with six zones the endpoint is in the last /24, and the production name still fits."
  }
  assert {
    condition     = alltrue([for c in concat(local.private_subnet_cidrs, local.public_subnet_cidrs, local.runner_subnet_cidrs) : !(cidrhost(c, 0) == cidrhost("${google_compute_global_address.google_apis.address}/${split("/", c)[1]}", 0))])
    error_message = "The endpoint's address is in no subnet."
  }
}
