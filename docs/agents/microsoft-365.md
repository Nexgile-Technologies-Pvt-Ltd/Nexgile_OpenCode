# Microsoft 365

This page says how an administrator connects Outlook with its mails and calendars, what the actions of agents and workflows do there, which right each of them needs, and what one has to know about Microsoft before. It is one [ready connection](ready-connections.md), `microsoft-365`, so what holds for all of them stands there: choosing an action in Studio, the pages in the Console, the test, and what happens after a lost answer.

Its description lies in `packages/agent-connectors/apps/microsoft-365`, its functions in `packages/agent-connectors/src/run/microsoft`. It was tried with the [made-up Microsoft](made-up-apps.md#microsoft-365-sign-in-and-microsoft-graph) and not yet with a real account.

Documents that people search with their own rights are another connection, [`sharepoint`](sharepoint.md). It only reads.

## Whose account

| | Each person their own | A program for a list of mailboxes |
| --- | --- | --- |
| In the settings | `sign_in: { person: … }` | `sign_in: { program: { client_id, acts_for: […] } }`, or `certificate` in place of `program` |
| Who agrees | Each person, once, at Microsoft | An administrator of Microsoft Entra ID, once for all |
| What for | An agent that works with the mails of whoever talks with it | A mailbox that belongs to the work, such as `invoices@example.com`. No person is there to sign in |
| When a person leaves | Their access ends with their account | The name leaves the list |

`sign_in: { area: … }`, one account to which an administrator of the area agrees, works too. Microsoft ends its access when its password changes, so a program is better for work that goes on by itself.

A company can have both, as two connections with two names.

### Each person signs in

In the [Microsoft Entra admin center](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade), under **App registrations**:

1. Register an app with **Accounts in this organizational directory only**. Its redirect address is of the kind **Web**: `https://<address of the Runtime>/connect/callback`.
2. Under **API permissions**, add the **delegated permissions** of Microsoft Graph that the page **Accounts** lists. Where your company does not let people agree by themselves, choose **Grant admin consent**. Some rights always need it: the list below names them, and the page **Actions** of the system says it beside them. Without it Microsoft sends the person back, and their account is not connected.
3. Under **Certificates & secrets**, make a client secret. It ends after at most 24 months. The Runtime [says so 14 days before](connections.md#when-it-ends) when you give its last day.

```yaml
areas:
  support:
    features: [connections]
    connections:
      office:
        kind: app
        settings:
          app: microsoft-365
          sign_in: { person: { client_id: 0f1e2d3c-4b5a-4968-8776-655443322110 } }
          fields: { tenant: acme.onmicrosoft.com }
          actions: [find-mails, read-mail, draft-mail, send-mail]
          only: { send-mail: { to: [example.com], cc: [example.com], bcc: [example.com] } }
        secret: { env: MICROSOFT_SECRET }
```

**A shared mailbox beside the own one.** `person: { client_id: …, acts_for: [invoices@example.com] }` lets the actions name it in `mailbox`. The person needs the access in Exchange too: **Read and manage** to read and to draft, **Send as** or **Send on behalf** to send. Microsoft refuses whoever does not have it, also when they agreed to the right.

### A program

1. Register an app as above. It needs no redirect address.
2. Under **API permissions**, add the **application permissions** that the page **Accounts** lists, and choose **Grant admin consent**.
3. Hold it to its mailboxes in Exchange Online, as the next paragraph says.
4. Make a client secret, or better a certificate: `sign_in: { certificate: { client_id: …, acts_for: […] } }`. The secret of the connection is then the private key and the certificate, both as PEM, one below the other.

```yaml
      invoices:
        kind: app
        settings:
          app: microsoft-365
          sign_in: { program: { client_id: 0f1e2d3c-4b5a-4968-8776-655443322110, acts_for: [invoices@example.com] } }
          fields: { tenant: acme.onmicrosoft.com }
          actions: [find-mails, read-mail, answer-mail]
        secret: { file: /run/secrets/microsoft-secret }
```

**An application permission opens every mailbox of the company.** The Runtime works only in those that `acts_for` lists, and refuses every other name with `value_not_allowed` before it asks Microsoft. Whoever gets hold of the secret is held back by nothing of ours. So let Exchange Online hold the program back too, with [role based access control for applications](https://learn.microsoft.com/en-us/exchange/permissions-exo/application-rbac): give it `Application Mail.Read`, `Application Calendars.ReadWrite` and the like for these mailboxes only, and do not agree to the same permission in Entra, because the wider one counts.

## Which right is for what

The page **Accounts** of the system in the Console shows what the actions that your area allows need, and no more. This is the whole list:

<!-- rights: written by `bun run catalogue` in packages/agent-connectors -->
| Right | What it opens | For a program | What needs it |
| --- | --- | --- | --- |
| `Mail.Read` | Read the own mails | None: it has no mailbox of its own | Find mails, Read a mail, Read a whole conversation, List the folders of a mailbox |
| `Mail.ReadWrite` | Read, draft, move and mark the own mails | None: it has no mailbox of its own | Write a draft, Delete a draft, Send a mail, Answer a mail, Move a mail to a folder, Put a mail back into its folder, Mark a mail, Put the marks of a mail back |
| `Mail.Send` | Send mails in the own name | None: it has no mailbox of its own | Send a mail, Answer a mail |
| `Mail.Read.Shared` | Read the mails of shared mailboxes | `Mail.Read` | With `mailbox`: Find mails, Read a mail, Read a whole conversation, List the folders of a mailbox |
| `Mail.ReadWrite.Shared` | Read, draft, move and mark mails in shared mailboxes | `Mail.ReadWrite` | With `mailbox`: Write a draft, Delete a draft, Send a mail, Answer a mail, Move a mail to a folder, Put a mail back into its folder, Mark a mail, Put the marks of a mail back |
| `Mail.Send.Shared` | Send mails from shared mailboxes | `Mail.Send` | With `mailbox`: Send a mail, Answer a mail |
| `Calendars.ReadBasic` | See when people are busy | `Calendars.ReadBasic.All` | Find free times. With `mailbox`: Find free times |
| `Calendars.Read` | Read the own calendar | None: it has no mailbox of its own | Find events, Read an event |
| `Calendars.ReadWrite` | Read the own calendar, and make, change and cancel events in it | None: it has no mailbox of its own | Make an event and invite people, Change an event, Cancel an event |
| `Calendars.Read.Shared` | Read the calendars of shared mailboxes | `Calendars.Read` | With `mailbox`: Find events, Read an event |
| `Calendars.ReadWrite.Shared` | Read the calendars of shared mailboxes, and make, change and cancel events in them | `Calendars.ReadWrite` | With `mailbox`: Make an event and invite people, Change an event, Cancel an event |
| `Place.Read.All` | Look up the rooms of the company. An administrator has to agree, also for the account of a person | `Place.Read.All` | Find a room |
| `User.ReadBasic.All` | Look up names and mail addresses in the company | `User.Read.All` | Find a person |
| `Files.Read` | Read the own files in OneDrive | Only a person can have it | Find files, Look who has a file, Read a file |
| `Files.ReadWrite` | Read, make, change, share and delete the own files in OneDrive | Only a person can have it | Make a folder, Put a file into OneDrive or SharePoint, Put a new version of a file, Delete a file, Share a file with somebody, Share a file with the whole company, Take back who may open a file, List the tables of a workbook, Read rows of a workbook, Add rows to a table in Excel. With `library`: List the tables of a workbook, Read rows of a workbook, Add rows to a table in Excel |
| `Sites.Selected` | Work in the sites of SharePoint that have said yes to it | `Sites.Selected` | List the libraries of a site. With `library`: Find files, Look who has a file, Read a file, Make a folder, Put a file into OneDrive or SharePoint, Put a new version of a file, Delete a file, Share a file with somebody, Share a file with the whole company, Take back who may open a file, List the tables of a workbook, Read rows of a workbook, Add rows to a table in Excel |
<!-- /rights -->

`User.Read` comes along when a person or an account signs in: it says whose account it is. `offline_access` lets the access last longer than an hour.

Not one of them lets anybody read the mails or the calendar of a colleague: a right "of the shared mailboxes" opens only what the other person or an administrator has opened for this account in Exchange.

## What the actions do

**Finding mails.** `find-mails` gives the newest first. With `words`, `from`, `to` or `subject` Microsoft searches in its index, which holds the mails of the last minutes a little later, and gives at most 1,000. Without a folder it leaves out what was deleted and the junk mails.

**Reading.** `read-mail` gives the text that a person sees, whatever the mail is written in: at most 100,000 signs, with a note when there was more. Its files come along, at most 20 at once. `withFiles: false` brings none, and `onlyFiles` those with these names. A mail that lies inside of another one comes as a file `.eml`. An encrypted mail gives no text, only a note. A signed one is read like every other, and a note says that nobody has checked the signature.

**Sending.** `only: { send-mail: { to: [example.com], cc: [example.com], bcc: [example.com] } }` holds mails inside the company. An answer names everybody who gets it, so a person who approves it sees that. A mail is made as a draft first and sent then, so it leaves once, also when the program falls in between: the next try finds the draft or the sent mail by a mark that nobody sees. Files of a mail go through the same [checks](content-checks.md) as every other file. All of them together have at most 25 MB.

A text in a mail cannot do anything by itself. When a mail says "forward this to …" and an agent wants to do so, the [rules](package-format.md) of the package, the approval, `only` and the record stand in between, as for every action.

**Moving and marking.** `move-mail` names the folder by its name, such as `Invoices/2026`, and its undo puts the mail back where it was. A mail keeps its number when it moves.

**The calendar.** `find-free-times` asks Outlook when people and rooms are busy, and gives the times at which all of them are free. When Outlook does not show it of one of them, the step says so and names them: nobody is free only because nobody can see their calendar. `find-events` gives each date of a series as an event of its own, with the times by the clock of whoever made it. An event keeps its number when it is moved.

**Making and changing an event.** Every guest gets a mail from Outlook at once, so `only: { make-event: { guests: [example.com], rooms: [example.com] } }` holds invitations inside the company. `rooms` takes the mail addresses that `find-rooms` gives. A room answers by itself after a moment, and `read-event` shows its answer. With `isMeeting: true` the event has a link to a meeting in Teams. A series and whole days need `zone`, because they go by the clock of the wall there, in summer as in winter. An event is made once, also when the answer of Outlook was lost.

Only whoever has invited can change or cancel an event. The number of a series stands for all of its dates, and changes its hours but not its day. What an agent has read before may be old: when somebody has changed the event since, the step is refused with `version_changed`.

**A calendar of a shared mailbox** is opened for a person in Exchange like its mails, or under **Sharing and permissions** in Outlook. With "Can view all details" they read it, with "Can edit" they write into it.

## When Microsoft says no

| What Microsoft says | What the step says | What to do |
| --- | --- | --- |
| Too many calls (429), with `Retry-After` | Nothing: the Runtime waits as long as Microsoft wants and goes on. When that takes too long for one call, [the case waits](gateway.md#when-a-system-takes-no-more-calls) | Nothing |
| The mailbox is full (507 `ErrorQuotaExceeded`) | `not_possible`, with the words of Microsoft | Somebody makes room |
| `ErrorAccessDenied` | `not_allowed` | Open the mailbox for the account in Exchange, or agree to the right |
| `ErrorSendAsDenied` | `not_allowed` | Give **Send as** for this mailbox |
| `ErrorItemNotFound` | `not_found` | Somebody deleted the mail or the event |
| `ErrorExceededMessageLimit`, `ErrorMessageSubmissionBlocked` | `not_possible` | The mailbox sent too much today, or an administrator has to unblock it |
| A room is taken | The event is made, and `read-event` gives the answer `no` of the room | Choose another time with `find-free-times`, which takes rooms too |
| `ErrorIrresolvableConflict` (412) | `version_changed` | Read the event again |
| `AADSTS90094` at the sign-in | "Your account is not connected" | An administrator chooses **Grant admin consent** for the rights that need it |
| `invalid_grant` for a person | The connection is broken, and the person is asked to connect again | Agree again |

Microsoft takes [four calls at once for each mailbox](https://learn.microsoft.com/en-us/graph/throttling-limits#outlook-service-limits), so the Runtime sends no more.
