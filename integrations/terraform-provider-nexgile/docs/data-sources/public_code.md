---
page_title: "nexgile_public_code Data Source - nexgile"
subcategory: "Rules"
description: |-
  What happens when new code is like public code, by the kind of its licence, and whose code may be used, as it is now.
---

# nexgile_public_code (Data Source)

What happens when new code is like public code, by the kind of its licence, and whose code may be used, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_public_code" "this" {}
```

## Schema

### Read-Only

- `allowed` (Set of String) Projects whose code may be used, such as `acme/library`.
- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `is_on` (Boolean) Whether new code is compared with public code.
- `organization_id` (String) The id of the organisation.
- `rules` (Object) What happens, by the licence of the public code.
  - `permissive` (String) What happens when new code is like code under a permissive licence.
  - `weak` (String) What happens when new code is like code under a licence with weak copyleft.
  - `strong` (String) What happens when new code is like code under a licence with strong copyleft.
  - `unknown` (String) What happens when new code is like code under an unknown licence, or none.
- `waits_for_check` (Boolean) Whether a pull request waits when the comparison gives no answer.
