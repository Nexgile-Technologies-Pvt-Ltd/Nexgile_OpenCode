resource "nexgile_public_code" "this" {
  is_on = true
  rules = {
    permissive = "nothing"
    weak       = "note"
    strong     = "rewrite"
    unknown    = "rewrite"
  }
  allowed = ["acme-kit"]
}
