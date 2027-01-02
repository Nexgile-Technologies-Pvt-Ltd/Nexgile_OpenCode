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
