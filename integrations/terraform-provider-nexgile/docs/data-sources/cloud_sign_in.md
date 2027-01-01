---
page_title: "nexgile_cloud_sign_in Data Source - nexgile"
subcategory: "Secrets"
description: |-
  For the work of which repositories, or under which sets of rules, commands sign in to a cloud account without a saved key, as it is now.
---

# nexgile_cloud_sign_in (Data Source)

For the work of which repositories, or under which sets of rules, commands sign in to a cloud account without a saved key, as it is now, whoever made it. The token needs the scope `settings_secrets:read`.

## Example Usage

```terraform
data "nexgile_cloud_sign_in" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `audience` (String) For whom the token is. Empty: what the cloud usually wants.
- `details` (Any) What the platform says besides, and nobody can set.
- `minutes` (Number) How long a token lasts.
- `outside` (Boolean) Whether work that something outside started gets a token too.
- `repository_ids` (Set of String) The ids of the repositories whose work gets a token.
- `rule_set_ids` (Set of String) The ids of the sets of rules; work for which one of them holds gets a token.
- `settings` (Object) The cloud, and the names that it gave.
  - `cloud` (String) Which cloud it is; the other fields belong to one cloud each.
  - `role` (String) With `aws`: the ARN of the role. With `vault`: the name of the role.
  - `region` (String) With `aws`: the region that commands use.
  - `provider` (String) With `google`: the full name of the provider.
  - `account` (String) With `google`: the service account whose rights the work gets. Empty: the subject itself has the rights.
  - `project` (String) With `google`: the project that commands use.
  - `tenant` (String) With `azure`: the id of the tenant.
  - `client` (String) With `azure`: the client id of the application or the managed identity.
  - `subscription` (String) With `azure`: the subscription that commands use.
  - `address` (String) With `vault`: the address of Vault.
  - `mount` (String) With `vault`: the path of its sign-in method.
  - `namespace` (String) With `vault`: the namespace.
