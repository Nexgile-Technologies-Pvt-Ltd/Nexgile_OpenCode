---
page_title: "nexgile_personal_data Data Source - nexgile"
subcategory: "Rules"
description: |-
  What happens to personal data in files that are read, as it is now.
---

# nexgile_personal_data (Data Source)

What happens to personal data in files that are read, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_personal_data" "this" {}
```

## Schema

### Read-Only

- `address` (String) Postal addresses in a file that is read: ask a person, hide it, refuse the file, or let it be.
- `birth_date` (String) Dates of birth in a file that is read: ask a person, hide it, refuse the file, or let it be.
- `card` (String) Numbers of credit cards in a file that is read: ask a person, hide it, refuse the file, or let it be.
- `details` (Any) What the platform says besides, and nobody can set.
- `email` (String) Mail addresses in a file that is read: ask a person, hide it, refuse the file, or let it be.
- `iban` (String) Bank accounts in a file that is read: ask a person, hide it, refuse the file, or let it be.
- `id` (String) The id at the platform.
- `ip_address` (String) Network addresses in a file that is read: ask a person, hide it, refuse the file, or let it be.
- `national_id` (String) Numbers of identity cards in a file that is read: ask a person, hide it, refuse the file, or let it be.
- `organization_id` (String) The id of the organisation.
- `person_name` (String) Names in a file that is read: ask a person, hide it, refuse the file, or let it be.
- `phone` (String) Telephone numbers in a file that is read: ask a person, hide it, refuse the file, or let it be.
