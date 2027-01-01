---
page_title: "nexgile_addresses Resource - nexgile"
subcategory: "Network"
description: |-
  The network addresses from which the organisation can be reached.
---

# nexgile_addresses (Resource)

The network addresses from which the organisation can be reached.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_network:write` and `settings_protected:write`: the page asks people to sign in again for this.

## Example Usage

```terraform
# From where people and tokens may come. First it only watches: nobody is locked out by a mistake in the list.
resource "nexgile_addresses" "this" {
  mode = "watch"
  entries = [
    {
      range    = "192.0.2.0/24"
      name     = "Office in Zurich"
      for_whom = ["people", "tokens"]
    },
  ]
  ask = "The network team"
}
```

## Schema

### Optional

- `anywhere` (List of String) Who may come from anywhere nevertheless. Possible: `people`, `tokens` and `service_tokens`. At most 3.
- `ask` (String) Whom to ask when one is refused, in the words of the organisation. At most 300 characters.
- `entries` (List of Object) The addresses from which the organisation can be reached. At most 1,000.
  - `range` (String, needed) An address or a range, such as `192.0.2.0/24`. At most 64 characters.
  - `name` (String, needed) What it is, such as an office. At most 200 characters.
  - `for_whom` (List of String, needed) Who may come from one of these addresses alone. Possible: `people`, `tokens` and `service_tokens`. At most 3.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.
- `mode` (String) `off`, `watch`, which only writes down who would have been refused, or `on`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_addresses.x org
```
