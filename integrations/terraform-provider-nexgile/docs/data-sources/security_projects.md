---
page_title: "nexgile_security_projects Data Source - nexgile"
subcategory: "Rules"
description: |-
  Which projects of a scanner are read, and which repository each one is: all that there are.
---

# nexgile_security_projects (Data Source)

Which projects of a scanner are read, and which repository each one is: all that there are, by their names. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_security_projects" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
