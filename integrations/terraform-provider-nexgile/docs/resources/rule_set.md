---
page_title: "nexgile_rule_set Resource - nexgile"
subcategory: "Rules"
description: |-
  Sets of rules that differ from those of the organisation.
---

# nexgile_rule_set (Resource)

Sets of rules that differ from those of the organisation.

What the files leave out is what the platform takes then. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
resource "nexgile_rule_set" "careful" {
  name        = "Careful"
  description = "For everything that has to do with money"

  rules = {
    mode      = "ask"
    approvals = ["commands", "push"]
    network = {
      packages = true
      hosts    = ["api.example.com"]
    }
    sharing = "org"
  }
}
```

## Schema

### Required

- `name` (String) The name. At most 200 characters.
- `rules` (Object) What the set says. What is left out holds as in the organisation.
  - `models` (Object) Only these models.
    - `words` (List of String, needed) By the words `recommended` (standard), `strong` (thorough) and `quick` (fast). At most 3.
    - `names` (List of String, needed) By their names. At most 100.
  - `mode` (String) How far an agent may go without asking. One of `safe`, `ask`, `accept-edits`, `guarded` or `allow-all`.
  - `approvals` (List of String) What an agent always asks for. Possible: `commands`, `push`, `pull_request`, `sources` and `web`. At most 5.
  - `network` (Object) Only these hosts.
    - `packages` (Boolean, needed) Whether the usual places for packages can be reached.
    - `hosts` (List of String, needed) The hosts, such as `*.example.org`. At most 100.
  - `sources` (List of String) Only these sources and MCP servers. At most 100.
  - `skills` (List of String) Only these skills. At most 100.
  - `plugins` (List of String) Only these plugins, of those that the organisation allows. At most 100.
  - `given_plugins` (List of String) Plugins of the list that everybody has for whom the set holds. At most 100.
  - `secrets` (List of String) Only these variables, by name. At most 100.
  - `threads_at_once` (Number) How many threads work at once. From 0 to 1,000.
  - `threads_aday` (Number) How many threads start in a day. From 0 to 1,000.
  - `merge_when_ready` (Boolean) False: nobody switches on that a pull request of an agent merges when it is ready.
  - `sharing` (String) How far apps, files and chats may be shared. One of `nobody`, `workspace`, `people`, `org` or `public`.
  - `size` (String) The largest machine. One of `small`, `medium`, `large` or `gpu`.

### Optional

- `description` (String) What it is for, in a sentence. At most 1,000 characters. Left out: `""`.
- `ready` (String) The ready set from which it begins. One of `strict` or `trying`. Another one makes a new one and deletes the old one.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_rule_set.x "<name>"
```
