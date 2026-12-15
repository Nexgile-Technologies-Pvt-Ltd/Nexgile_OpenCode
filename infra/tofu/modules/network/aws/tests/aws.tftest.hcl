# Tests of the AWS network folder (OPS-02 M2) on a mocked provider: no account.

mock_provider "aws" {
  mock_resource "aws_eip" {
    defaults = {
      public_ip = "198.51.100.10"
    }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = {
      arn = "arn:aws:logs:us-east-2:111111111111:log-group:/nexgile/staging/vpc-flow-logs"
    }
  }
  mock_resource "aws_iam_role" {
    defaults = {
      arn = "arn:aws:iam::111111111111:role/nexgile-staging-vpc-flow-logs"
    }
  }
  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }
}

variables {
  env   = "staging"
  cidr  = "10.20.0.0/16"
  zones = ["us-east-2a", "us-east-2b"]
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "cloud"
  }
}

run "subnets_follow_the_contract_plan" {
  command = plan

  assert {
    condition     = [for s in aws_subnet.private : s.cidr_block] == ["10.20.0.0/20", "10.20.16.0/20"]
    error_message = "Private subnets must use the contract's blocks."
  }
  assert {
    condition     = [for s in aws_subnet.public : s.cidr_block] == ["10.20.128.0/20", "10.20.144.0/20"]
    error_message = "Public subnets must use the contract's blocks."
  }
  assert {
    condition     = [for s in aws_subnet.runner : s.cidr_block] == ["10.20.96.0/22", "10.20.100.0/22"]
    error_message = "Runner subnets must use the contract's blocks."
  }
  assert {
    condition     = [for s in aws_subnet.private : s.availability_zone] == ["us-east-2a", "us-east-2b"] && [for s in aws_subnet.runner : s.availability_zone] == ["us-east-2a", "us-east-2b"]
    error_message = "Each zone gets its own subnets, in the order of var.zones."
  }
  assert {
    condition     = alltrue([for s in concat(aws_subnet.private, aws_subnet.public, aws_subnet.runner) : s.map_public_ip_on_launch == false])
    error_message = "No subnet may hand out public addresses on launch."
  }
}

run "egress_leaves_through_one_nat_per_zone_and_is_logged" {
  command = plan

  assert {
    condition     = length(aws_nat_gateway.this) == 2 && length(aws_eip.nat) == 2
    error_message = "One NAT gateway and one fixed address per zone."
  }
  assert {
    condition     = alltrue([for r in aws_route.private_nat : r.destination_cidr_block == "0.0.0.0/0"]) && aws_route.public_internet.destination_cidr_block == "0.0.0.0/0"
    error_message = "Private subnets leave through NAT; public ones through the internet gateway."
  }
  assert {
    condition     = length(aws_route_table_association.runner) == 2 && length(aws_route_table_association.private) == 2
    error_message = "Runner and private subnets use their zone's private route table."
  }
  assert {
    condition     = aws_flow_log.this.traffic_type == "ALL" && aws_cloudwatch_log_group.flow.retention_in_days == 90
    error_message = "Flow logs record all traffic and are kept 90 days."
  }
  assert {
    condition     = length(aws_default_security_group.this.ingress) == 0 && length(aws_default_security_group.this.egress) == 0
    error_message = "The default security group allows nothing."
  }
  assert {
    condition     = aws_vpc.this.tags["nexgile:env"] == "staging" && aws_vpc.this.tags["nexgile:service"] == "network" && aws_vpc.this.tags["nexgile:owner"] == "platform"
    error_message = "Resources carry the contract's tags."
  }
}

run "one_nat_gateway_serves_every_zone" {
  command = apply
  variables {
    nat_gateways = "one"
  }

  assert {
    condition     = length(aws_nat_gateway.this) == 1 && length(aws_eip.nat) == 1 && length(output.nat_egress_ips) == 1
    error_message = "With nat_gateways = one, the network has one NAT gateway and one fixed address."
  }
  assert {
    condition     = length(aws_route.private_nat) == 2 && alltrue([for r in aws_route.private_nat : r.nat_gateway_id == aws_nat_gateway.this[0].id])
    error_message = "Every zone's private route table leaves through the one NAT gateway."
  }
  assert {
    condition     = aws_nat_gateway.this[0].subnet_id == aws_subnet.public[0].id
    error_message = "The one NAT gateway sits in the first zone's public subnet."
  }
}

run "outputs_come_from_the_resources" {
  command = apply

  assert {
    condition     = output.nat_egress_ips == ["198.51.100.10", "198.51.100.10"]
    error_message = "nat_egress_ips are the NAT gateways' fixed addresses."
  }
  assert {
    condition     = length(output.private_subnet_ids) == 2 && length(output.runner_subnet_ids) == 2 && length(output.public_subnet_ids) == 2 && output.network_id != ""
    error_message = "Every contract output is present."
  }
  assert {
    condition     = output.runner_subnet_cidrs == ["10.20.96.0/22", "10.20.100.0/22"]
    error_message = "The contract's outputs are unchanged."
  }
}
