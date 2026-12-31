---
page_title: "nexgile_approval_template Resource - nexgile"
subcategory: "Rules"
description: |-
  Ready rules for who approves a specification.
---

# nexgile_approval_template (Resource)

Ready rules for who approves a specification.

What the files leave out is what the platform takes then. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
resource "nexgile_approval_template" "two_people" {
  name = "Two people"
  policy = {
    approver_roles               = ["owner", "admin"]
    approvers                    = []
    required                     = 2
    block_on_open_comments       = true
    block_on_pending_suggestions = true
  }
}
```

## Schema

### Required

- `name` (String) What people read as its name. At most 60 characters.
- `policy` (Object) Who approves, and what has to be done before.
  - `approver_roles` (List of String, needed) The roles whose people may approve. Possible: `owner`, `admin` and `editor`. At most 3.
  - `approvers` (List of String, needed) The ids of the people who may approve besides. Such as `nexgile_member.x.user_id`. At most 50.
  - `required` (Number, needed) How many of them have to approve. From 1 to 5.
  - `block_on_open_comments` (Boolean, needed) Whether open comments hold the approval back.
  - `block_on_pending_suggestions` (Boolean, needed) Whether open suggestions hold the approval back.
  - `require_breaking_change_reasons` (Boolean) Whether a change that breaks something needs a reason.
  - `block_on_changed_sources` (Boolean) Whether a source that changed holds the approval back until somebody looked at it.
  - `require_rehearsal` (Boolean) Whether data has to be moved on trial before the last phase is approved. Left out: `false`.
  - `block_on_open_points` (Boolean) Whether open points hold the approval back.
  - `block_on_assumptions` (Boolean) Whether assumptions that nobody confirmed hold the approval back.
  - `require_impact_looked_at` (Boolean) Whether somebody has to look first at what the change concerns.
  - `signature` (Object) Whether an approval is signed.
    - `meanings` (List of String, needed) What a signature can mean, such as “Reviewed”. At most 10.
  - `require_breaking_change_plans` (Boolean) Whether a change that breaks something needs a plan.
  - `steps` (List of Object) Several approvals one after the other, in place of one. At most 10.
    - `id` (String, needed) A short name in small letters that stays the same.
    - `name` (String, needed) What people read. At most 60 characters.
    - `order` (Number, needed) When it is asked for: steps with the same number are asked at the same time. From 1 to 10.
    - `approver_roles` (List of String, needed) The roles whose people may approve in this step. Possible: `owner`, `admin` and `editor`. At most 3.
    - `approvers` (List of String, needed) The ids of the people who may approve in this step besides. Such as `nexgile_member.x.user_id`. At most 50.
    - `required` (Number, needed) How many of them have to approve in this step. From 1 to 5.
  - `phases` (Object) Other people for single phases.
    - `requirements` (Object) Who approves the requirements.
      - `approver_roles` (List of String, needed) The roles whose people may approve. Possible: `owner`, `admin` and `editor`. At most 3.
      - `approvers` (List of String, needed) The ids of the people who may approve besides. Such as `nexgile_member.x.user_id`. At most 50.
      - `required` (Number, needed) How many of them have to approve. From 1 to 5.
      - `steps` (List of Object) Several approvals one after the other, in place of one. At most 10.
        - `id` (String, needed) A short name in small letters that stays the same.
        - `name` (String, needed) What people read. At most 60 characters.
        - `order` (Number, needed) When it is asked for: steps with the same number are asked at the same time. From 1 to 10.
        - `approver_roles` (List of String, needed) The roles whose people may approve in this step. Possible: `owner`, `admin` and `editor`. At most 3.
        - `approvers` (List of String, needed) The ids of the people who may approve in this step besides. Such as `nexgile_member.x.user_id`. At most 50.
        - `required` (Number, needed) How many of them have to approve in this step. From 1 to 5.
    - `bugfix` (Object) Who approves a repair.
      - `approver_roles` (List of String, needed) The roles whose people may approve. Possible: `owner`, `admin` and `editor`. At most 3.
      - `approvers` (List of String, needed) The ids of the people who may approve besides. Such as `nexgile_member.x.user_id`. At most 50.
      - `required` (Number, needed) How many of them have to approve. From 1 to 5.
      - `steps` (List of Object) Several approvals one after the other, in place of one. At most 10.
        - `id` (String, needed) A short name in small letters that stays the same.
        - `name` (String, needed) What people read. At most 60 characters.
        - `order` (Number, needed) When it is asked for: steps with the same number are asked at the same time. From 1 to 10.
        - `approver_roles` (List of String, needed) The roles whose people may approve in this step. Possible: `owner`, `admin` and `editor`. At most 3.
        - `approvers` (List of String, needed) The ids of the people who may approve in this step besides. Such as `nexgile_member.x.user_id`. At most 50.
        - `required` (Number, needed) How many of them have to approve in this step. From 1 to 5.
    - `design` (Object) Who approves the design.
      - `approver_roles` (List of String, needed) The roles whose people may approve. Possible: `owner`, `admin` and `editor`. At most 3.
      - `approvers` (List of String, needed) The ids of the people who may approve besides. Such as `nexgile_member.x.user_id`. At most 50.
      - `required` (Number, needed) How many of them have to approve. From 1 to 5.
      - `steps` (List of Object) Several approvals one after the other, in place of one. At most 10.
        - `id` (String, needed) A short name in small letters that stays the same.
        - `name` (String, needed) What people read. At most 60 characters.
        - `order` (Number, needed) When it is asked for: steps with the same number are asked at the same time. From 1 to 10.
        - `approver_roles` (List of String, needed) The roles whose people may approve in this step. Possible: `owner`, `admin` and `editor`. At most 3.
        - `approvers` (List of String, needed) The ids of the people who may approve in this step besides. Such as `nexgile_member.x.user_id`. At most 50.
        - `required` (Number, needed) How many of them have to approve in this step. From 1 to 5.
    - `tasks` (Object) Who approves the tasks.
      - `approver_roles` (List of String, needed) The roles whose people may approve. Possible: `owner`, `admin` and `editor`. At most 3.
      - `approvers` (List of String, needed) The ids of the people who may approve besides. Such as `nexgile_member.x.user_id`. At most 50.
      - `required` (Number, needed) How many of them have to approve. From 1 to 5.
      - `steps` (List of Object) Several approvals one after the other, in place of one. At most 10.
        - `id` (String, needed) A short name in small letters that stays the same.
        - `name` (String, needed) What people read. At most 60 characters.
        - `order` (Number, needed) When it is asked for: steps with the same number are asked at the same time. From 1 to 10.
        - `approver_roles` (List of String, needed) The roles whose people may approve in this step. Possible: `owner`, `admin` and `editor`. At most 3.
        - `approvers` (List of String, needed) The ids of the people who may approve in this step besides. Such as `nexgile_member.x.user_id`. At most 50.
        - `required` (Number, needed) How many of them have to approve in this step. From 1 to 5.
  - `allow_same_person` (Boolean) Whether one person may approve in several steps.
  - `earlier_approvals` (String) What becomes of earlier approvals when the document changes. One of `again_if_changed`, `withdraw` or `keep`.
  - `remind_after_days` (Number) After how many days the people of an open step are reminded, again and again. From 1 to 30.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_approval_template.x "<name>"
```
