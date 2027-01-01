# A number of a customer is hidden before a message goes to a model.
resource "nexgile_message_rule" "customers" {
  name = "No customer numbers"
  what = {
    kind    = "pattern"
    pattern = "KD-[0-9]{6}"
  }
  then = "hide"
}

resource "nexgile_message_rule" "projects" {
  name = "No secret projects"
  what = {
    kind  = "words"
    words = ["Heron", "Project Blue"]
  }
  then = "refuse"
}
