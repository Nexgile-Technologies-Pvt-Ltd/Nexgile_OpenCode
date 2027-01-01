# AWS implementation of the previews module (CTL-16): a CloudFront distribution
# for every name below the domain, in front of platform-api's internal load
# balancer, which it reaches through the app's own VPC origin. It passes every
# request on as it came, with the visitor's host, and keeps nothing.

locals {
  api_host = regex("^https://([^/:]+)", var.api_origin_url)[0]

  # CloudFront's own policies, whose ids are the same in every account: keep
  # nothing (CachingDisabled), and pass every header on (AllViewer), the host and
  # a WebSocket's among them, with every cookie and the query string. The load
  # balancer's certificate is for the origin's name, which CloudFront accepts
  # beside the host that it passes on.
  keep_nothing    = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
  pass_everything = "216adef6-5c7f-47e4-b989-5492eafa07d3"
}

# AWS's list of known bad addresses, and no list of bad inputs: an app under
# work may answer on any path and take any body. How much one visitor and one
# address may ask for is platform-api's own limit.
resource "aws_wafv2_web_acl" "this" {
  region      = "us-east-1"
  name        = "nexgile-${var.env}-previews"
  description = "nexgile ${var.env}: previews of apps"
  scope       = "CLOUDFRONT"
  tags        = local.tags

  default_action {
    allow {}
  }

  rule {
    name     = "AWSManagedRulesAmazonIpReputationList"
    priority = 10
    override_action {
      none {}
    }
    statement {
      managed_rule_group_statement {
        vendor_name = "AWS"
        name        = "AWSManagedRulesAmazonIpReputationList"
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "nexgile-${var.env}-previews-AWSManagedRulesAmazonIpReputationList"
      sampled_requests_enabled   = true
    }
  }

  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "nexgile-${var.env}-previews"
    sampled_requests_enabled   = true
  }
}

resource "aws_cloudfront_distribution" "this" {
  enabled         = true
  comment         = "nexgile ${var.env}: previews of apps"
  aliases         = [local.host_pattern]
  http_version    = "http2and3"
  is_ipv6_enabled = true
  price_class     = "PriceClass_All"
  web_acl_id      = aws_wafv2_web_acl.this.arn
  tags            = merge(local.tags, { Name = local.host_pattern })

  origin {
    origin_id   = "api"
    domain_name = local.api_host
    vpc_origin_config {
      vpc_origin_id            = var.api_cdn_origin_id
      origin_read_timeout      = local.answer_within
      origin_keepalive_timeout = 60
    }
  }

  default_cache_behavior {
    target_origin_id         = "api"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    compress                 = false
    cache_policy_id          = local.keep_nothing
    origin_request_policy_id = local.pass_everything
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = var.certificate_id
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }

  lifecycle {
    precondition {
      condition     = can(regex("^arn:aws:acm:us-east-1:[0-9]{12}:certificate/", var.certificate_id))
      error_message = "certificate_id must be an ACM certificate in us-east-1, the only region CloudFront takes certificates from: list *.${var.domain} in dns-tls's cdn_certificate_names."
    }
    precondition {
      condition     = try(length(var.api_cdn_origin_id) > 0, false)
      error_message = "On AWS, api_cdn_origin_id is the app's CloudFront VPC origin (cdn-static-site's api_cdn_origin_id): platform-api's load balancer has no address on the internet."
    }
  }
}

locals {
  outputs = {
    dns_records = [{ type = "CNAME", values = [aws_cloudfront_distribution.this.domain_name] }]
  }
}
