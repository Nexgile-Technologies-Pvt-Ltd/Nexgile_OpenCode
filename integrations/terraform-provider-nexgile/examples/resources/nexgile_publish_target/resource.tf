resource "nexgile_publish_target" "wiki" {
  kind    = "confluence_datacenter"
  name    = "The wiki"
  address = "https://confluence.example.com"
  place   = "https://confluence.example.com/display/SPECS"

  credential = {
    token = var.wiki_token
  }
}
