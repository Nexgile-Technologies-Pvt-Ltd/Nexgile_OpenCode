resource "nexgile_review" "shop" {
  repository    = "acme/shop-demo"
  is_on         = true
  strictness    = "should"
  branches      = ["main"]
  authors_not   = ["renovate[bot]"]
  paths_not     = ["dist/**"]
  limit_day_usd = 20
}
