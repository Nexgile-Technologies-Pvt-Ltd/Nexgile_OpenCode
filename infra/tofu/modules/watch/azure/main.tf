# Azure Monitor for the watch module (CTL-10): metric alerts on Front Door, which
# stands outside the region and asks platform-api itself every few seconds, and
# on the database, and Azure's own word when one of the installation's parts is
# not healthy. All of them tell one action group.

data "azurerm_resource_group" "env" {
  name = "nexgile-${var.env}"
}

locals {
  name     = "nexgile-${var.env}"
  cdn      = split("/customDomains/", var.cdn_certificate_id)[0]
  database = "${data.azurerm_resource_group.env.id}/providers/Microsoft.DBforPostgreSQL/flexibleServers/${var.database_id}"
  window   = "PT${local.lines.minutes}M"

  alerts = {
    app-answers = {
      scope = local.cdn, namespace = "Microsoft.Cdn/profiles", metric = "OriginHealthPercentage"
      how   = "Average", operator = "LessThan", threshold = 50, severity = 0, window = "PT5M"
      said  = "Front Door does not reach the product: https://${var.app_host} answers nobody"
    }
    failed-requests = {
      scope = local.cdn, namespace = "Microsoft.Cdn/profiles", metric = "Percentage5XX"
      how   = "Average", operator = "GreaterThan", threshold = local.lines.failed_requests_percent, severity = 1, window = local.window
      said  = "more than ${local.lines.failed_requests_percent} percent of the requests failed for ${local.lines.minutes} minutes"
    }
    database-answers = {
      scope = local.database, namespace = "Microsoft.DBforPostgreSQL/flexibleServers", metric = "is_db_alive"
      how   = "Maximum", operator = "LessThan", threshold = 1, severity = 0, window = "PT5M"
      said  = "the database does not answer"
    }
    database-storage = {
      scope = local.database, namespace = "Microsoft.DBforPostgreSQL/flexibleServers", metric = "storage_percent"
      how   = "Average", operator = "GreaterThan", threshold = 100 - local.lines.database_free_storage_percent, severity = 1, window = local.window
      said  = "less than ${local.lines.database_free_storage_percent} percent of the database's disk is free"
    }
    database-cpu = {
      scope = local.database, namespace = "Microsoft.DBforPostgreSQL/flexibleServers", metric = "cpu_percent"
      how   = "Average", operator = "GreaterThan", threshold = local.lines.database_cpu_percent, severity = 2, window = local.window
      said  = "the database has used more than ${local.lines.database_cpu_percent} percent of its processors for ${local.lines.minutes} minutes"
    }
  }
}

resource "azurerm_monitor_action_group" "watch" {
  name                = "${local.name}-watch"
  resource_group_name = data.azurerm_resource_group.env.name
  short_name          = substr(var.env, 0, 12)
  tags                = local.tags

  dynamic "email_receiver" {
    for_each = var.alert_recipients
    content {
      name                    = email_receiver.value
      email_address           = email_receiver.value
      use_common_alert_schema = true
    }
  }
}

resource "azurerm_monitor_metric_alert" "this" {
  for_each            = local.alerts
  name                = "${local.name}-${each.key}"
  resource_group_name = data.azurerm_resource_group.env.name
  description         = "nexgile ${var.env}: ${each.value.said}."
  scopes              = [each.value.scope]
  severity            = each.value.severity
  frequency           = "PT1M"
  window_size         = each.value.window
  auto_mitigate       = true
  tags                = local.tags

  criteria {
    metric_namespace = each.value.namespace
    metric_name      = each.value.metric
    aggregation      = each.value.how
    operator         = each.value.operator
    threshold        = each.value.threshold
  }

  action {
    action_group_id = azurerm_monitor_action_group.watch.id
  }
}

resource "azurerm_monitor_activity_log_alert" "health" {
  name                = "${local.name}-part-not-healthy"
  resource_group_name = data.azurerm_resource_group.env.name
  location            = "global"
  description         = "nexgile ${var.env}: Azure says that a part of the installation is not healthy, and nobody of the installation caused it."
  scopes              = [data.azurerm_resource_group.env.id]
  tags                = local.tags

  criteria {
    category = "ResourceHealth"
    resource_health {
      current  = ["Degraded", "Unavailable"]
      previous = ["Available"]
      reason   = ["PlatformInitiated", "Unknown"]
    }
  }

  action {
    action_group_id = azurerm_monitor_action_group.watch.id
  }
}

locals {
  outputs = {
    watched = concat(keys(local.alerts), ["part-not-healthy"])
  }
}
