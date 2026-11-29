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
    condition     = output.api_environment["NEXGILE_ENV"] == var.env && output.api_environment["DATABASE_URL_FILE"] == "/run/secrets/DATABASE_URL"
    error_message = "platform-api gets NEXGILE_ENV and its secrets as files."
  }
  assert {
    condition     = !contains(keys(output.api_environment), "DATABASE_MIGRATOR_URL_FILE")
    error_message = "The api-service never gets the migrator's credentials."
  }
  assert {
    condition     = output.deploy_subject == "repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode:environment:${var.env}"
    error_message = "The deploy role trusts only this environment's jobs."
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
