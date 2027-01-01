---
page_title: "nexgile_automation Resource - nexgile"
subcategory: "Workspaces and automations"
description: |-
  Automations of projects.
---

# nexgile_automation (Resource)

Automations of projects.

What the files leave out is what the platform takes then. The token needs the scope `settings_workspaces:write`.

## Example Usage

```terraform
# The id of the project is the last part of its address.
resource "nexgile_automation" "monday" {
  project_id = "01a2ccd7-6142-7043-9c4e-0f6d4f0c7d10"
  name       = "What came in the week"

  triggers = [
    {
      type     = "schedule"
      cron     = "0 7 * * 1"
      timezone = "Europe/Zurich"
    },
  ]
  action = {
    type   = "cloud_task"
    prompt = "Read what came in the last week and write a summary."
  }
  restrictions = {
    max_cost_usd_per_run = 2
    max_runs_per_day     = 1
  }
}
```

## Schema

### Required

- `action` (Object) What it does.
  - `type` (String, needed) What it does; the other fields belong to one of these each. One of `agent_job`, `cloud_task`, `agent_prompt` or `webhook`.
  - `kind` (String) With `agent_job`: which job. Only with `type` = `agent_job`, and needed there.
  - `target` (String) With `agent_job`: which document it writes. Only with `type` = `agent_job`. One of `requirements`, `bugfix`, `design`, `tasks`, `steering-product`, `steering-tech` or `steering-structure`.
  - `spec_id` (String) With `agent_job`: the id of the specification. Only with `type` = `agent_job`.
  - `document_id` (String) With `agent_job`: the id of the document. Only with `type` = `agent_job`.
  - `instruction` (String) With `agent_job`: what to look out for. Only with `type` = `agent_job`. At most 8,000 characters.
  - `model` (String) Which of the three models. Only with `type` = `agent_job`, `cloud_task` or `agent_prompt`. One of `recommended`, `strong` or `quick`.
  - `prompt` (String) With `cloud_task`: what the agent does in the repository. Only with `type` = `cloud_task`, and needed there. At most 8,000 characters.
  - `use_trigger_work_item` (Boolean) With `cloud_task`: whether it works on the work item that started it. Only with `type` = `cloud_task`. Left out: `false`.
  - `instructions` (String) With `agent_prompt`: what the agent does. Only with `type` = `agent_prompt`, and needed there. At most 16,000 characters.
  - `tools` (Map of String) With `agent_prompt`: what it may use, by the name of the tool. Only with `type` = `agent_prompt`. Possible: `allow`, `confirm` and `deny`. Left out: `{}`.
  - `skill` (String) With `agent_prompt`: the skill that it follows. Only with `type` = `agent_prompt`.
  - `knowledge_file_id` (String) With `agent_prompt`: the id of a file that it reads first. Only with `type` = `agent_prompt`.
  - `url` (String) With `webhook`: the address. Only with `type` = `webhook`. At most 2,048 characters.
  - `url_secret_ref` (String) With `webhook`: the name of the secret that holds the address, in place of it. Only with `type` = `webhook`.
  - `method` (String) With `webhook`: how it is called. Only with `type` = `webhook`. One of `POST` or `PUT`. Left out: `"POST"`.
  - `headers` (Map of String) With `webhook`: headers, by their names. Only with `type` = `webhook`. Left out: `{}`.
  - `headers_secret_ref` (Map of String) With `webhook`: headers whose value is a secret: the name of the secret, by the name of the header. Only with `type` = `webhook`.
  - `body_template` (String) With `webhook`: what is sent. `{{…}}` stands for what started it. Only with `type` = `webhook`. At most 16,384 characters. Left out: `""`.
- `name` (String) The name. At most 240 characters.
- `project_id` (String) The id of the project. Another one makes a new one and deletes the old one.
- `triggers` (List of Object) What starts it. At most 5.
  - `type` (String, needed) What starts it; the other fields belong to some of these. One of `schedule`, `once`, `code_push`, `document_created`, `document_edited`, `work_item_created`, `work_item_labeled`, `work_item_status`, `knowledge_file_added`, `knowledge_file_changed`, `feedback_created`, `test_case_created`, `test_case_edited`, `test_run_completed`, `bug_reported`, `review_requested`, `phase_approved`, `phase_reopened` or `release_frozen`.
  - `cron` (String) With `schedule`: when, as a line of cron, such as `0 7 * * 1`. Only with `type` = `schedule`, and needed there. At most 120 characters.
  - `timezone` (String) With `schedule`: the time zone, such as `Europe/Zurich`. Only with `type` = `schedule`, and needed there. At most 64 characters.
  - `run_at` (String) With `once`: when. Only with `type` = `once`, and needed there.
  - `repository_id` (String) With `code_push`: the id of the repository. Only with `type` = `code_push`, and needed there. Such as `data.nexgile_repository.x.id`.
  - `branches` (List of String) With `code_push`: only these branches. Only with `type` = `code_push`. At most 20. Left out: `[]`.
  - `linked_files_only` (Boolean) With `code_push`: only when a file changed that is linked to a specification. Only with `type` = `code_push`.
  - `release_branches` (Object) With `code_push`: the branches of releases. Only with `type` = `code_push`.
    - `of_releases` (Boolean, needed) The branches of the releases of the project.
    - `patterns` (List of String, needed) Branches by name; `*` stands for any letters. At most 20.
  - `kinds` (List of String) Only documents of these kinds. Only with `type` = `document_created` or `document_edited`. Possible: `requirements`, `bugfix`, `design`, `tasks`, `product`, `steering`, `system_design` and `feature`. At most 8.
  - `quiet_minutes` (Number) With `document_edited`: how long nobody has to have written. Only with `type` = `document_edited` or `test_case_edited`. From 5 to 240. Left out: `10`.
  - `spec_id` (String) Only of this specification, by its id. Only with `type` = `work_item_created` or `work_item_labeled`.
  - `labels` (List of String) Only with one of these labels. Only with `type` = `work_item_created` or `work_item_labeled`. At most 20.
  - `phase_id` (String) Only of this phase, by its id. Only with `type` = `work_item_labeled`.
  - `item_types` (List of String) Only work items of these types. Only with `type` = `work_item_labeled`. Possible: `feature`, `bug`, `chore`, `test` and `docs`. At most 5.
  - `started_by` (Object) Only when one of these people set the label. Only with `type` = `work_item_labeled`.
    - `roles` (List of String, needed) The roles. Possible: `owner`, `admin` and `editor`. At most 3.
    - `people` (List of String) The ids of the people. Such as `nexgile_member.x.user_id`. At most 50. Left out: `[]`.
  - `from` (List of String) With `work_item_status`: only from one of these. Only with `type` = `work_item_status`. Possible: `backlog`, `ready`, `blocked`, `in_progress`, `in_review`, `done` and `canceled`. At most 7.
  - `to` (List of String) With `work_item_status`: to one of these. Only with `type` = `work_item_status`, and needed there. Possible: `backlog`, `ready`, `blocked`, `in_progress`, `in_review`, `done` and `canceled`. At most 7.
  - `theme_id` (String) With `feedback_created`: only of this theme, by its id. Only with `type` = `feedback_created`.
  - `failed_only` (Boolean) With `test_run_completed`: only when a test failed. Only with `type` = `test_run_completed`.
  - `phases` (List of String) Only of these phases. Only with `type` = `review_requested`, `phase_approved` or `phase_reopened`. Possible: `requirements`, `bugfix`, `design` and `tasks`. At most 4.

### Optional

- `is_on` (Boolean) Whether it is on. Left out: `true`.
- `restrictions` (Object) How far it may go.
  - `max_cost_usd_per_run` (Number) What one run may cost, in US dollars. At most 1,000. Left out: `1`.
  - `max_runs_per_day` (Number) How often it runs in a day. From 1 to 288. Left out: `24`.
  - `max_cost_usd_per_month` (Number) What it may cost in a month, in US dollars. At most 100,000.
  - `max_cost_usd_per_day` (Number) What it may cost in a day, in US dollars. At most 100,000.
  - `max_at_once` (Number) How many runs work at once. From 1 to 20.
  - `hours` (Object) Only in these hours of the day.
    - `from` (String, needed) From, such as `07:00`.
    - `to` (String, needed) To, such as `19:00`.
    - `timezone` (String, needed) In this time zone, such as `Europe/Zurich`. At most 64 characters.
  - `cloud_task_permission_mode` (String) How far an agent in the repository may go without asking. One of `safe`, `ask` or `allow-all`. Left out: `"safe"`.
  - `may_change_work_item_status` (Boolean) Whether it may move work items. Left out: `false`.
  - `may_open_pull_requests` (Boolean) Whether it may open pull requests. Left out: `false`.
  - `webhook_allowed_hosts` (List of String) The hosts that a webhook may call. At most 20. Left out: `[]`.
  - `allowed_source_slugs` (List of String) The sources that it may use, by their short names. At most 20. Left out: `[]`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_automation.x "<name>"
```
