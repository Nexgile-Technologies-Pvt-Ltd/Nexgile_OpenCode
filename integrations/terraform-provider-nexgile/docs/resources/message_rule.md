---
page_title: "nexgile_message_rule Resource - nexgile"
subcategory: "Rules"
description: |-
  What is looked for in messages, files and results before they go to a model.
---

# nexgile_message_rule (Resource)

What is looked for in messages, files and results before they go to a model. The secret of a service of your own is shown once, to the person who makes a new one on the page.

What the files leave out is what the platform takes then. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
# A number of a customer is hidden before a message goes to a model.
resource "nexgile_message_rule" "customers" {
  name = "No customer numbers"
  what = {
    kind    = "pattern"
    pattern = "KD-[0-9]{6}"
  }
  then = "hide"
}

resource "nexgile_message_rule" "projects" {
  name = "No secret projects"
  what = {
    kind  = "words"
    words = ["Heron", "Project Blue"]
  }
  then = "refuse"
}
```

## Schema

### Required

- `name` (String) The name. At most 200 characters.
- `what` (Object) What is looked for.
  - `kind` (String, needed) Which kind of rule it is; the other fields belong to one kind each. One of `keys`, `personal`, `words`, `pattern`, `subject`, `files` or `service`.
  - `kinds` (List of String) With `personal`: which data of people. Only with `kind` = `personal`, and needed there. Possible: `name`, `birth_date`, `address`, `email`, `phone`, `iban`, `bank_code`, `card`, `national_id`, `us_ssn`, `tax_id`, `health_id`, `passport`, `driving_licence`, `number_plate`, `user_name`, `ip_address`, `mac_address`, `device_number` and `location`. At most 20.
  - `words` (List of String) With `words`: the words. Only with `kind` = `words`, and needed there. At most 500.
  - `pattern` (String) With `pattern`: a regular expression. Only with `kind` = `pattern`, and needed there. At most 1,000 characters.
  - `about` (String) With `subject`: what the text must not be about, in words. Only with `kind` = `subject`, and needed there. At most 1,000 characters.
  - `everywhere` (Boolean) With `subject` and `service`: whether results of tools and files are looked at too, and not messages alone. Only with `kind` = `subject` or `service`, and needed there.
  - `names` (List of String) With `files`: names of files; `*` stands for any letters. Only with `kind` = `files`, and needed there. At most 100.
  - `url` (String) With `service`: the address of your own service. Only with `kind` = `service`, and needed there. At most 2,000 characters.
  - `seconds` (Number) With `service`: how long it may take to answer. Only with `kind` = `service`, and needed there. From 1 to 30.
  - `away` (String) With `service`: what happens when it does not answer. Only with `kind` = `service`, and needed there. One of `go_on` or `stop`.

### Optional

- `on` (Boolean) Whether it is on. Left out: `true`.
- `set_id` (String) The id of the set of rules that it belongs to. Left out: it holds for the whole organisation. Such as `nexgile_rule_set.x.id`.
- `then` (String) What happens with a text in which something was found. Left out, with `service`: the service decides. One of `note`, `hide`, `ask` or `refuse`.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_message_rule.x "<name>"
```
