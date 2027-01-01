---
page_title: "nexgile_knowledge_connection Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Document systems and trackers that are read. A key can be written and never read, as it is now.
---

# nexgile_knowledge_connection (Data Source)

Document systems and trackers that are read. A key can be written and never read, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_knowledge_connection" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `address` (String) Its address, for a system that has its own.
- `client_id` (String) The id of the application there.
- `credential_expires_at` (String) When the credential ends, so that people are told before.
- `details` (Any) What the platform says besides, and nobody can set.
- `is_paused` (Boolean) Whether it is paused.
- `kind` (String) Which system it is.
- `places` (Set of String) The libraries, spaces or projects that may be read. Empty: all that the credential reaches.
- `tenant` (String) The tenant of the organisation there.
- `through` (Object) The relay that reaches it, for a system inside a network.
  - `connection_id` (String) The id of the relay.
  - `source` (String) The word that the file of the relay has for the system.
- `tools` (Set of String) The tools that are on, of an MCP server.
