---
page_title: "nexgile_security_sources Data Source - nexgile"
subcategory: "Rules"
description: |-
  Scanners whose findings are read. A key can be written and never read: all that there are.
---

# nexgile_security_sources (Data Source)

Scanners whose findings are read. A key can be written and never read: all that there are, by their names. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_security_sources" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
