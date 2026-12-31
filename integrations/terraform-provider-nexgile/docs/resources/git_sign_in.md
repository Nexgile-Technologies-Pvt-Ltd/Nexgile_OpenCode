---
page_title: "nexgile_git_sign_in Resource - nexgile"
subcategory: "Git"
description: |-
  The apps with which people sign in to a Git server of their own.
---

# nexgile_git_sign_in (Resource)

The apps with which people sign in to a Git server of their own.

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

# The application of the server with which each person signs in there.
resource "nexgile_git_sign_in" "gitlab" {
  base_url      = nexgile_git_connection.gitlab.base_url
  client_id     = "an-application"
  client_secret = var.gitlab_client_secret
}
```

## Schema

### Required

- `base_url` (String) The address of the Git server. At most 500 characters. Another one makes a new one and deletes the old one.
- `client_id` (String) The id of the application at the server. At most 300 characters.

### Optional

- `client_secret` (String, sensitive) The secret of the application. At most 1,000 characters. The state holds it; `client_secret_wo` stands in no state.
- `client_secret_wo` (String, write-only) As `client_secret`, and it stands in no state and no plan. For Terraform and OpenTofu from 1.11 on. Raise `client_secret_wo_version` to write it again.
- `client_secret_wo_version` (Number) Any number. Another one writes `client_secret_wo` again.
- `tenant` (String) The tenant in Microsoft Entra, for Azure DevOps. At most 253 characters.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `base_url` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_git_sign_in.x "<base_url>"
```
