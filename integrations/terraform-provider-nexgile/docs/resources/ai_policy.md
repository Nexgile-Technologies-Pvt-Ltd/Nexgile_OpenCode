---
page_title: "nexgile_ai_policy Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Which models are allowed, which one is the default, and how agents may work.
---

# nexgile_ai_policy (Resource)

Which models are allowed, which one is the default, and how agents may work.

The platform has it from the start. The files change what they say and leave the rest as it is. When it goes out of the files it gets back what it had before. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
resource "nexgile_ai_policy" "this" {
  default_permission_mode  = "ask"
  allow_bypass_permissions = false
}
```

## Schema

### Optional

- `allow_bypass_permissions` (Boolean) Whether an agent may work without asking for anything.
- `allow_look_back` (Boolean) Whether a chat can be looked back at: what it cost, what went well, and what to do better.
- `allow_workspace_connections` (Boolean) Whether members may add AI connections of their own in their workspaces.
- `allowed_mcp_servers` (List of String) The MCP servers that workspaces may start, by name, `url:` or `command:`; `*` stands for any letters. Empty: not limited. An empty list: none. At most 100.
- `allowed_models` (List of String) The models that may be used; `*` stands for any letters. Empty: all. At most 100.
- `cleared` (Set of String) Arguments that are to be empty: to leave one out keeps what is there. Possible: `allowed_mcp_servers`, `allowed_models`, `default_connection_slug` and `default_permission_mode`.
- `default_connection_slug` (String) The short name of the connection that is used when a workspace has none.
- `default_permission_mode` (String) How much an agent asks when a session starts. Empty: as people choose. One of `safe`, `ask`, `accept-edits`, `guarded` or `allow-all`.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the setting as it is then. Otherwise it gets back what it had before the files.

### Read-Only

- `id` (String) The id at the platform.

## Import

By `org`. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_ai_policy.x org
```
