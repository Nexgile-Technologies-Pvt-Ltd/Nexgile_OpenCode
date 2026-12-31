---
page_title: "nexgile_security_source Resource - nexgile"
subcategory: "Rules"
description: |-
  Scanners whose findings are read. A key can be written and never read.
---

# nexgile_security_source (Resource)

Scanners whose findings are read. A key can be written and never read.

What the files leave out is what the platform takes then. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
resource "nexgile_security_source" "sonar" {
  kind    = "sonarqube"
  address = "https://sonar.example.com"
  key     = var.sonar_key
}
```

## Schema

### Required

- `kind` (String) Which scanner it is. One of `github`, `gitlab`, `sonarqube`, `snyk` or `pipeline`. Another one makes a new one and deletes the old one.

### Optional

- `account` (String) The organisation there. At most 200 characters. Another one makes a new one and deletes the old one.
- `address` (String) Its address, for one that has its own. At most 500 characters. Another one makes a new one and deletes the old one.
- `is_paused` (Boolean) Whether it is paused. Left out: `false`.
- `key` (String, sensitive) The key with which it is read. At most 4,096 characters. The state holds it; `key_wo` stands in no state.
- `key_wo` (String, write-only) As `key`, and it stands in no state and no plan. For Terraform and OpenTofu from 1.11 on. Raise `key_wo_version` to write it again.
- `key_wo_version` (Number) Any number. Another one writes `key_wo` again.
- `result` (String) What the results of a pipeline are called. At most 100 characters.
- `takes_new` (Boolean) Whether projects that appear there later are read too. Left out: `true`.
- `writes_back` (Boolean) Whether what is said here is written there, and the other way round. Left out: `false`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_security_source.x "<id>"
```
