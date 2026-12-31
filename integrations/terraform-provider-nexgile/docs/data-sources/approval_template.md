---
page_title: "nexgile_approval_template Data Source - nexgile"
subcategory: "Rules"
description: |-
  Ready rules for who approves a specification, as it is now.
---

# nexgile_approval_template (Data Source)

Ready rules for who approves a specification, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_approval_template" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `policy` (Object) Who approves, and what has to be done before.
  - `approver_roles` (List of String) The roles whose people may approve.
  - `approvers` (List of String) The ids of the people who may approve besides.
  - `required` (Number) How many of them have to approve.
  - `block_on_open_comments` (Boolean) Whether open comments hold the approval back.
  - `block_on_pending_suggestions` (Boolean) Whether open suggestions hold the approval back.
  - `require_breaking_change_reasons` (Boolean) Whether a change that breaks something needs a reason.
  - `block_on_changed_sources` (Boolean) Whether a source that changed holds the approval back until somebody looked at it.
  - `require_rehearsal` (Boolean) Whether data has to be moved on trial before the last phase is approved.
  - `block_on_open_points` (Boolean) Whether open points hold the approval back.
  - `block_on_assumptions` (Boolean) Whether assumptions that nobody confirmed hold the approval back.
  - `require_impact_looked_at` (Boolean) Whether somebody has to look first at what the change concerns.
  - `signature` (Object) Whether an approval is signed.
    - `meanings` (List of String) What a signature can mean, such as “Reviewed”.
  - `require_breaking_change_plans` (Boolean) Whether a change that breaks something needs a plan.
  - `steps` (List of Object) Several approvals one after the other, in place of one.
    - `id` (String) A short name in small letters that stays the same.
    - `name` (String) What people read.
    - `order` (Number) When it is asked for: steps with the same number are asked at the same time.
    - `approver_roles` (List of String) The roles whose people may approve in this step.
    - `approvers` (List of String) The ids of the people who may approve in this step besides.
    - `required` (Number) How many of them have to approve in this step.
  - `phases` (Object) Other people for single phases.
    - `requirements` (Object) Who approves the requirements.
      - `approver_roles` (List of String) The roles whose people may approve.
      - `approvers` (List of String) The ids of the people who may approve besides.
      - `required` (Number) How many of them have to approve.
      - `steps` (List of Object) Several approvals one after the other, in place of one.
        - `id` (String) A short name in small letters that stays the same.
        - `name` (String) What people read.
        - `order` (Number) When it is asked for: steps with the same number are asked at the same time.
        - `approver_roles` (List of String) The roles whose people may approve in this step.
        - `approvers` (List of String) The ids of the people who may approve in this step besides.
        - `required` (Number) How many of them have to approve in this step.
    - `bugfix` (Object) Who approves a repair.
      - `approver_roles` (List of String) The roles whose people may approve.
      - `approvers` (List of String) The ids of the people who may approve besides.
      - `required` (Number) How many of them have to approve.
      - `steps` (List of Object) Several approvals one after the other, in place of one.
        - `id` (String) A short name in small letters that stays the same.
        - `name` (String) What people read.
        - `order` (Number) When it is asked for: steps with the same number are asked at the same time.
        - `approver_roles` (List of String) The roles whose people may approve in this step.
        - `approvers` (List of String) The ids of the people who may approve in this step besides.
        - `required` (Number) How many of them have to approve in this step.
    - `design` (Object) Who approves the design.
      - `approver_roles` (List of String) The roles whose people may approve.
      - `approvers` (List of String) The ids of the people who may approve besides.
      - `required` (Number) How many of them have to approve.
      - `steps` (List of Object) Several approvals one after the other, in place of one.
        - `id` (String) A short name in small letters that stays the same.
        - `name` (String) What people read.
        - `order` (Number) When it is asked for: steps with the same number are asked at the same time.
        - `approver_roles` (List of String) The roles whose people may approve in this step.
        - `approvers` (List of String) The ids of the people who may approve in this step besides.
        - `required` (Number) How many of them have to approve in this step.
    - `tasks` (Object) Who approves the tasks.
      - `approver_roles` (List of String) The roles whose people may approve.
      - `approvers` (List of String) The ids of the people who may approve besides.
      - `required` (Number) How many of them have to approve.
      - `steps` (List of Object) Several approvals one after the other, in place of one.
        - `id` (String) A short name in small letters that stays the same.
        - `name` (String) What people read.
        - `order` (Number) When it is asked for: steps with the same number are asked at the same time.
        - `approver_roles` (List of String) The roles whose people may approve in this step.
        - `approvers` (List of String) The ids of the people who may approve in this step besides.
        - `required` (Number) How many of them have to approve in this step.
  - `allow_same_person` (Boolean) Whether one person may approve in several steps.
  - `earlier_approvals` (String) What becomes of earlier approvals when the document changes.
  - `remind_after_days` (Number) After how many days the people of an open step are reminded, again and again.
