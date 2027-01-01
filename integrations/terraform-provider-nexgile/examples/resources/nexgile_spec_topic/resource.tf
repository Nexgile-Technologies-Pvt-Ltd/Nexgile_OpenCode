resource "nexgile_spec_topic" "council" {
  name     = "Works council"
  question = "Does the works council agree?"
  examples = ["It agrees.", "It was asked."]
  systems  = ["internal_tool"]
  words    = ["council", "agreement"]
}
