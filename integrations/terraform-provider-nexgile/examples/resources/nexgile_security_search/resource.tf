# Each search of a repository has settings of its own: weaknesses, slow_places, unused_code, missing_tests and barriers.
resource "nexgile_security_search" "shop" {
  name            = "acme/shop-demo weaknesses"
  at_night        = true
  time_zone       = "Europe/Zurich"
  night_limit_usd = 9
}
