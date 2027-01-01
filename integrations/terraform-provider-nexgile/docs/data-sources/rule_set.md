---
page_title: "nexgile_rule_set Data Source - nexgile"
subcategory: "Rules"
description: |-
  Sets of rules that differ from those of the organisation, as it is now.
---

# nexgile_rule_set (Data Source)

Sets of rules that differ from those of the organisation, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_rule_set" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `description` (String) What it is for, in a sentence.
- `details` (Any) What the platform says besides, and nobody can set.
- `ready` (String) The ready set from which it begins.
- `rules` (Object) What the set says. What is left out holds as in the organisation.
  - `models` (Object) Only these models.
    - `words` (List of String) By the words `recommended` (standard), `strong` (thorough) and `quick` (fast).
    - `names` (List of String) By their names.
  - `mode` (String) How far an agent may go without asking.
  - `approvals` (List of String) What an agent always asks for.
  - `network` (Object) Only these hosts.
    - `packages` (Boolean) Whether the usual places for packages can be reached.
    - `hosts` (List of String) The hosts, such as `*.example.org`.
  - `sources` (List of String) Only these sources and MCP servers.
  - `skills` (List of String) Only these skills.
  - `plugins` (List of String) Only these plugins, of those that the organisation allows.
  - `given_plugins` (List of String) Plugins of the list that everybody has for whom the set holds.
  - `secrets` (List of String) Only these variables, by name.
  - `threads_at_once` (Number) How many threads work at once.
  - `threads_aday` (Number) How many threads start in a day.
  - `merge_when_ready` (Boolean) False: nobody switches on that a pull request of an agent merges when it is ready.
  - `sharing` (String) How far apps, files and chats may be shared.
  - `size` (String) The largest machine.
