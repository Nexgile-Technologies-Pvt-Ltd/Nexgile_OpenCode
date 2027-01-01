# Speech is turned into text in the browser, and goes nowhere else.
resource "nexgile_dictation" "this" {
  place = {
    kind = "browser"
  }
}
