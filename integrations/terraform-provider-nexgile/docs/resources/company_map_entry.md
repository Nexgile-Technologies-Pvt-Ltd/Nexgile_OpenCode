---
page_title: "nexgile_company_map_entry Resource - nexgile"
subcategory: "Company map"
description: |-
  The entries of the company map, as they stand in its files. What a token writes waits until a person approves it.
---

# nexgile_company_map_entry (Resource)

The entries of the company map, as they stand in its files. What a token writes waits until a person approves it. Only people approve an entry, and only a person takes out what counts.

What the files leave out is what the platform takes then. The token needs the scope `company_map:write`.

## Example Usage

```terraform
# What the file of an entry says. With a folder of files: yamldecode(file("ontology/words/gross-margin.yaml"))
resource "nexgile_company_map_entry" "gross_margin" {
  kind = "word"

  content = yamldecode(<<-YAML
    id: gross-margin
    title: Gross margin
    description: What is left of the turnover after the cost of the goods.
    source: { kind: person, ref: Finance }
    owner: role:head-of-finance
    valid: { from: 2026-01-01, until: null }
  YAML
  )
}

# The same without YAML.
resource "nexgile_company_map_entry" "backlog" {
  kind = "word"

  content = {
    id          = "backlog"
    title       = "Backlog"
    description = "Orders that are not delivered yet."
    also        = ["open orders"]
    source      = { kind = "person", ref = "Sales" }
    owner       = "role:head-of-sales"
    valid       = { from = "2026-01-01", until = null }
  }
}
```

## Schema

### Required

- `content` (Any) Everything that stands in the file of the entry, with its `id`: `yamldecode(file(…))` of a file that the map gave out.
- `kind` (String) What it is: a table (`object`), a number, a word and so on. One of `action`, `rule`, `number`, `example`, `link`, `read`, `object`, `thing`, `word` or `match`. Another one makes a new one and deletes the old one.

### Read-Only

- `id` (String) The id at the platform.

## Import

By its id. The command `write-files` writes the blocks for everything that is there.

```shell
terraform import nexgile_company_map_entry.x "<id>"
```
