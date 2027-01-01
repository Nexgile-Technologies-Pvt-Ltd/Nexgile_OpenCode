---
page_title: "nexgile_incident_agent Resource - nexgile"
subcategory: "Workspaces and automations"
description: |-
  Which agent looks into an incident, in which repositories, and where it reports.
---

# nexgile_incident_agent (Resource)

Which agent looks into an incident, in which repositories, and where it reports.

What the files leave out is what the platform takes then. The token needs the scope `settings_workspaces:write`.

## Example Usage

```terraform
data "nexgile_repository" "shop" {
  full_name = "acme/shop-demo"
}

resource "nexgile_incident_agent" "shop" {
  name           = "Looks into the shop"
  project_ids    = ["01a2ccd7-6142-7043-9c4e-0f6d4f0c7d10"]
  repository_ids = [data.nexgile_repository.shop.id]
  tools          = ["alertmanager"]
  severities     = ["critical"]
  time_zone      = "Europe/Zurich"
  budget_usd     = 5
  tell           = "webhook"
  address        = var.chat_address
}
```

## Schema

### Required

- `name` (String) The name. At most 80 characters.
- `project_ids` (Set of String) The ids of the projects. At most 20.
- `repository_ids` (Set of String) The ids of the repositories that it looks into. Such as `data.nexgile_repository.x.id`. At most 5.
- `time_zone` (String) The time zone, such as `Europe/Zurich`. At most 64 characters.

### Optional

- `address` (String, sensitive) With `webhook`: its address. At most 2,000 characters. The state holds it; `address_wo` stands in no state.
- `address_wo` (String, write-only) As `address`, and it stands in no state and no plan. For Terraform and OpenTofu from 1.11 on. Raise `address_wo_version` to write it again.
- `address_wo_version` (Number) Any number. Another one writes `address_wo` again.
- `budget_usd` (Number) What one incident may cost, in US dollars. From 0.1 to 100. Left out: `3`.
- `environments` (Set of String) Only alarms of these environments. Empty: of all. At most 20. Left out: `[]`.
- `is_on` (Boolean) Whether it is on. Left out: `true`.
- `may_repair` (Boolean) Whether it may open a pull request with a repair. Left out: `false`.
- `note` (String) What it should know. At most 2,000 characters.
- `per_day` (Number) How many incidents it looks into in a day. From 1 to 200. Left out: `20`.
- `read_commands` (List of String) Commands that it may run to read, such as `kubectl get`. At most 5. Left out: `[]`.
- `room_id` (String) With `channel`: the id of the channel. Such as `nexgile_chat_room.x.id`.
- `secrets` (Set of String) The names of the secrets that its commands get. At most 20. Left out: `[]`.
- `services` (Set of String) Only alarms of these services. Empty: of all. At most 50. Left out: `[]`.
- `severities` (Set of String) Only alarms with these severities. Empty: with all. At most 20. Left out: `[]`.
- `sources` (Set of String) The sources that it may read, by their short names. At most 20. Left out: `[]`.
- `tell` (String) Where it reports. One of `nobody`, `webhook` or `channel`. Left out: `"nobody"`.
- `tools` (Set of String) Only alarms of these systems. Empty: of all. Possible: `alertmanager`, `grafana`, `sentry`, `datadog`, `pagerduty` and `own`. At most 6. Left out: `[]`.
- `workspace_id` (String) The id of the workspace that it works in. Left out: a new one is made, and it stays with what it looked into when the agent goes.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_incident_agent.x "<name>"
```
