---
page_title: "nexgile_time_zone Resource - nexgile"
subcategory: "Organisation"
description: |-
  The time zone in which a day starts, also for budgets.
---

# nexgile_time_zone (Resource)

The time zone in which a day starts, also for budgets.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_general:write`.

## Example Usage

```terraform
resource "nexgile_time_zone" "this" {
  time_zone = "Europe/Zurich"
}
```

## Schema

### Optional

- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `time_zone`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `time_zone` (String) The time zone in which a day starts, such as `Europe/Zurich`. At most 64 characters.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_time_zone.x org
```
