resource "nexgile_knowledge_connection" "design" {
  kind = "figma"
  name = "Design"

  credential = {
    token = var.figma_token
  }
}
