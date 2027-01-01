---
page_title: "nexgile_requirement_cases Resource - nexgile"
subcategory: "Rules"
description: |-
  Which cases every requirement is asked about.
---

# nexgile_requirement_cases (Resource)

Which cases every requirement is asked about.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
# Which questions are asked of each requirement. `null` is the list of the platform.
resource "nexgile_requirement_cases" "this" {
  cases = null
}
```

## Schema

### Optional

- `cases` (List of Object) The cases that every requirement is asked about. Empty: the ones that come with the platform. At most 60.
  - `id` (String, needed) A short name in small letters that stays the same.
  - `on` (Boolean, needed) Whether it is asked about.
  - `name` (String) What people read as its name. At most 200 characters.
  - `question` (String) The question. At most 500 characters.
  - `example` (String) An example of an answer. At most 1,000 characters.
  - `not_needed` (String) When it does not have to be answered. At most 500 characters.
- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `cases`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_requirement_cases.x org
```
