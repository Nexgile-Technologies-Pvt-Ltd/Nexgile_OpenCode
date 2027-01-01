---
page_title: "nexgile_quality_entry Data Source - nexgile"
subcategory: "Rules"
description: |-
  Which quality targets are offered, and in which words, as it is now.
---

# nexgile_quality_entry (Data Source)

Which quality targets are offered, and in which words, as it is now, whoever made it. The token needs the scope `settings_rules:read`.

## Example Usage

```terraform
data "nexgile_quality_entry" "x" {
  id = "…"
}
```

## Schema

### Required

- `id` (String) The id at the platform.

### Read-Only

- `details` (Any) What the platform says besides, and nobody can set.
- `entry` (Object) The words. Left out: the ones that come with the platform.
  - `topic` (String) What it is about.
  - `name` (Object) Its name, in the languages that you use.
    - `en` (String) In English.
    - `de` (String) In German.
    - `fr` (String) In French.
  - `systems` (List of String) For which kinds of system.
  - `question` (String) What a project is asked.
  - `sentence` (Object) The sentence of the target, in the languages that you use. `{id}` stands for a blank.
    - `en` (String) In English.
    - `de` (String) In German.
    - `fr` (String) In French.
  - `blanks` (List of Object) What is filled into the sentence.
    - `id` (String) The word that stands for it in the sentence.
    - `label` (String) What people read beside it.
    - `kind` (String) What it is.
    - `min` (Number) The least that makes sense.
    - `max` (Number) The most that makes sense.
    - `example` (String) An example, the same in every language.
    - `example_en` (String) An example, in English.
    - `example_de` (String) An example, in German.
    - `example_fr` (String) An example, in French.
  - `usual` (List of Object) What is usual, with its source.
    - `text` (String) What is usual, in a sentence.
    - `source` (Object) Who says so.
      - `title` (String) The title of the source.
      - `url` (String) Its address.
      - `read` (String) The day on which it was read, such as `2026-12-31`.
    - `systems` (List of String) For which kinds of system it is usual. Left out: for all of the entry.
  - `proof` (String) How one shows that the target is met.
- `is_hidden` (Boolean) Whether it is offered no more.
- `product_entry` (String) The entry that comes with the platform whose words these take the place of. Left out: one of your own.
