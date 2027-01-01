---
page_title: "nexgile_data_connection Resource - nexgile"
subcategory: "AI, sources and systems"
description: |-
  Databases that can be asked, and for whom they are open.
---

# nexgile_data_connection (Resource)

Databases that can be asked, and for whom they are open.

What the files leave out is what the platform takes then. The token needs the scope `settings_tools:write`.

## Example Usage

```terraform
data "nexgile_member" "mia" {
  email = "mia@acme.test"
}

resource "nexgile_data_connection" "sales" {
  name   = "Sales"
  about  = "The orders of the shop"
  system = "postgresql"
  way    = "password"

  settings = {
    host     = "db.example.com"
    database = "sales"
    user     = "reader"
  }
  secret = {
    password = var.sales_password
  }

  audience = "people"
  people   = [data.nexgile_member.mia.id]
}
```

## Schema

### Required

- `name` (String) What people read as its name.
- `settings` (Any) Where it is, by the words of the system, such as `host`, `port` and `database`.
- `system` (String) Which database it is. One of `snowflake`, `bigquery`, `databricks`, `redshift`, `postgresql`, `sqlserver`, `salesforce`, `sap`, `servicenow` or `dynamics`. Another one makes a new one and deletes the old one.
- `way` (String) How the platform signs in. One of `password`, `key_pair`, `key`, `oauth`, `access_key` or `certificate`.

### Optional

- `about` (String) What is in it, for people and agents. Left out: `""`.
- `audience` (String) Whether everybody may ask it, or some people. One of `everyone` or `people`. Left out: `"people"`.
- `hidden` (List of Object) Columns that are not shown as they are. At most 500. Left out: `[]`.
  - `schema` (String) The schema. Left out: every one. At most 300 characters.
  - `table` (String) The table. Left out: every one. At most 300 characters.
  - `column` (String, needed) The name of the column; `*` stands for any letters. At most 300 characters.
  - `shown` (String, needed) What is shown of it. One of `nothing`, `whether`, `last_four`, `behind_at` or `all`.
- `is_paused` (Boolean) Whether it is paused. Left out: `false`.
- `limits` (Object) How much a question may read.
  - `seconds` (Number, needed) How long one question may take. From 5 to 60.
  - `rows` (Number, needed) How many rows one answer has at most. From 1 to 10,000.
  - `bytes` (Number, needed) How many bytes one question may read. From 1,000,000 to 100,000,000,000,000.
  - `person_day_bytes` (Number, needed) How many bytes the questions of one person may read in a day (UTC). From 1,000,000 to 100,000,000,000,000.
  - `asks_without_estimate` (Boolean, needed) Whether a question is asked of which the database does not say how much it would read.
- `people` (Set of String) With `people`: their ids. Such as `nexgile_member.x.user_id`. At most 500. Left out: `[]`.
- `price` (Object) What the database costs, to show the price of a question.
  - `per_terabyte` (Number) US dollars for a terabyte that is read. From 0 to 10,000.
  - `per_hour` (Number) US dollars for an hour of work. From 0 to 10,000.
- `relay_system_id` (String) The id of the system behind a relay that reaches it. Such as `nexgile_network_system.x.id`.
- `secret` (Map of String, sensitive) What the platform signs in with, by the words of the way, such as `password`. The state holds it; `secret_wo` stands in no state.
- `secret_wo` (Map of String, write-only) As `secret`, and it stands in no state and no plan. For Terraform and OpenTofu from 1.11 on. Raise `secret_wo_version` to write it again.
- `secret_wo_version` (Number) Any number. Another one writes `secret_wo` again.
- `seen` (Object) What of it can be asked.
  - `schemas` (List of String, needed) Schemas with all their tables, also those that come later. At most 500.
  - `tables` (List of Object, needed) Single tables. At most 2,000.
    - `schema` (String, needed) The schema of the table. At most 300 characters.
    - `name` (String, needed) The name of the table. At most 300 characters.
- `trusted_views` (List of Object) Views over hidden columns that somebody has looked at. At most 2,000. Left out: `[]`.
  - `schema` (String, needed) The schema of the view. At most 300 characters.
  - `name` (String, needed) The name of the view. At most 300 characters.
  - `mark` (String, needed) What the platform said about it when somebody looked: another one when the view changes.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its `name` or its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_data_connection.x "<name>"
```
