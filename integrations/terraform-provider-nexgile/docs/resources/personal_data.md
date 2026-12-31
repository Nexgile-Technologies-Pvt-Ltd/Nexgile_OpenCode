---
page_title: "nexgile_personal_data Resource - nexgile"
subcategory: "Rules"
description: |-
  What happens to personal data in files that are read.
---

# nexgile_personal_data (Resource)

What happens to personal data in files that are read.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
resource "nexgile_personal_data" "this" {
  iban        = "refuse"
  card        = "refuse"
  person_name = "ask"
}
```

## Schema

### Optional

- `address` (String) Postal addresses in a file that is read: ask a person, hide it, refuse the file, or let it be. One of `ask`, `mask`, `refuse` or `allow`.
- `birth_date` (String) Dates of birth in a file that is read: ask a person, hide it, refuse the file, or let it be. One of `ask`, `mask`, `refuse` or `allow`.
- `card` (String) Numbers of credit cards in a file that is read: ask a person, hide it, refuse the file, or let it be. One of `ask`, `mask`, `refuse` or `allow`.
- `email` (String) Mail addresses in a file that is read: ask a person, hide it, refuse the file, or let it be. One of `ask`, `mask`, `refuse` or `allow`.
- `iban` (String) Bank accounts in a file that is read: ask a person, hide it, refuse the file, or let it be. One of `ask`, `mask`, `refuse` or `allow`.
- `ip_address` (String) Network addresses in a file that is read: ask a person, hide it, refuse the file, or let it be. One of `ask`, `mask`, `refuse` or `allow`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `national_id` (String) Numbers of identity cards in a file that is read: ask a person, hide it, refuse the file, or let it be. One of `ask`, `mask`, `refuse` or `allow`.
- `person_name` (String) Names in a file that is read: ask a person, hide it, refuse the file, or let it be. One of `ask`, `mask`, `refuse` or `allow`.
- `phone` (String) Telephone numbers in a file that is read: ask a person, hide it, refuse the file, or let it be. One of `ask`, `mask`, `refuse` or `allow`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_personal_data.x org
```
