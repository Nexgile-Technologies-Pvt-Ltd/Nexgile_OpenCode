# From where people and tokens may come. First it only watches: nobody is locked out by a mistake in the list.
resource "nexgile_addresses" "this" {
  mode = "watch"
  entries = [
    {
      range    = "192.0.2.0/24"
      name     = "Office in Zurich"
      for_whom = ["people", "tokens"]
    },
  ]
  ask = "The network team"
}
