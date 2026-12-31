---
page_title: "nexgile_incident_agent Data Source - nexgile"
subcategory: "Workspaces and automations"
description: |-
  Which agent looks into an incident, in which repositories, and where it reports, as it is now.
---

# nexgile_incident_agent (Data Source)

Which agent looks into an incident, in which repositories, and where it reports, as it is now, whoever made it. The token needs the scope `settings_workspaces:read`.

## Example Usage

```terraform
data "nexgile_incident_agent" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `budget_usd` (Number) What one incident may cost, in US dollars.
- `details` (Any) What the platform says besides, and nobody can set.
- `environments` (Set of String) Only alarms of these environments. Empty: of all.
- `is_on` (Boolean) Whether it is on.
- `may_repair` (Boolean) Whether it may open a pull request with a repair.
- `note` (String) What it should know.
- `per_day` (Number) How many incidents it looks into in a day.
- `project_ids` (Set of String) The ids of the projects.
- `read_commands` (List of String) Commands that it may run to read, such as `kubectl get`.
- `repository_ids` (Set of String) The ids of the repositories that it looks into.
- `room_id` (String) With `channel`: the id of the channel.
- `secrets` (Set of String) The names of the secrets that its commands get.
- `services` (Set of String) Only alarms of these services. Empty: of all.
- `severities` (Set of String) Only alarms with these severities. Empty: with all.
- `sources` (Set of String) The sources that it may read, by their short names.
- `tell` (String) Where it reports.
- `time_zone` (String) The time zone, such as `Europe/Zurich`.
- `tools` (Set of String) Only alarms of these systems. Empty: of all.
- `workspace_id` (String) The id of the workspace that it works in. Left out: a new one is made, and it stays with what it looked into when the agent goes.
