---
page_title: "nexgile_publish_target Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Places outside where specifications are published.
---

# nexgile_publish_target (Resource)

Places outside where specifications are published. Only its credential changes: for another place delete it and make another one.

What the files leave out is what the platform takes then. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
resource "nexgile_publish_target" "wiki" {
  kind    = "confluence_datacenter"
  name    = "The wiki"
  address = "https://confluence.example.com"
  place   = "https://confluence.example.com/display/SPECS"

  credential = {
    token = var.wiki_token
  }
}
```

## Schema

### Required

- `kind` (String) Which system it is. One of `confluence_cloud`, `confluence_datacenter` or `sharepoint`. Another one makes a new one and deletes the old one.
- `name` (String) What people read as its name. At most 200 characters. Another one makes a new one and deletes the old one.

### Optional

- `address` (String) Its address. At most 2,000 characters. Another one makes a new one and deletes the old one.
- `client_id` (String) The id of the application there. At most 500 characters.
- `credential` (Object, sensitive) What the platform signs in with. Either `secret`, or `certificate` and `private_key`, or `token` (and `email`, if there is one). The state holds it; `credential_wo` stands in no state.
  - `secret` (String) The secret of the application. At most 2,048 characters.
  - `certificate` (String) The certificate, as PEM. At most 32,768 characters.
  - `private_key` (String) Its private key, as PEM. At most 32,768 characters.
  - `token` (String) An access token. At most 2,048 characters.
  - `email` (String) The address that belongs to the token. At most 254 characters.
- `credential_expires_at` (String) When the credential ends, so that people are told before.
- `credential_wo` (Object, write-only) As `credential`, and it stands in no state and no plan. For Terraform and OpenTofu from 1.11 on. Raise `credential_wo_version` to write it again.
- `credential_wo_version` (Number) Any number. Another one writes `credential_wo` again.
- `place` (String) The space or the folder, by its address there. At most 4,000 characters. Another one makes a new one and deletes the old one.
- `tenant` (String) The tenant of the organisation there. At most 200 characters. Another one makes a new one and deletes the old one.
- `through` (Object) The relay that reaches it, for a system inside a network. Another one makes a new one and deletes the old one.
  - `connection_id` (String, needed) The id of the relay.
  - `source` (String, needed) The word that the file of the relay has for the system. At most 100 characters.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_publish_target.x "<name>"
```
