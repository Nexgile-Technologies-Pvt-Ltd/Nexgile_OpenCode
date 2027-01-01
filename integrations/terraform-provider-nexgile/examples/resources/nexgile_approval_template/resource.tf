resource "nexgile_approval_template" "two_people" {
  name = "Two people"
  policy = {
    approver_roles               = ["owner", "admin"]
    approvers                    = []
    required                     = 2
    block_on_open_comments       = true
    block_on_pending_suggestions = true
  }
}
