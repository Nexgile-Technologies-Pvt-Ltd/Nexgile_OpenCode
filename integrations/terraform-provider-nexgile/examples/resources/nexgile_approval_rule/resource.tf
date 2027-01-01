data "nexgile_repository" "shop" {
  full_name = "acme/shop-demo"
}

# Small changes of the documents are approved by themselves; first it only says which.
resource "nexgile_approval_rule" "documents" {
  repository_id = data.nexgile_repository.shop.id
  paths         = ["docs/**"]
  max_lines     = 50
  authors       = []
  checks        = []
  max_per_day   = 10
  state         = "watch"
}
