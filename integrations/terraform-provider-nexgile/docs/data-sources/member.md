---
page_title: "nexgile_member Data Source - nexgile"
subcategory: "People"
description: |-
  The role of each member, the end of their time, and who approves in Studio or reads the audit log, as it is now.
---

# nexgile_member (Data Source)

The role of each member, the end of their time, and who approves in Studio or reads the audit log, as it is now, whoever made it. The token needs the scope `settings_people:read`.

## Example Usage

```terraform
data "nexgile_member" "x" {
  email = "…"
}
```

## Schema

### Optional

- `email` (String) Which one it is, by its name. Give it or `id`.
- `id` (String) The id at the platform. Give it or `email`.

### Read-Only

- `auditor` (Boolean) Whether the person may read the audit log.
- `details` (Any) What the platform says besides, and nobody can set.
- `ends_on` (String) The last day of the person here, such as `2027-06-30`.
- `role` (String) The role in the organisation.
- `studio_approver` (Boolean) Whether the person approves in Studio.
- `user_id` (String) The id of the person, as `id` here, by the name that it has where the files keep the person.
