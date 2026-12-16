# The module contracts fit together for staging and production (OPS-02 M1).
# Run with -var-file=staging.tfvars or -var-file=production.tfvars.

run "contracts_compose" {
  command = plan

  assert {
    condition     = output.app_url == "https://app.${var.domain}"
    error_message = "The web app and its API share one origin per environment."
  }
  assert {
    condition     = [for r in output.cdn_routes : r.path_pattern] == ["/api/*", "/mcp", "/.well-known/*"] && alltrue([for r in output.cdn_routes : r.origin_url == module.api.public_url])
    error_message = "The app host routes the API paths to the platform-api load balancer."
  }
  assert {
    condition     = output.api_environment["NEXGILE_ENV"] == var.env && output.api_environment["DATABASE_URL_FILE"] == "/run/secrets/nexgile/DATABASE_URL" && output.api_environment["PLATFORM_INTERNAL_TLS_KEY"] == "/run/secrets/nexgile/INTERNAL_TLS_KEY"
    error_message = "platform-api gets NEXGILE_ENV, its secrets as files, and the internal listener's certificate and key (D2)."
  }
  assert {
    condition     = tonumber(output.api_environment["PLATFORM_MAX_RUNNING_RUNNERS"]) >= 1
    error_message = "platform-api gets the environment's cap on running runners, which staging and production require (OPS-13)."
  }
  assert {
    condition     = output.api_edge.rate_limit.requests == 1200 && output.api_edge.max_body.bytes == 52428800
    error_message = "The edge refuses more than 1,200 requests per minute from one IP and bodies over 50 MB (OPS-13)."
  }
  assert {
    condition     = !contains(keys(output.api_environment), "DATABASE_MIGRATOR_URL_FILE")
    error_message = "The api-service never gets the migrator's credentials."
  }
  assert {
    condition     = module.api.public_url == "https://api-origin.${var.domain}" && module.cdn_app.routes[0].origin_url == module.api.public_url
    error_message = "The CDN reaches platform-api's load balancer by its origin host, which dns-tls certifies in the environment's region."
  }
  assert {
    condition     = output.deploy_subject == "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:${var.env}"
    error_message = "The deploy role trusts only this environment's jobs."
  }
  assert {
    condition     = output.cluster_id == "nexgile-${var.env}" && module.runner_hosts.runner_settings.namespace == "nexgile-runners"
    error_message = "One cluster per environment; the runners keep to their own namespace in it."
  }
  assert {
    condition     = length(output.nat_egress_ips) == length(var.zones) && length(output.budget_alerts) == 4
    error_message = "One NAT address per zone; four budget alerts."
  }
  assert {
    condition     = length(output.runner_subnet_ids) == length(var.zones) && alltrue([for c in output.private_subnet_cidrs : contains(output.runner_network_rules.egress_denied_cidrs, c)])
    error_message = "Runners run in their own subnets and are denied the database's and platform-api's subnets (OPS-11)."
  }
  assert {
    condition     = output.runner_network_rules.egress_allowed[1].port == 8081 && startswith(output.runner_network_rules.egress_allowed[1].to, "platform-api.${var.env}.internal")
    error_message = "The one platform-api destination of a runner is the internal listener (PLT-15's runner API)."
  }
}
