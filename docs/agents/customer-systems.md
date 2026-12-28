# Systems for customers and tickets

This page says how an administrator connects each system for customers and tickets of the [ready connections](ready-connections.md), what a package can do there, and what the system does not say by itself. All of them were tried with [made-up copies](made-up-apps.md) only. The checks with real accounts are on the list in [#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960).

## What holds for all of them

- **An answer to the customer and a note for colleagues are two actions.** So one can need an approval while the other is free, and nobody can turn a note into an answer with a value in a field.
- **One case, once.** Each new record carries the number of its attempt. When an answer gets lost, the Runtime looks for this number and does not send it again. Where the system can tell, a change that was lost is found in the same way.
- **What somebody writes stays a value.** Quotes, wildcards and words such as `status:open` in a search field are looked for as they stand there. They are never a command.
- **The fields that your company has added** come in the field `more`, by their names. A package gets those that it names. One that the account may not see is missing, with a sentence about it in the record of the run, and is never empty. How a package names them: [fields that a company has added](ready-connections.md#fields-that-a-company-has-added).
- **A choice that does not exist** is refused before anything leaves, with the choices that do.
- **Nobody overwrites a colleague.** When an action follows a read, it can carry the version that was read. When somebody was faster, nothing is changed and the step says so.

## Zendesk

```yaml
desk:
  kind: app
  settings:
    app: zendesk
    sign_in: { program: { client_id: nexgile_agents } }    # or key, area, person
    fields: { site: acme }                                 # acme in acme.zendesk.com
  secret: { env: DESK_SECRET }
```

**Signing in.** Zendesk takes its API tokens away, and one of them can be any person of the account. So this connection knows only OAuth. In the Admin Center, open "Apps and integrations", "APIs", "OAuth clients", and make a confidential client.

| `sign_in` | The secret | Whose work it is |
| --- | --- | --- |
| `{ program: { client_id } }` | The secret of the client | The person who is written down at the client. Give the agents a person of their own |
| `{ area: { client_id } }`, `{ person: { client_id } }` | The secret of the client | Whoever agrees on the page of Zendesk: one administrator for the area, or each person |
| `key` | An access token that somebody made with this client | The person who made it |

**Its rights** are the scopes `tickets:read`, `tickets:write`, `users:read`, `macros:read`, `hc:read`, and `account_settings:read` for the list of fields. The connection asks for those that its actions need.

**What to know**

- The search needs a few minutes until it knows a new or changed ticket. To read a ticket that was just made, use its number.
- The first message of a ticket and every public answer go to the customer as a mail, when your Zendesk has the usual triggers. Whoever makes a ticket for colleagues writes `isNote: true`.
- **A macro** is not run by Zendesk itself: it says how the ticket would look, and the update writes that. "Use a macro for internal work" refuses a macro that writes to the customer, also when somebody has changed it since the package was tested. A macro that does something which nobody here knows, such as adding a follower, is refused whole.
- **Starts** ask the export of changed tickets, which only an administrator of Zendesk may read, ten times a minute at most. What has changed in the last minute comes with the next look. For events at once, make a webhook in the Admin Center with the events of tickets, write down the address that the Console shows, and give its signing secret to the connection.
- A deleted ticket can be brought back for 30 days, by an administrator on the page "Deleted tickets".
