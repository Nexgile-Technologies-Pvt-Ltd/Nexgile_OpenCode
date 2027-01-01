---
page_title: "nexgile_ai_policy Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Which models are allowed, which one is the default, and how agents may work, as it is now.
---

# nexgile_ai_policy (Data Source)

Which models are allowed, which one is the default, and how agents may work, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_ai_policy" "this" {}
```

## Schema

### Read-Only

- `allow_bypass_permissions` (Boolean) Whether an agent may work without asking for anything.
- `allow_look_back` (Boolean) Whether a chat can be looked back at: what it cost, what went well, and what to do better.
- `allow_workspace_connections` (Boolean) Whether members may add AI connections of their own in their workspaces.
- `allowed_mcp_servers` (List of String) The MCP servers that workspaces may start, by name, `url:` or `command:`; `*` stands for any letters. Empty: not limited. An empty list: none.
- `allowed_models` (List of String) The models that may be used; `*` stands for any letters. Empty: all.
- `default_connection_slug` (String) The short name of the connection that is used when a workspace has none.
- `default_permission_mode` (String) How much an agent asks when a session starts. Empty: as people choose.
- `details` (Any) What the platform says besides, and nobody can set.
- `id` (String) The id at the platform.
- `organization_id` (String) The id of the organisation.
