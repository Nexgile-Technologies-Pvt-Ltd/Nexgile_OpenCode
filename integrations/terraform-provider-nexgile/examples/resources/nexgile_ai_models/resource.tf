resource "nexgile_ai_connection" "ours" {
  slug            = "our-models"
  name            = "Our models"
  preset_id       = "deepseek"
  provider_type   = "pi"
  models          = ["deepseek-chat", "deepseek-reasoner"]
  default_model   = "deepseek-chat"
  api_key         = var.model_key
  workspace_scope = "all"
}

# Which model stands behind the three words that people choose from.
resource "nexgile_ai_models" "this" {
  models = {
    recommended = { connection = nexgile_ai_connection.ours.slug, model = "deepseek-chat" }
    strong      = { connection = nexgile_ai_connection.ours.slug, model = "deepseek-reasoner" }
    quick       = { connection = nexgile_ai_connection.ours.slug, model = "deepseek-chat" }
  }
}
