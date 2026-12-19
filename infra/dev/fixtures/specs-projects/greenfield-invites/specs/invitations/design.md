# Design Document: Invite teammates

## Overview

This design meets the requirements of this spec, Invite teammates (criteria 1.1 to 3.1): an Owner invites a teammate by
email, the teammate joins with the link, and a teammate who has not answered is reminded once. It does not change how
people sign in.

## Architecture

The web app calls two new routes of the workspace API. The API keeps each invitation in the `invitations` table and
hands its emails to the existing mail queue, which sends them.

## Components and Interfaces

- **Invitations API.** `POST /workspaces/:id/invitations` with an email address and a role stores an invitation and
  queues its email (meets 1.1); an address that belongs to a member answers 409 `already_member` (meets 1.2).
  `POST /invitations/accept` with the link's token adds the signed-in person with the invitation's role (meets 2.1),
  or answers 410 `invitation_expired` (meets 2.2).
- **Reminder sender.** Sends the one reminder of criterion 3.1.

Open question: does one job look every hour for invitations due a reminder, or is a reminder queued for each invitation when it is sent?

## Data Models

The table `invitations`:

| Field | Type | Notes |
|---|---|---|
| `id` | uuid | |
| `workspace_id` | uuid | |
| `email` | text | at most 254 characters |
| `role` | text | the role the teammate joins with |
| `invited_by` | uuid | the member who sent it |
| `token` | text | to decide: the token itself, or only its hash |
| `created_at`, `accepted_at`, `reminded_at` | timestamptz | |

## Error Handling

- The mail queue refuses an email: the invitation is kept, and the Owner sees "The invitation could not be sent. Try
  again."
- An address that belongs to a member: 409 `already_member`, and nothing is stored (meets 1.2).

## Testing Strategy

Integration tests of both routes for criteria 1.1 to 2.2, and of the reminder sender for 3.1 with the clock moved on
3 days.
