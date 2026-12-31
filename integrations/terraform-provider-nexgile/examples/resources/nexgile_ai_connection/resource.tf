resource "nexgile_ai_connection" "ours" {
  slug            = "our-models"
  name            = "Our models"
  preset_id       = "deepseek"
  provider_type   = "pi"
  models          = ["deepseek-chat"]
  default_model   = "deepseek-chat"
  api_key         = var.model_key
  workspace_scope = "all"
}
