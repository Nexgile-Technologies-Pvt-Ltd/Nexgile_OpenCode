resource "nexgile_message_rules_for_all" "this" {
  contact    = "the data protection officer"
  exceptions = ["acme.test", "support@acme.test"]
}
