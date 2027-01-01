resource "nexgile_guests" "this" {
  enabled         = true
  allowed_domains = ["partner.example.com"]
  review_months   = 6
}
