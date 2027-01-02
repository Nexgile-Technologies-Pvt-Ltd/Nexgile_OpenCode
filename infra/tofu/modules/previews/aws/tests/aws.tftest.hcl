# Tests of the AWS previews folder (CTL-16) on a mocked provider: no account.

mock_provider "aws" {
  mock_resource "aws_cloudfront_distribution" {
    defaults = {
      domain_name = "d222222abcdef8.cloudfront.net"
    }
  }
  mock_resource "aws_wafv2_web_acl" {
    defaults = {
      arn = "arn:aws:wafv2:us-east-1:111111111111:global/webacl/nexgile-custabc12-previews/00000000-0000-0000-0000-000000000000"
    }
  }
}

variables {
  env               = "custabc12"
  domain            = "shop-previews.example"
  certificate_id    = "arn:aws:acm:us-east-1:111111111111:certificate/33333333-3333-3333-3333-333333333333"
  api_origin_url    = "https://api-origin.nexgile.shop.example"
  api_load_balancer = { id = "arn:aws:elasticloadbalancing:eu-central-1:111111111111:loadbalancer/app/nexgile-custabc12-api/0123456789abcdef" }
  api_cdn_origin_id = "vo_0123456789abcdefghijkl" # gitleaks:allow
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "customer"
  }
}

run "it_answers_for_every_name_below_the_domain_and_for_no_other" {
  command = apply
  assert {
    condition     = aws_cloudfront_distribution.this.aliases == toset(["*.shop-previews.example"])
    error_message = "Each preview has a name of its own below the domain; nothing stands at the domain itself."
  }
  assert {
    condition     = output.dns_records == [{ type = "CNAME", values = ["d222222abcdef8.cloudfront.net"] }]
    error_message = "The zone's record with the star leads to this distribution."
  }
  assert {
    condition     = aws_cloudfront_distribution.this.viewer_certificate[0].acm_certificate_arn == var.certificate_id && aws_cloudfront_distribution.this.viewer_certificate[0].minimum_protocol_version == "TLSv1.2_2021"
    error_message = "The certificate for all names below the domain, and no TLS older than 1.2."
  }
}

run "a_request_arrives_at_the_platform_as_the_visitor_sent_it" {
  command = apply
  assert {
    condition     = aws_cloudfront_distribution.this.default_cache_behavior[0].origin_request_policy_id == "216adef6-5c7f-47e4-b989-5492eafa07d3"
    error_message = "The platform knows a preview by the host that the visitor wrote, and a WebSocket needs its headers: everything is passed on."
  }
  assert {
    condition     = toset(aws_cloudfront_distribution.this.default_cache_behavior[0].allowed_methods) == toset(["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"])
    error_message = "An app may be asked in every way."
  }
  assert {
    condition     = length(aws_cloudfront_distribution.this.ordered_cache_behavior) == 0
    error_message = "No path of an app is treated in another way than the rest."
  }
}

run "nothing_that_an_app_answers_is_kept" {
  command = apply
  assert {
    condition     = aws_cloudfront_distribution.this.default_cache_behavior[0].cache_policy_id == "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
    error_message = "What an app answers is one person's, and the next visitor may not see it."
  }
  assert {
    condition     = aws_cloudfront_distribution.this.default_cache_behavior[0].viewer_protocol_policy == "redirect-to-https"
    error_message = "HTTP is sent to HTTPS."
  }
}

run "the_platform_is_reached_inside_the_network" {
  command = apply
  assert {
    condition     = length(aws_cloudfront_distribution.this.origin) == 1 && one(aws_cloudfront_distribution.this.origin).domain_name == "api-origin.nexgile.shop.example"
    error_message = "The one place that requests go to is platform-api's load balancer, by the name on its certificate."
  }
  assert {
    condition     = one(aws_cloudfront_distribution.this.origin).vpc_origin_config[0].vpc_origin_id == "vo_0123456789abcdefghijkl" && length(one(aws_cloudfront_distribution.this.origin).custom_origin_config) == 0
    error_message = "Through the VPC origin of the app, and never over the internet."
  }
  assert {
    condition     = one(aws_cloudfront_distribution.this.origin).vpc_origin_config[0].origin_read_timeout == 120
    error_message = "The platform waits two minutes for an app, so the edge does not give up before it."
  }
}

run "known_bad_addresses_are_kept_out_and_no_request_of_an_app_is" {
  command = apply
  assert {
    condition     = aws_cloudfront_distribution.this.web_acl_id == aws_wafv2_web_acl.this.arn && [for r in aws_wafv2_web_acl.this.rule : r.name] == ["AWSManagedRulesAmazonIpReputationList"]
    error_message = "The list of bad addresses alone: a list of bad inputs would refuse what an app under work takes."
  }
}

run "a_certificate_of_another_region_is_refused" {
  command = plan
  variables {
    certificate_id = "arn:aws:acm:eu-central-1:111111111111:certificate/33333333-3333-3333-3333-333333333333"
  }
  expect_failures = [aws_cloudfront_distribution.this]
}

run "a_platform_that_is_reached_over_the_internet_is_refused" {
  command = plan
  variables {
    api_cdn_origin_id = null
  }
  expect_failures = [aws_cloudfront_distribution.this]
}

run "the_first_apply_knows_no_id_yet" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
