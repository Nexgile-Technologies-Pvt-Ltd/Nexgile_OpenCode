---
page_title: "nexgile_security_searches Data Source - nexgile"
subcategory: "Rules"
description: |-
  How often a repository is searched for weaknesses, slow places, code that nobody uses, missing tests and barriers: all that there are.
---

# nexgile_security_searches (Data Source)

How often a repository is searched for weaknesses, slow places, code that nobody uses, missing tests and barriers: all that there are, by their names. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_security_searches" "all" {}
```

## Schema

### Read-Only

- `all` (List of String) The ids of all of them.
- `ids` (Map of String) The id of each, by its `name`. A name that several have is left out.
