---
page_title: "nexgile_knowledge_connection Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Document systems and trackers that are read. A key can be written and never read.
---

# nexgile_knowledge_connection (Resource)

Document systems and trackers that are read. A key can be written and never read.

What the files leave out is what the platform takes then. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
resource "nexgile_knowledge_connection" "design" {
  kind = "figma"
  name = "Design"

  credential = {
    token = var.figma_token
  }
}
```

## Schema

### Required

- `kind` (String) Which system it is. One of `sharepoint`, `google_drive`, `confluence_cloud`, `confluence_datacenter`, `notion`, `relay`, `jira_cloud`, `jira_datacenter`, `azure_devops`, `github_issues`, `gitlab_issues`, `linear`, `figma`, `slack`, `teams`, `mcp`, `teams_meetings`, `zoom_meetings` or `google_meet`. Another one makes a new one and deletes the old one.
- `name` (String) The name. At most 100 characters.

### Optional

- `accept_excess_rights` (Boolean) That you read which rights of the credential are too much, and want it all the same.
- `address` (String) Its address, for a system that has its own. At most 2,000 characters. Another one makes a new one and deletes the old one.
- `client_id` (String) The id of the application there. At most 500 characters.
- `credential` (Object, sensitive) What the platform signs in with; which fields it needs depends on the system. Either `secret`, or `certificate` and `private_key`, or `service_account_key`, or `token` and `signing_secret`, or `token` (and `email` or `organisation_key`, if there is one), or `token` (and `header`, if there is one), or `open`, or `people`. The state holds it; `credential_wo` stands in no state.
  - `secret` (String) The secret of the application. At most 2,048 characters.
  - `certificate` (String) The certificate, as PEM. At most 32,768 characters.
  - `private_key` (String) Its private key, as PEM. At most 32,768 characters.
  - `service_account_key` (String) The key file of a service account, as JSON. At most 16,384 characters.
  - `token` (String) An access token. At most 2,048 characters.
  - `signing_secret` (String) The secret with which the system signs its messages.
  - `email` (String) The address that belongs to the token. At most 254 characters.
  - `organisation_key` (String) The key of the organisation there. At most 2,048 characters.
  - `header` (String) The name of the header that carries the token.
  - `open` (Boolean) The server asks for nothing.
  - `people` (Object) Each person signs in with their own account.
    - `client_id` (String) The id of the application with which people sign in.
    - `client_secret` (String) Its secret. At most 2,048 characters.
- `credential_expires_at` (String) When the credential ends, so that people are told before.
- `credential_wo` (Object, write-only) As `credential`, and it stands in no state and no plan. For Terraform and OpenTofu from 1.11 on. Raise `credential_wo_version` to write it again.
- `credential_wo_version` (Number) Any number. Another one writes `credential_wo` again.
- `is_paused` (Boolean) Whether it is paused. Left out: `false`.
- `places` (Set of String) The libraries, spaces or projects that may be read. Empty: all that the credential reaches. At most 50. Left out: `[]`.
- `tenant` (String) The tenant of the organisation there. At most 200 characters. Another one makes a new one and deletes the old one.
- `through` (Object) The relay that reaches it, for a system inside a network. Another one makes a new one and deletes the old one.
  - `connection_id` (String, needed) The id of the relay.
  - `source` (String, needed) The word that the file of the relay has for the system. At most 100 characters.
- `tools` (Set of String) The tools that are on, of an MCP server. At most 100. Left out: `[]`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_knowledge_connection.x "<name>"
```
