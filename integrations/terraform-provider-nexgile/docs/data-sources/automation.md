---
page_title: "nexgile_automation Data Source - nexgile"
subcategory: "Workspaces and automations"
description: |-
  Automations of projects, as it is now.
---

# nexgile_automation (Data Source)

Automations of projects, as it is now, whoever made it. The token needs the scope `settings_workspaces:read`.

## Example Usage

```terraform
data "nexgile_automation" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `action` (Object) What it does.
  - `type` (String) What it does; the other fields belong to one of these each.
  - `kind` (String) With `agent_job`: which job.
  - `target` (String) With `agent_job`: which document it writes.
  - `spec_id` (String) With `agent_job`: the id of the specification.
  - `document_id` (String) With `agent_job`: the id of the document.
  - `instruction` (String) With `agent_job`: what to look out for.
  - `model` (String) Which of the three models.
  - `prompt` (String) With `cloud_task`: what the agent does in the repository.
  - `use_trigger_work_item` (Boolean) With `cloud_task`: whether it works on the work item that started it.
  - `instructions` (String) With `agent_prompt`: what the agent does.
  - `tools` (Map of String) With `agent_prompt`: what it may use, by the name of the tool.
  - `skill` (String) With `agent_prompt`: the skill that it follows.
  - `knowledge_file_id` (String) With `agent_prompt`: the id of a file that it reads first.
  - `url` (String) With `webhook`: the address.
  - `url_secret_ref` (String) With `webhook`: the name of the secret that holds the address, in place of it.
  - `method` (String) With `webhook`: how it is called.
  - `headers` (Map of String) With `webhook`: headers, by their names.
  - `headers_secret_ref` (Map of String) With `webhook`: headers whose value is a secret: the name of the secret, by the name of the header.
  - `body_template` (String) With `webhook`: what is sent. `{{…}}` stands for what started it.
- `details` (Any) What the platform says besides, and nobody can set.
- `is_on` (Boolean) Whether it is on.
- `project_id` (String) The id of the project.
- `restrictions` (Object) How far it may go.
  - `max_cost_usd_per_run` (Number) What one run may cost, in US dollars.
  - `max_runs_per_day` (Number) How often it runs in a day.
  - `max_cost_usd_per_month` (Number) What it may cost in a month, in US dollars.
  - `max_cost_usd_per_day` (Number) What it may cost in a day, in US dollars.
  - `max_at_once` (Number) How many runs work at once.
  - `hours` (Object) Only in these hours of the day.
    - `from` (String) From, such as `07:00`.
    - `to` (String) To, such as `19:00`.
    - `timezone` (String) In this time zone, such as `Europe/Zurich`.
  - `cloud_task_permission_mode` (String) How far an agent in the repository may go without asking.
  - `may_change_work_item_status` (Boolean) Whether it may move work items.
  - `may_open_pull_requests` (Boolean) Whether it may open pull requests.
  - `webhook_allowed_hosts` (List of String) The hosts that a webhook may call.
  - `allowed_source_slugs` (List of String) The sources that it may use, by their short names.
- `triggers` (List of Object) What starts it.
  - `type` (String) What starts it; the other fields belong to some of these.
  - `cron` (String) With `schedule`: when, as a line of cron, such as `0 7 * * 1`.
  - `timezone` (String) With `schedule`: the time zone, such as `Europe/Zurich`.
  - `run_at` (String) With `once`: when.
  - `repository_id` (String) With `code_push`: the id of the repository.
  - `branches` (List of String) With `code_push`: only these branches.
  - `linked_files_only` (Boolean) With `code_push`: only when a file changed that is linked to a specification.
  - `release_branches` (Object) With `code_push`: the branches of releases.
    - `of_releases` (Boolean) The branches of the releases of the project.
    - `patterns` (List of String) Branches by name; `*` stands for any letters.
  - `kinds` (List of String) Only documents of these kinds.
  - `quiet_minutes` (Number) With `document_edited`: how long nobody has to have written.
  - `spec_id` (String) Only of this specification, by its id.
  - `labels` (List of String) Only with one of these labels.
  - `phase_id` (String) Only of this phase, by its id.
  - `item_types` (List of String) Only work items of these types.
  - `started_by` (Object) Only when one of these people set the label.
    - `roles` (List of String) The roles.
    - `people` (List of String) The ids of the people.
  - `from` (List of String) With `work_item_status`: only from one of these.
  - `to` (List of String) With `work_item_status`: to one of these.
  - `theme_id` (String) With `feedback_created`: only of this theme, by its id.
  - `failed_only` (Boolean) With `test_run_completed`: only when a test failed.
  - `phases` (List of String) Only of these phases.
