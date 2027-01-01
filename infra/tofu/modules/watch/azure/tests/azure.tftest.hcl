# Tests of the Azure watch folder (CTL-10) on a mocked provider: no account.

mock_provider "azurerm" {
  mock_data "azurerm_resource_group" {
    defaults = { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/nexgile-custabc12", location = "germanywestcentral" }
  }
  mock_resource "azurerm_monitor_action_group" {
    defaults = { id = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/nexgile-custabc12/providers/Microsoft.Insights/actionGroups/nexgile-custabc12-watch" }
  }
}

variables {
  env                 = "custabc12"
  alert_recipients    = ["it@shop.example", "night@shop.example"]
  app_host            = "app.nexgile.shop.example"
  cdn_certificate_id  = "/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/nexgile-custabc12/providers/Microsoft.Cdn/profiles/nexgile-custabc12/customDomains/app"
  database_id         = "nexgile-custabc12-postgres"
  database_storage_gb = 64
  tags = {
    "nexgile:owner"       = "platform"
    "nexgile:cost-center" = "customer"
  }
}

run "front_door_says_whether_the_product_answers" {
  assert {
    condition     = alltrue([for name in ["app-answers", "failed-requests"] : tolist(azurerm_monitor_metric_alert.this[name].scopes) == tolist(["/subscriptions/11111111-2222-3333-4444-555555555555/resourceGroups/nexgile-custabc12/providers/Microsoft.Cdn/profiles/nexgile-custabc12"])])
    error_message = "The profile is that of the app's own certificate."
  }
  assert {
    condition     = azurerm_monitor_metric_alert.this["app-answers"].severity == 0 && azurerm_monitor_metric_alert.this["app-answers"].window_size == "PT5M"
    error_message = "Nobody being answered is told within five minutes."
  }
}

run "the_database_is_watched" {
  assert {
    condition     = alltrue([for name in ["database-answers", "database-storage", "database-cpu"] : endswith(tolist(azurerm_monitor_metric_alert.this[name].scopes)[0], "/resourceGroups/nexgile-custabc12/providers/Microsoft.DBforPostgreSQL/flexibleServers/nexgile-custabc12-postgres")])
    error_message = "The database is named by its whole id."
  }
  assert {
    condition     = azurerm_monitor_metric_alert.this["database-storage"].criteria[0].threshold == 90 && azurerm_monitor_metric_alert.this["database-cpu"].criteria[0].threshold == 85
    error_message = "Less than a tenth free, and more than 85 percent of the processors."
  }
}

run "every_person_is_told_of_everything" {
  assert {
    condition     = length(azurerm_monitor_action_group.watch.email_receiver) == 2 && length(azurerm_monitor_action_group.watch.short_name) <= 12
    error_message = "Azure allows twelve characters for the short name."
  }
  assert {
    condition     = alltrue([for a in azurerm_monitor_metric_alert.this : length(a.action) == 1]) && length(azurerm_monitor_activity_log_alert.health.action) == 1
    error_message = "An alert without an action tells nobody."
  }
  assert {
    condition     = output.watched == tolist(["app-answers", "database-answers", "database-cpu", "database-storage", "failed-requests", "part-not-healthy"])
    error_message = "The guide names each of them."
  }
}

# The certificate is made in the same apply: its id is not known when OpenTofu plans.
run "plans_with_a_certificate_that_exists_only_after_apply" {
  command = plan
  module {
    source = "./tests/unknown-ids"
  }
}
