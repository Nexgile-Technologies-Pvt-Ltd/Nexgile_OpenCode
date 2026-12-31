---
page_title: "nexgile_data_connection Data Source - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Databases that can be asked, and for whom they are open, as it is now.
---

# nexgile_data_connection (Data Source)

Databases that can be asked, and for whom they are open, as it is now, whoever made it. The token needs the scope `settings_tools:read`.

## Example Usage

```terraform
data "nexgile_data_connection" "x" {
  name = "…"
}
```

## Schema

### Optional

- `id` (String) The id at the platform. Give it or `name`.
- `name` (String) Which one it is, by its name. Give it or `id`.

### Read-Only

- `about` (String) What is in it, for people and agents.
- `audience` (String) Whether everybody may ask it, or some people.
- `details` (Any) What the platform says besides, and nobody can set.
- `hidden` (List of Object) Columns that are not shown as they are.
  - `schema` (String) The schema. Left out: every one.
  - `table` (String) The table. Left out: every one.
  - `column` (String) The name of the column; `*` stands for any letters.
  - `shown` (String) What is shown of it.
- `is_paused` (Boolean) Whether it is paused.
- `limits` (Object) How much a question may read.
  - `seconds` (Number) How long one question may take.
  - `rows` (Number) How many rows one answer has at most.
  - `bytes` (Number) How many bytes one question may read.
  - `person_day_bytes` (Number) How many bytes the questions of one person may read in a day (UTC).
  - `asks_without_estimate` (Boolean) Whether a question is asked of which the database does not say how much it would read.
- `people` (Set of String) With `people`: their ids.
- `price` (Object) What the database costs, to show the price of a question.
  - `per_terabyte` (Number) US dollars for a terabyte that is read.
  - `per_hour` (Number) US dollars for an hour of work.
- `relay_system_id` (String) The id of the system behind a relay that reaches it.
- `seen` (Object) What of it can be asked.
  - `schemas` (List of String) Schemas with all their tables, also those that come later.
  - `tables` (List of Object) Single tables.
    - `schema` (String) The schema of the table.
    - `name` (String) The name of the table.
- `settings` (Any) Where it is, by the words of the system, such as `host`, `port` and `database`.
- `system` (String) Which database it is.
- `trusted_views` (List of Object) Views over hidden columns that somebody has looked at.
  - `schema` (String) The schema of the view.
  - `name` (String) The name of the view.
  - `mark` (String) What the platform said about it when somebody looked: another one when the view changes.
- `way` (String) How the platform signs in.
