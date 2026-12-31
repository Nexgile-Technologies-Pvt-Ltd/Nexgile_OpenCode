resource "nexgile_spec_term" "customer" {
  term      = "customer"
  meaning   = "Whoever has bought something"
  avoid     = ["client", "buyer"]
  code_name = "Customer"
}
