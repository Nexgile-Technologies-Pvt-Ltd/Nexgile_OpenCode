# The answers in a talk with the agent are spoken in the browser only, and nobody talks for longer than half an hour in a day.
resource "nexgile_talk" "this" {
  minutes_per_day = 30
  place = {
    kind = "browser"
  }
}
