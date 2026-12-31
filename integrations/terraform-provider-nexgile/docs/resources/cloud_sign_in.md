---
page_title: "nexgile_cloud_sign_in Resource - nexgile"
subcategory: "Secrets"
description: |-
  For the work of which repositories, or under which sets of rules, commands sign in to a cloud account without a saved key.
---

# nexgile_cloud_sign_in (Resource)

For the work of which repositories, or under which sets of rules, commands sign in to a cloud account without a saved key. The page also shows what to enter in the cloud, and tries it.

What the files leave out is what the platform takes then. The token needs the scope `settings_secrets:write`.

## Example Usage

```terraform
data "nexgile_repository" "shop" {
  full_name = "acme/shop-demo"
}

# Commands that work on the shop take a role at Amazon. No key is saved: the trust policy of the role names the subject.
resource "nexgile_cloud_sign_in" "amazon" {
  name = "Amazon, read only"
  settings = {
    cloud  = "aws"
    role   = "arn:aws:iam::123456789012:role/nexgile-readonly"
    region = "eu-central-1"
  }
  repository_ids = [data.nexgile_repository.shop.id]
}
```

## Schema

### Required

- `name` (String) The name. At most 60 characters.
- `settings` (Object) The cloud, and the names that it gave.
  - `cloud` (String, needed) Which cloud it is; the other fields belong to one cloud each. One of `aws`, `google`, `azure`, `vault` or `other`.
  - `role` (String) With `aws`: the ARN of the role. With `vault`: the name of the role. Only with `cloud` = `aws` or `vault`. Left out: `""`.
  - `region` (String) With `aws`: the region that commands use. Only with `cloud` = `aws`. Left out: `""`.
  - `provider` (String) With `google`: the full name of the provider. Only with `cloud` = `google`. Left out: `""`.
  - `account` (String) With `google`: the service account whose rights the work gets. Empty: the subject itself has the rights. Only with `cloud` = `google`. Left out: `""`.
  - `project` (String) With `google`: the project that commands use. Only with `cloud` = `google`. Left out: `""`.
  - `tenant` (String) With `azure`: the id of the tenant. Only with `cloud` = `azure`. Left out: `""`.
  - `client` (String) With `azure`: the client id of the application or the managed identity. Only with `cloud` = `azure`. Left out: `""`.
  - `subscription` (String) With `azure`: the subscription that commands use. Only with `cloud` = `azure`. Left out: `""`.
  - `address` (String) With `vault`: the address of Vault. Only with `cloud` = `vault`. Left out: `""`.
  - `mount` (String) With `vault`: the path of its sign-in method. Only with `cloud` = `vault`. At most 200 characters. Left out: `"jwt"`.
  - `namespace` (String) With `vault`: the namespace. Only with `cloud` = `vault`. Left out: `""`.

### Optional

- `audience` (String) For whom the token is. Empty: what the cloud usually wants. At most 600 characters. Left out: `""`.
- `minutes` (Number) How long a token lasts. From 5 to 60. Left out: `15`.
- `outside` (Boolean) Whether work that something outside started gets a token too. Left out: `false`.
- `repository_ids` (Set of String) The ids of the repositories whose work gets a token. Such as `data.nexgile_repository.x.id`. At most 200. Left out: `[]`.
- `rule_set_ids` (Set of String) The ids of the sets of rules; work for which one of them holds gets a token. Such as `nexgile_rule_set.x.id`. At most 200. Left out: `[]`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_cloud_sign_in.x "<name>"
```
