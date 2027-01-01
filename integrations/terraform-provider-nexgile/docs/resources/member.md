---
page_title: "nexgile_member Resource - nexgile"
subcategory: "People"
description: |-
  A person of the organisation.
---

# nexgile_member (Resource)

A person of the organisation. Whoever is not there yet is invited, and what the files say counts from the moment they accept: apply once more then.

An invitation that ended is made again with the next run. The token needs the scope `settings_people:write`.

## Example Usage

```terraform
# Whoever is not there yet is invited.
resource "nexgile_member" "tom" {
  email = "tom@acme.test"
  role  = "editor"
}

# For somebody who helps for a while.
resource "nexgile_member" "lena" {
  email      = "lena@acme.test"
  role       = "viewer"
  auditor    = true
  ends_on    = "2027-06-30"
  send_email = false
}
```

## Schema

### Required

- `email` (String) The address the person signs in with. Another one is another person, unless this one has changed theirs.
- `role` (String) `admin`, `editor` or `viewer`. A role of your own comes on top with `nexgile_role_holder`. `owner` only for somebody who is one: who owns the organisation is decided on the page.

### Optional

- `auditor` (Boolean) Whether the person may read the audit log. Left out: `false`.
- `ends_on` (String) The last day of the person here, such as `2027-06-30`, at most a year away. Left out: there is none.
- `keep_on_destroy` (Boolean) When this goes out of the files: `true` leaves the person in the organisation. Otherwise they leave it, or their invitation ends.
- `send_email` (Boolean) Whether the person gets an email with the invitation. With `false` you pass on the link of the page Members. Left out: `true`.
- `studio_approver` (Boolean) Whether the person approves in Studio. Left out: `false`.

### Read-Only

- `id` (String) The address in small letters.
- `status` (String) `member`, `invited`, or `ended` when `ends_on` is over.
- `user_id` (String) The id of the person, as groups, rules and budgets want it. Empty until the invitation is accepted.

## Import

By the address, or by the id of the person.

```shell
terraform import nexgile_member.x "mia@example.com"
```
