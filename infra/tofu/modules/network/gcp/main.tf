# Google Cloud implementation of the network module (OPS-02 M2): one custom-mode
# VPC; per zone a private, a public and a runner subnet (GCP subnets are
# regional, so "per zone" is per entry of var.zones, named after it); private
# Google access and flow logs on every subnet; Cloud NAT with one reserved
# address per zone, so outbound traffic leaves from published addresses;
# Google's APIs on an internal address (Private Service Connect); and explicit
# lowest-priority rules that deny all ingress and egress. The provider (project
# and region) comes from the environment.

data "google_client_config" "current" {}

locals {
  region = data.google_client_config.current.region
  labels = { for k, v in local.tags : replace(lower(k), "/[^a-z0-9_-]/", "_") => replace(lower(v), "/[^a-z0-9_-]/", "_") }
}

resource "google_compute_network" "this" {
  name                            = "nexgile-${var.env}"
  auto_create_subnetworks         = false
  routing_mode                    = "REGIONAL"
  delete_default_routes_on_create = false
}

resource "google_compute_subnetwork" "private" {
  count                    = length(var.zones)
  name                     = "nexgile-${var.env}-private-${var.zones[count.index]}"
  network                  = google_compute_network.this.id
  region                   = local.region
  ip_cidr_range            = local.private_subnet_cidrs[count.index]
  private_ip_google_access = true
  log_config {
    aggregation_interval = "INTERVAL_5_SEC"
    flow_sampling        = 1
    metadata             = "INCLUDE_ALL_METADATA"
  }
}

resource "google_compute_subnetwork" "public" {
  count                    = length(var.zones)
  name                     = "nexgile-${var.env}-public-${var.zones[count.index]}"
  network                  = google_compute_network.this.id
  region                   = local.region
  ip_cidr_range            = local.public_subnet_cidrs[count.index]
  private_ip_google_access = true
  log_config {
    aggregation_interval = "INTERVAL_5_SEC"
    flow_sampling        = 1
    metadata             = "INCLUDE_ALL_METADATA"
  }
}

resource "google_compute_subnetwork" "runner" {
  count                    = length(var.zones)
  name                     = "nexgile-${var.env}-runner-${var.zones[count.index]}"
  network                  = google_compute_network.this.id
  region                   = local.region
  ip_cidr_range            = local.runner_subnet_cidrs[count.index]
  private_ip_google_access = true
  log_config {
    aggregation_interval = "INTERVAL_5_SEC"
    flow_sampling        = 1
    metadata             = "INCLUDE_ALL_METADATA"
  }
}

# Everything not allowed by a higher-priority rule is denied, both ways. Rules
# that open a path (load balancer, database, runners) come from the modules that
# need them.
resource "google_compute_firewall" "deny_ingress" {
  name      = "nexgile-${var.env}-deny-all-ingress"
  network   = google_compute_network.this.id
  direction = "INGRESS"
  priority  = 65534
  deny {
    protocol = "all"
  }
  source_ranges = ["0.0.0.0/0"]
  log_config {
    metadata = "INCLUDE_ALL_METADATA"
  }
}

resource "google_compute_firewall" "deny_egress" {
  name      = "nexgile-${var.env}-deny-all-egress"
  network   = google_compute_network.this.id
  direction = "EGRESS"
  priority  = 65534
  deny {
    protocol = "all"
  }
  destination_ranges = ["0.0.0.0/0"]
  log_config {
    metadata = "INCLUDE_ALL_METADATA"
  }
}

resource "google_compute_router" "this" {
  name    = "nexgile-${var.env}"
  network = google_compute_network.this.id
  region  = local.region
}

resource "google_compute_address" "nat" {
  count        = length(var.zones)
  name         = "nexgile-${var.env}-nat-${var.zones[count.index]}"
  region       = local.region
  address_type = "EXTERNAL"
  labels       = local.labels
}

resource "google_compute_router_nat" "this" {
  name                               = "nexgile-${var.env}"
  router                             = google_compute_router.this.name
  region                             = local.region
  nat_ip_allocate_option             = "MANUAL_ONLY"
  nat_ips                            = google_compute_address.nat[*].self_link
  source_subnetwork_ip_ranges_to_nat = "LIST_OF_SUBNETWORKS"

  dynamic "subnetwork" {
    for_each = concat(google_compute_subnetwork.private[*].id, google_compute_subnetwork.runner[*].id)
    content {
      name                    = subnetwork.value
      source_ip_ranges_to_nat = ["ALL_IP_RANGES"]
    }
  }

  log_config {
    enable = true
    filter = "ERRORS_ONLY"
  }
}

# Google's APIs on an internal address (Private Service Connect), so nothing in
# the network needs an egress rule to a public range to reach them: GKE's nodes
# (logging, monitoring, image pulls from Artifact Registry), and workloads
# through workload identity. The address is in the last /20 (or /24) of
# var.cidr, which no subnet of the contract uses (six zones at most), and the
# googleapis.com, gcr.io and pkg.dev names resolve to it inside the network.
locals {
  google_apis_address = cidrhost(cidrsubnet(var.cidr, 4, 15), 2)
  google_apis_zones = {
    googleapis = "googleapis.com."
    gcr        = "gcr.io."
    pkg        = "pkg.dev."
  }
}

resource "google_compute_global_address" "google_apis" {
  name         = "nexgile-${var.env}-google-apis"
  purpose      = "PRIVATE_SERVICE_CONNECT"
  address_type = "INTERNAL"
  address      = local.google_apis_address
  network      = google_compute_network.this.id
  labels       = local.labels
}

# Google allows 1 to 20 lower-case letters and digits for this rule's name.
resource "google_compute_global_forwarding_rule" "google_apis" {
  name                  = "nexgile${var.env}"
  target                = "all-apis"
  network               = google_compute_network.this.id
  ip_address            = google_compute_global_address.google_apis.id
  load_balancing_scheme = ""
  labels                = local.labels
}

resource "google_dns_managed_zone" "google_apis" {
  for_each    = local.google_apis_zones
  name        = "nexgile-${var.env}-${each.key}"
  dns_name    = each.value
  description = "${trimsuffix(each.value, ".")} through the network's Private Service Connect endpoint."
  visibility  = "private"
  labels      = local.labels
  private_visibility_config {
    networks {
      network_url = google_compute_network.this.id
    }
  }
}

resource "google_dns_record_set" "google_apis" {
  for_each     = local.google_apis_zones
  managed_zone = google_dns_managed_zone.google_apis[each.key].name
  name         = each.value
  type         = "A"
  ttl          = 300
  rrdatas      = [local.google_apis_address]
}

resource "google_dns_record_set" "google_apis_wildcard" {
  for_each     = local.google_apis_zones
  managed_zone = google_dns_managed_zone.google_apis[each.key].name
  name         = "*.${each.value}"
  type         = "CNAME"
  ttl          = 300
  rrdatas      = [each.value]
}

resource "google_compute_firewall" "google_apis" {
  name               = "nexgile-${var.env}-allow-google-apis"
  network            = google_compute_network.this.id
  direction          = "EGRESS"
  priority           = 1000
  destination_ranges = ["${local.google_apis_address}/32"]
  allow {
    protocol = "tcp"
    ports    = ["443"]
  }
  log_config {
    metadata = "INCLUDE_ALL_METADATA"
  }
}

locals {
  outputs = {
    network_id         = google_compute_network.this.id
    private_subnet_ids = google_compute_subnetwork.private[*].id
    public_subnet_ids  = google_compute_subnetwork.public[*].id
    runner_subnet_ids  = google_compute_subnetwork.runner[*].id
    nat_egress_ips     = google_compute_address.nat[*].address
  }
}
