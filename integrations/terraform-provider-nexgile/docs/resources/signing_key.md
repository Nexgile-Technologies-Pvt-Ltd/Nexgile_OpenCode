---
page_title: "nexgile_signing_key Resource - nexgile"
subcategory: "Git"
description: |-
  The key that signs commits of agents, and the one that takes its place.
---

# nexgile_signing_key (Resource)

The key that signs commits of agents, and the one that takes its place. A person enters its public half at the Git server and tries it from the page.

What the files leave out is what the platform takes then. The token needs the scope `settings_git:write`.

## Example Usage

```terraform
# The platform makes the key. Its public half is in the data source of the same name, under `about`.
resource "nexgile_signing_key" "agents" {
  account = {
    name  = "Acme agents"
    email = "agents@acme.test"
  }
}
```

## Schema

### Required

- `account` (Object) The account at the Git server that the commits belong to.
  - `name` (String, needed) Its name. At most 200 characters.
  - `email` (String, needed) Its address, as the Git server knows it. At most 254 characters.

### Optional

- `changes_at` (String) When it takes the place of the key that signs now. Left out: at once. Another one makes a new one and deletes the old one.
- `private_key` (String, sensitive) A key of your own. Left out: the platform makes one. At most 20,000 characters. Another one makes a new one and deletes the old one. The state holds it; `private_key_wo` stands in no state.
- `private_key_wo` (String, write-only) As `private_key`, and it stands in no state and no plan. For Terraform and OpenTofu from 1.11 on. Raise `private_key_wo_version` to write it again.
- `private_key_wo_version` (Number) Any number. Another one writes `private_key_wo` again.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `fingerprint` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_signing_key.x "<fingerprint>"
```
