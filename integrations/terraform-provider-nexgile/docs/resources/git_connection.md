---
page_title: "nexgile_git_connection Resource - nexgile"
subcategory: "Git"
description: |-
  Git servers that are connected with an access token or through a relay.
---

# nexgile_git_connection (Resource)

Git servers that are connected with an access token or through a relay. GitHub is connected by a person who installs the app there.

What the files leave out is what the platform takes then. The token needs the scope `settings_git:write`.

## Example Usage

```terraform
resource "nexgile_git_connection" "gitlab" {
  git_provider = "gitlab"
  base_url     = "https://gitlab.example.com"
  label        = "Our GitLab"

  access = {
    token = var.gitlab_token
  }
}
```

## Schema

### Required

- `base_url` (String) The address of the server. At most 2,048 characters. Another one makes a new one and deletes the old one.
- `git_provider` (String) What kind of Git server it is. One of `github`, `gitlab`, `generic`, `azure_devops` or `bitbucket`. Another one makes a new one and deletes the old one.
- `label` (String) What people read as its name. At most 80 characters. Another one makes a new one and deletes the old one.

### Optional

- `access` (Object, sensitive) What the platform signs in with. The state holds it; `access_wo` stands in no state.
  - `token` (String) An access token. At most 512 characters.
  - `username` (String) The name that belongs to the token, where the server asks for one. At most 100 characters.
  - `expires_at` (String) When the token ends, so that people are told before.
  - `sign_in` (Object) How it signs in at Azure DevOps.
    - `method` (String, needed) With a certificate, a client secret or a token. One of `certificate`, `client_secret` or `token`.
    - `tenant` (String) The tenant in Microsoft Entra. Only with `method` = `certificate` or `client_secret`, and needed there. At most 253 characters.
    - `client_id` (String) The id of the application there. Only with `method` = `certificate` or `client_secret`, and needed there.
    - `certificate` (String) The certificate, as PEM. Only with `method` = `certificate`, and needed there. At most 32,768 characters.
    - `private_key` (String) Its private key, as PEM. Only with `method` = `certificate`, and needed there. At most 32,768 characters.
    - `secret` (String) The client secret. Only with `method` = `client_secret`, and needed there. At most 2,048 characters.
    - `expires_at` (String) When it ends, so that people are told before. Only with `method` = `client_secret` or `token`.
    - `token` (String) The token. Only with `method` = `token`, and needed there. At most 512 characters.
- `access_wo` (Object, write-only) As `access`, and it stands in no state and no plan. For Terraform and OpenTofu from 1.11 on. Raise `access_wo_version` to write it again.
- `access_wo_version` (Number) Any number. Another one writes `access_wo` again.
- `clone_urls` (List of String) The addresses of the repositories, only of a server that cannot be asked which ones it has. At most 50.
- `through` (Object) The relay that reaches it, for a system inside a network. Another one makes a new one and deletes the old one.
  - `connection_id` (String, needed) The id of the relay.
  - `source` (String, needed) The word that the file of the relay has for the system. At most 100 characters.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `label` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_git_connection.x "<label>"
```
