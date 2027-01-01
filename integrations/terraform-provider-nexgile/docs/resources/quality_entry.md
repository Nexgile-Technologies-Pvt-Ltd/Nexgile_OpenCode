---
page_title: "nexgile_quality_entry Resource - nexgile"
subcategory: "Rules"
description: |-
  Which quality targets are offered, and in which words.
---

# nexgile_quality_entry (Resource)

Which quality targets are offered, and in which words.

What the files leave out is what the platform takes then. The token needs the scope `settings_rules:write`.

## Example Usage

```terraform
# An entry of the platform's list that the organisation does not use.
resource "nexgile_quality_entry" "no_answer_time" {
  product_entry = "answer-time"
  is_hidden     = true
}
```

## Schema

### Optional

- `entry` (Object) The words. Left out: the ones that come with the platform.
  - `topic` (String, needed) What it is about. One of `answer_time`, `load`, `growth`, `availability`, `recovery`, `correctness`, `ai_answers`, `security`, `privacy`, `keeping`, `usability`, `accessibility`, `languages`, `devices`, `exchange`, `safety`, `support`, `operation`, `maintenance` or `cost`.
  - `name` (Object, needed) Its name, in the languages that you use.
    - `en` (String) In English. At most 80 characters.
    - `de` (String) In German. At most 80 characters.
    - `fr` (String) In French. At most 80 characters.
  - `systems` (List of String, needed) For which kinds of system. Possible: `web_shop`, `internal_tool`, `api`, `batch`, `mobile_app`, `data_platform` and `machine_control`. At most 7.
  - `question` (String, needed) What a project is asked. At most 300 characters.
  - `sentence` (Object, needed) The sentence of the target, in the languages that you use. `{id}` stands for a blank.
    - `en` (String) In English. At most 500 characters.
    - `de` (String) In German. At most 500 characters.
    - `fr` (String) In French. At most 500 characters.
  - `blanks` (List of Object, needed) What is filled into the sentence. At most 8.
    - `id` (String, needed) The word that stands for it in the sentence.
    - `label` (String, needed) What people read beside it. At most 80 characters.
    - `kind` (String, needed) What it is. One of `number`, `time` or `text`.
    - `min` (Number) The least that makes sense. From 0 to 1,000,000,000,000.
    - `max` (Number) The most that makes sense. From 0 to 1,000,000,000,000.
    - `example` (String) An example, the same in every language. At most 120 characters.
    - `example_en` (String) An example, in English. At most 120 characters.
    - `example_de` (String) An example, in German. At most 120 characters.
    - `example_fr` (String) An example, in French. At most 120 characters.
  - `usual` (List of Object, needed) What is usual, with its source. At most 5.
    - `text` (String, needed) What is usual, in a sentence. At most 300 characters.
    - `source` (Object, needed) Who says so.
      - `title` (String, needed) The title of the source. At most 200 characters.
      - `url` (String, needed) Its address. At most 500 characters.
      - `read` (String, needed) The day on which it was read, such as `2026-12-31`.
    - `systems` (List of String) For which kinds of system it is usual. Left out: for all of the entry. Possible: `web_shop`, `internal_tool`, `api`, `batch`, `mobile_app`, `data_platform` and `machine_control`. At most 7.
  - `proof` (String, needed) How one shows that the target is met. At most 500 characters.
- `is_hidden` (Boolean) Whether it is offered no more. Left out: `false`.
- `product_entry` (String) The entry that comes with the platform whose words these take the place of. Left out: one of your own. Another one makes a new one and deletes the old one.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_quality_entry.x "<id>"
```
