# Whoever is not there yet is invited.
resource "nexgile_member" "tom" {
  email = "tom@acme.test"
  role  = "editor"
}

# For somebody who helps for a while.
resource "nexgile_member" "lena" {
  email      = "lena@acme.test"
  role       = "viewer"
  auditor    = true
  ends_on    = "2027-06-30"
  send_email = false
}
