# AWS implementation of the network module (OPS-02 M2): one VPC, a private, a
# public and a runner subnet per zone, one NAT gateway with a fixed address per
# zone, and VPC flow logs. The provider (and its region) comes from the
# environment; this folder never configures one.

resource "aws_vpc" "this" {
  cidr_block           = var.cidr
  enable_dns_support   = true
  enable_dns_hostnames = true
  tags                 = merge(local.tags, { Name = "nexgile-${var.env}" })
}

# The default security group allows nothing, so a resource left in it is cut off.
resource "aws_default_security_group" "this" {
  vpc_id = aws_vpc.this.id
  tags   = merge(local.tags, { Name = "nexgile-${var.env}-default-deny" })
}

resource "aws_subnet" "private" {
  count                   = length(var.zones)
  vpc_id                  = aws_vpc.this.id
  availability_zone       = var.zones[count.index]
  cidr_block              = local.private_subnet_cidrs[count.index]
  map_public_ip_on_launch = false
  tags                    = merge(local.tags, { Name = "nexgile-${var.env}-private-${var.zones[count.index]}", "nexgile:tier" = "private" })
}

resource "aws_subnet" "public" {
  count                   = length(var.zones)
  vpc_id                  = aws_vpc.this.id
  availability_zone       = var.zones[count.index]
  cidr_block              = local.public_subnet_cidrs[count.index]
  map_public_ip_on_launch = false
  tags                    = merge(local.tags, { Name = "nexgile-${var.env}-public-${var.zones[count.index]}", "nexgile:tier" = "public", "kubernetes.io/role/elb" = "1" })
}

# Runner subnets (OPS-11): only runner hosts live here; runner-hosts sets the
# rules that keep them away from the database and the private subnets.
resource "aws_subnet" "runner" {
  count                   = length(var.zones)
  vpc_id                  = aws_vpc.this.id
  availability_zone       = var.zones[count.index]
  cidr_block              = local.runner_subnet_cidrs[count.index]
  map_public_ip_on_launch = false
  tags                    = merge(local.tags, { Name = "nexgile-${var.env}-runner-${var.zones[count.index]}", "nexgile:tier" = "runner" })
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id
  tags   = merge(local.tags, { Name = "nexgile-${var.env}" })
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id
  tags   = merge(local.tags, { Name = "nexgile-${var.env}-public" })
}

resource "aws_route" "public_internet" {
  route_table_id         = aws_route_table.public.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.this.id
}

resource "aws_route_table_association" "public" {
  count          = length(var.zones)
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

# One fixed address and one NAT gateway per zone: a zone's private and runner
# subnets leave through their own zone, so losing a zone loses only its own egress.
# With nat_gateways = "one", the first zone's gateway serves every zone.
resource "aws_eip" "nat" {
  count  = local.nat_count
  domain = "vpc"
  tags   = merge(local.tags, { Name = "nexgile-${var.env}-nat-${var.zones[count.index]}" })
}

resource "aws_nat_gateway" "this" {
  count         = local.nat_count
  allocation_id = aws_eip.nat[count.index].id
  subnet_id     = aws_subnet.public[count.index].id
  tags          = merge(local.tags, { Name = "nexgile-${var.env}-nat-${var.zones[count.index]}" })
  depends_on    = [aws_internet_gateway.this]
}

resource "aws_route_table" "private" {
  count  = length(var.zones)
  vpc_id = aws_vpc.this.id
  tags   = merge(local.tags, { Name = "nexgile-${var.env}-private-${var.zones[count.index]}" })
}

resource "aws_route" "private_nat" {
  count                  = length(var.zones)
  route_table_id         = aws_route_table.private[count.index].id
  destination_cidr_block = "0.0.0.0/0"
  nat_gateway_id         = aws_nat_gateway.this[min(count.index, local.nat_count - 1)].id
}

resource "aws_route_table_association" "private" {
  count          = length(var.zones)
  subnet_id      = aws_subnet.private[count.index].id
  route_table_id = aws_route_table.private[count.index].id
}

resource "aws_route_table_association" "runner" {
  count          = length(var.zones)
  subnet_id      = aws_subnet.runner[count.index].id
  route_table_id = aws_route_table.private[count.index].id
}

# Flow logs of every interface, kept 90 days.
resource "aws_cloudwatch_log_group" "flow" {
  name              = "/nexgile/${var.env}/vpc-flow-logs"
  retention_in_days = 90
  tags              = local.tags
}

data "aws_iam_policy_document" "flow_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["vpc-flow-logs.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "flow" {
  name               = "nexgile-${var.env}-vpc-flow-logs"
  assume_role_policy = data.aws_iam_policy_document.flow_assume.json
  tags               = local.tags
}

data "aws_iam_policy_document" "flow_write" {
  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents", "logs:DescribeLogStreams"]
    resources = ["${aws_cloudwatch_log_group.flow.arn}:*"]
  }
}

resource "aws_iam_role_policy" "flow" {
  name   = "write-flow-logs"
  role   = aws_iam_role.flow.id
  policy = data.aws_iam_policy_document.flow_write.json
}

resource "aws_flow_log" "this" {
  vpc_id          = aws_vpc.this.id
  traffic_type    = "ALL"
  log_destination = aws_cloudwatch_log_group.flow.arn
  iam_role_arn    = aws_iam_role.flow.arn
  tags            = local.tags
}

locals {
  outputs = {
    network_id         = aws_vpc.this.id
    private_subnet_ids = aws_subnet.private[*].id
    public_subnet_ids  = aws_subnet.public[*].id
    runner_subnet_ids  = aws_subnet.runner[*].id
    nat_egress_ips     = aws_eip.nat[*].public_ip
  }
}
