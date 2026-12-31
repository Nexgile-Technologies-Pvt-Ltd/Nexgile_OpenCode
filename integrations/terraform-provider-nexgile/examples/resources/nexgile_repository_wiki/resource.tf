resource "nexgile_repository_wiki" "shop" {
  repository  = "acme/shop-demo"
  is_on       = true
  pace        = "week"
  monthly_usd = 10
  audience    = "New colleagues"
  left_out    = ["vendor"]
}
