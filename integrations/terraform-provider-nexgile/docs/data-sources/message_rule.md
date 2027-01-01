---
page_title: "nexgile_message_rule Data Source - nexgile"
subcategory: "Rules"
description: |-
  What is looked for in messages, files and results before they go to a model, as it is now.
---

# nexgile_message_rule (Data Source)

What is looked for in messages, files and results before they go to a model, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_message_rule" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `on` (Boolean) Whether it is on.
- `set_id` (String) The id of the set of rules that it belongs to. Left out: it holds for the whole organisation.
- `then` (String) What happens with a text in which something was found. Left out, with `service`: the service decides.
- `what` (Object) What is looked for.
  - `kind` (String) Which kind of rule it is; the other fields belong to one kind each.
  - `kinds` (List of String) With `personal`: which data of people.
  - `words` (List of String) With `words`: the words.
  - `pattern` (String) With `pattern`: a regular expression.
  - `about` (String) With `subject`: what the text must not be about, in words.
  - `everywhere` (Boolean) With `subject` and `service`: whether results of tools and files are looked at too, and not messages alone.
  - `names` (List of String) With `files`: names of files; `*` stands for any letters.
  - `url` (String) With `service`: the address of your own service.
  - `seconds` (Number) With `service`: how long it may take to answer.
  - `away` (String) With `service`: what happens when it does not answer.
