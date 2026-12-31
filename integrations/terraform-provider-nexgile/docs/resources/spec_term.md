---
page_title: "nexgile_spec_term Resource - nexgile"
subcategory: "Rules"
description: |-
  The words of the organisation: what they mean, and which ones not to use.
---

# nexgile_spec_term (Resource)

The words of the organisation: what they mean, and which ones not to use.

What the files leave out is what the platform takes then. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
resource "nexgile_spec_term" "customer" {
  term      = "customer"
  meaning   = "Whoever has bought something"
  avoid     = ["client", "buyer"]
  code_name = "Customer"
}
```

## Schema

### Required

- `term` (String) The word. At most 100 characters.

### Optional

- `allowed` (List of String) Other words that are fine for it. At most 20. Left out: `[]`.
- `avoid` (List of String) Words not to use for it. At most 20. Left out: `[]`.
- `code_name` (String) What the code calls it. At most 200 characters.
- `exceptions` (List of String) Phrases that hold a word of `avoid` and are right as they are. At most 20. Left out: `[]`.
- `language` (String) The language of the word. One of `en`, `de` or `fr`. Left out: `"en"`.
- `meaning` (String) What it means. At most 1,000 characters. Left out: `""`.
- `owner_user_id` (String) The id of the person who looks after it. Such as `nexgile_member.x.user_id`.
- `state` (String) Whether it is only proposed, or agreed. One of `proposed` or `agreed`. Left out: `"agreed"`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `term` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_spec_term.x "<term>"
```
