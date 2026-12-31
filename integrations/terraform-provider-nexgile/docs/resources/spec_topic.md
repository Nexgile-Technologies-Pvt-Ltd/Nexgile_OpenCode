---
page_title: "nexgile_spec_topic Resource - nexgile"
subcategory: "Rules"
description: |-
  What else every project is asked about.
---

# nexgile_spec_topic (Resource)

What else every project is asked about.

What the files leave out is what the platform takes then. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
resource "nexgile_spec_topic" "council" {
  name     = "Works council"
  question = "Does the works council agree?"
  examples = ["It agrees.", "It was asked."]
  systems  = ["internal_tool"]
  words    = ["council", "agreement"]
}
```

## Schema

### Required

- `examples` (List of String) Examples of an answer. At most 2.
- `name` (String) What people read as its name. At most 80 characters.
- `question` (String) What every project is asked. At most 300 characters.
- `systems` (Set of String) For which kinds of system. Empty: for all. Possible: `web_shop`, `internal_tool`, `api`, `batch`, `mobile_app`, `data_platform` and `machine_control`. At most 7.
- `words` (List of String) Words by which one sees that a text speaks of it. At most 20.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_spec_topic.x "<name>"
```
