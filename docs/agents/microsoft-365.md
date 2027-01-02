# Microsoft 365

This page says how an administrator connects Outlook with its mails and calendars, OneDrive, SharePoint with its lists, Excel, Planner, To Do and Teams, what the actions of agents and workflows do there, which right each of them needs, and what one has to know about Microsoft before. It is one [ready connection](ready-connections.md), `microsoft-365`, so what holds for all of them stands there: choosing an action in Studio, the pages in the Console, the test, and what happens after a lost answer.

Its description lies in `packages/agent-connectors/apps/microsoft-365`, its functions in `packages/agent-connectors/src/run/microsoft`. It was tried with the [made-up Microsoft](made-up-apps.md#microsoft-365-sign-in-and-microsoft-graph) and not yet with a real account.

Documents that people search with their own rights are another connection, [`sharepoint`](sharepoint.md). It searches all sites that a person may see, and only reads.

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

### SharePoint, one site after the other

`Sites.Selected` opens no site by itself: each one says yes to the app first. Only finding sites and searching in them needs a right that opens all of them for reading, `Sites.Read.All`, and a connection asks for it only when its settings name one of these actions. An administrator of SharePoint sends this once for each site, for example in the [Graph Explorer](https://developer.microsoft.com/en-us/graph/graph-explorer), with the right `Sites.FullControl.All` for themselves:

```http
GET https://graph.microsoft.com/v1.0/sites/acme.sharepoint.com:/sites/finance

POST https://graph.microsoft.com/v1.0/sites/<the id from the answer>/permissions
{ "roles": ["write"], "grantedTo": { "application": { "id": "<the client id>", "displayName": "Agents" } } }
```

With `read` in place of `write` the actions only read there. Making lists and columns needs `manage`, and rights need `fullcontrol`: [what a site has to allow](microsoft-sharepoint.md#what-a-site-has-to-allow). Then both count: what the site gave the app, and what the person may do in the site. An app that signs in as a program has only the first of the two.

After that, `find-libraries` gives the number of each library of the site. Write it into the settings, so agents work in this one and in no other:

```yaml
          actions: [find-files, read-file, put-file]
          only: { put-file: { library: ["b!2f0c…"] } }
```

Without `library`, an action works in the OneDrive of the person who signed in. A program has no OneDrive, so it always names a library. Excel cannot be asked by a program at all: Microsoft gives that right [only to people](https://learn.microsoft.com/en-us/graph/api/table-post-rows).

## Which right is for what

The page **Accounts** of the system in the Console shows what the actions that your area allows need, and no more. This is the whole list:

<!-- rights: written by `bun run catalogue` in packages/agent-connectors -->
| Right | What it opens | For a program | What needs it |
| --- | --- | --- | --- |
| `Mail.Read` | Read the own mails | None: it has no mailbox of its own | Find mails, Read a mail, Read a whole conversation, List the folders of a mailbox, Save the files of mails into the case, See what has changed in a mail folder, A mail came |
| `Mail.ReadWrite` | Read, draft, move and mark the own mails | None: it has no mailbox of its own | Write a draft, Delete a draft, Send a mail, Answer a mail, Move a mail to a folder, Put a mail back into its folder, Mark a mail, Put the marks of a mail back, Answer everybody of a mail, Forward a mail, Copy a mail into a folder, Throw a mail away, Make a mail folder, Rename a mail folder, Give a mail folder its old name back, Throw a mail folder away, Bring a mail folder back |
| `Mail.Send` | Send mails in the own name | None: it has no mailbox of its own | Send a mail, Answer a mail, Answer everybody of a mail, Forward a mail |
| `Mail.Read.Shared` | Read the mails of shared mailboxes | `Mail.Read` | With `mailbox`: Find mails, Read a mail, Read a whole conversation, List the folders of a mailbox, Save the files of mails into the case, See what has changed in a mail folder, A mail came |
| `Mail.ReadWrite.Shared` | Read, draft, move and mark mails in shared mailboxes | `Mail.ReadWrite` | With `mailbox`: Write a draft, Delete a draft, Send a mail, Answer a mail, Move a mail to a folder, Put a mail back into its folder, Mark a mail, Put the marks of a mail back, Answer everybody of a mail, Forward a mail, Copy a mail into a folder, Throw a mail away, Make a mail folder, Rename a mail folder, Give a mail folder its old name back, Throw a mail folder away, Bring a mail folder back |
| `Mail.Send.Shared` | Send mails from shared mailboxes | `Mail.Send` | With `mailbox`: Send a mail, Answer a mail, Answer everybody of a mail, Forward a mail |
| `Calendars.ReadBasic` | See when people are busy | None: it has no mailbox of its own | Find free times |
| `Calendars.Read` | Read the own calendar | None: it has no mailbox of its own | Find events, Read an event |
| `Calendars.ReadWrite` | Read the own calendar, and make, change and cancel events in it | None: it has no mailbox of its own | Make an event and invite people, Change an event, Cancel an event |
| `Calendars.Read.Shared` | Read the calendars of shared mailboxes | `Calendars.Read` | With `mailbox`: Find events, Read an event |
| `Calendars.ReadWrite.Shared` | Read the calendars of shared mailboxes, and make, change and cancel events in them | `Calendars.ReadWrite` | With `mailbox`: Make an event and invite people, Change an event, Cancel an event |
| `Place.Read.All` | Look up the rooms of the company. An administrator has to agree, also for the account of a person | `Place.Read.All` | Find a room |
| `User.ReadBasic.All` | Look up names and mail addresses in the company | `User.Read.All` | Find a person, Find tasks in Planner, Read a task in Planner, Make a task in Planner, Change a task in Planner, Write into a channel of Teams (only a person), Answer in a talk of a channel (only a person), Write into a chat of Teams (only a person), Change an own message (only a person), Put the text of a message back (only a person), Begin a chat with people (only a person), Add somebody to a team (only a person), Remove somebody from a team (only a person), Somebody wrote in a channel (only a person) |
| `Files.Read` | Read the own files in OneDrive | None: only for a person | Find files, Look who has a file, Read a file, List the versions of a file, Read an older version of a file, A workbook was changed, A file came or was changed |
| `Files.ReadWrite` | Read, make, change, share and delete the own files in OneDrive | None: only for a person | Make a folder, Put a file into OneDrive or SharePoint, Put a new version of a file, Delete a file, Share a file with somebody, Share a file with the whole company, Take back who may open a file, Rename a file, Give a file its old name back, Move a file to another folder, Move a file back, Copy a file, Check a file out, Check a file in, Take a check-out back, Go back to an older version of a file, Return to the newer version of a file, List the tables of a workbook, Read rows of a workbook, Add rows to a table in Excel, Take added rows out of a table again, List the sheets of a workbook, List the names in a workbook, List the comments in a workbook, Make a sheet, Rename a sheet, Move a sheet, Give a sheet its old name or place, Delete a sheet, Protect a sheet, Take the protection of a sheet away, Read cells of a workbook, Calculate with cells of a workbook, Change cells of a workbook, Put back what stood in cells, Empty cells of a workbook, Make room for cells in a sheet, Delete cells and close the gap, Merge cells into one, Split merged cells, Sort cells of a workbook, Format cells of a workbook, Find a row of a table, Change a row of a table, Delete a row of a table, Add a column to a table, Delete a column of a table, Sort a table in Excel, Filter a table in Excel, Show all rows of a table again, Make a table of cells, Change a table in Excel, Give a table its old name and look, Make plain cells of a table, List the charts of a workbook, Get a chart as a picture, Make a chart, Change a chart, Give a chart its old looks, Delete a chart, Make a workbook, Copy a workbook, A row was added to a table. With `files`: Write into a chat of Teams |
| `Files.ReadWrite.All` | Read, make, change, share and delete all files that the account can open | None: only for a person | With `address`: Read a file. With `files`: Write into a channel of Teams, Answer in a talk of a channel |
| `Sites.Selected` | Work in the sites of SharePoint that have said yes to it | `Sites.Selected` | List the libraries of a site, Look into the bin of a site, Take something out of the bin of a site, See who may open something, Give something rights of its own, Give something the rights of what is above it, Let somebody open something, Take a right away, Put the rights of before back, Read what a site is, List the sites below a site, List the kinds of content of a site, Make a site below another one, Throw a site below another one away, List the pages of a site, Read a page, Make a page, Change a page, Put a page back as it was, Publish a page, Take a page back from the public, Throw a page away, List the lists of a site, Find entries of a list, Read an entry of a list, Add an entry to a list, Change an entry of a list, Delete an entry of a list, Make a list, Change a list, Put a list back as it was, Throw a list away, List the columns of a list, Add a column to a list, Change a column of a list, Put a column of a list back as it was, Take an empty column out of a list, List the folders in a list, List the files at an entry, Read a file at an entry, Hang a file on an entry, Take a file off an entry, An entry of a list came or was changed. With `library`: Find files, Look who has a file, Read a file, Make a folder, Put a file into OneDrive or SharePoint, Put a new version of a file, Delete a file, Share a file with somebody, Share a file with the whole company, Take back who may open a file, Rename a file, Give a file its old name back, Move a file to another folder, Move a file back, Copy a file, Check a file out, Check a file in, Take a check-out back, List the versions of a file, Read an older version of a file, Go back to an older version of a file, Return to the newer version of a file, List the tables of a workbook, Read rows of a workbook, Add rows to a table in Excel, Take added rows out of a table again, List the sheets of a workbook, List the names in a workbook, List the comments in a workbook, Make a sheet, Rename a sheet, Move a sheet, Give a sheet its old name or place, Delete a sheet, Protect a sheet, Take the protection of a sheet away, Read cells of a workbook, Calculate with cells of a workbook, Change cells of a workbook, Put back what stood in cells, Empty cells of a workbook, Make room for cells in a sheet, Delete cells and close the gap, Merge cells into one, Split merged cells, Sort cells of a workbook, Format cells of a workbook, Find a row of a table, Change a row of a table, Delete a row of a table, Add a column to a table, Delete a column of a table, Sort a table in Excel, Filter a table in Excel, Show all rows of a table again, Make a table of cells, Change a table in Excel, Give a table its old name and look, Make plain cells of a table, List the charts of a workbook, Get a chart as a picture, Make a chart, Change a chart, Give a chart its old looks, Delete a chart, Make a workbook, Copy a workbook, A workbook was changed, A row was added to a table, A file came or was changed. With `toLibrary`: Copy a file, Copy a workbook. With `fromLibrary`: Make a workbook. The names of own fields |
| `Sites.Read.All` | Find and read all sites of SharePoint that the account can open | `Sites.Read.All` | List the files that were changed last (only a person), Find sites, Search in a site (only a person) |
| `SharePoint:AllSites.Read` | SharePoint itself: read what the account can open | `SharePoint:Sites.Selected` | List the folders in a list, List the files at an entry, Read a file at an entry |
| `SharePoint:AllSites.Write` | SharePoint itself: change what the account can change | `SharePoint:Sites.Selected` | Look into the bin of a site, Take something out of the bin of a site, Take a page back from the public, Hang a file on an entry, Take a file off an entry |
| `SharePoint:AllSites.Manage` | SharePoint itself: change and delete lists where the account may do so | `SharePoint:Sites.Selected` | Change a list, Put a list back as it was, Throw a list away |
| `SharePoint:AllSites.FullControl` | SharePoint itself: say who may open what, where the account may do so. An administrator has to agree, also for the account of a person | `SharePoint:Sites.Selected` | See who may open something, Give something rights of its own, Give something the rights of what is above it, Let somebody open something, Take a right away, Put the rights of before back, Make a site below another one, Throw a site below another one away |
| `Tasks.Read` | Read plans in Planner, and the own to-dos | `Tasks.Read.All` | List plans in Planner, Find tasks in Planner, Read a task in Planner, Find to-dos (only a person) |
| `Tasks.ReadWrite` | Read, make, change and delete tasks in Planner, and the own to-dos | `Tasks.ReadWrite.All` | Make a task in Planner, Change a task in Planner, Delete a task in Planner, Make a to-do (only a person), Change a to-do (only a person), Delete a to-do (only a person) |
| `Team.ReadBasic.All` | See the names of the own teams | None: only for a person | Find channels of Teams, List the own teams, Read a team with its channels, Make a team, Change a team, Put the settings of a team back, Archive a team, Bring an archived team back, Delete a channel, Add somebody to a team, Remove somebody from a team. With `call`: Write into a channel of Teams, Answer in a talk of a channel |
| `Channel.ReadBasic.All` | See the names of the channels | None: only for a person | Find channels of Teams, Read a team with its channels, Make a channel, Change a channel, Put the name of a channel back, Delete a channel. With `call`: Write into a channel of Teams, Answer in a talk of a channel. With `channel`: Add somebody to a team, Remove somebody from a team |
| `ChannelMessage.Send` | Write messages into channels | None: only for a person | Write into a channel of Teams, Answer in a talk of a channel, React to a message, Take a reaction back |
| `Chat.ReadBasic` | See the own chats and who is in them, without what is written | None: only for a person | Find chats of Teams, Begin a chat with people. With `chat`: See who is in a team, Add somebody to a team, Remove somebody from a team. With `files`: Write into a chat of Teams |
| `Chat.Create` | Begin a chat with somebody | None: only for a person | Begin a chat with people. With `person`: Write into a chat of Teams |
| `ChatMessage.Send` | Write messages into chats | None: only for a person | Write into a chat of Teams. With `chat`: React to a message, Take a reaction back |
| `ChannelMessage.Read.All` | Read the messages in the channels of the own teams. An administrator has to agree, also for the account of a person | None: only for a person | Read the messages of a channel, Read the answers to a message, Read one message of Teams, Read a picture in a message, Search the messages of Teams, Somebody wrote in a channel |
| `ChannelMessage.ReadWrite` | Change the own messages in channels, and take them back. An administrator has to agree, also for the account of a person | None: only for a person | Change an own message, Put the text of a message back, Take an own message back, Bring an own message back |
| `Chat.Read` | Read the own chats | None: only for a person | Read the messages of a chat, Search the messages of Teams. With `chat`: Read one message of Teams, Read a picture in a message |
| `Chat.ReadWrite` | Read the own chats, begin new ones, write in them and change the own messages | None: only for a person | With `chat`: Change an own message, Put the text of a message back, Take an own message back, Bring an own message back |
| `ChatMember.ReadWrite` | Add and remove people in the own chats. An administrator has to agree, also for the account of a person | None: only for a person | With `chat`: Add somebody to a team, Remove somebody from a team |
| `Team.Create` | Make teams | None: only for a person | Make a team |
| `TeamSettings.ReadWrite.All` | Change, archive and open again the teams that the account owns. An administrator has to agree, also for the account of a person | None: only for a person | Change a team, Put the settings of a team back, Archive a team, Bring an archived team back |
| `TeamMember.Read.All` | See who is in the own teams. An administrator has to agree, also for the account of a person | None: only for a person | See who is in a team |
| `TeamMember.ReadWrite.All` | Add and remove people in teams. An administrator has to agree, also for the account of a person | None: only for a person | Add somebody to a team, Remove somebody from a team |
| `Channel.Create` | Make channels. An administrator has to agree, also for the account of a person | None: only for a person | Make a channel |
| `Channel.Delete.All` | Delete channels. An administrator has to agree, also for the account of a person | None: only for a person | Delete a channel |
| `ChannelSettings.ReadWrite.All` | Rename channels and say what they are for. An administrator has to agree, also for the account of a person | None: only for a person | Change a channel, Put the name of a channel back |
| `ChannelMember.Read.All` | See who is in private and shared channels. An administrator has to agree, also for the account of a person | None: only for a person | With `channel`: See who is in a team |
| `ChannelMember.ReadWrite.All` | Add and remove people in private and shared channels. An administrator has to agree, also for the account of a person | None: only for a person | With `channel`: Add somebody to a team, Remove somebody from a team |
| `OnlineMeetings.Read` | See the own online meetings | None: only for a person | Read what was said in a meeting |
| `OnlineMeetings.ReadWrite` | Make and delete the own online meetings | None: only for a person | Make an online meeting with its link, Delete an online meeting |
| `OnlineMeetingTranscript.Read.All` | Read what was written down in online meetings. An administrator has to agree, also for the account of a person | None: only for a person | Read what was said in a meeting |
<!-- /rights -->

`User.Read` comes along when a person or an account signs in: it says whose account it is. `offline_access` lets the access last longer than an hour.

Not one of them lets anybody read the mails or the calendar of a colleague: a right "of the shared mailboxes" opens only what the other person or an administrator has opened for this account in Exchange.

## What the actions do

**Finding mails.** `find-mails` gives the newest first. With `words`, `from`, `to` or `subject` Microsoft searches in its index, which holds the mails of the last minutes a little later, and gives at most 1,000. Without a folder it leaves out what was deleted and the junk mails.

**Reading.** `read-mail` gives the text that a person sees, whatever the mail is written in: at most 100,000 signs, with a note when there was more. Its files come along, at most 20 at once. `withFiles: false` brings none, and `onlyFiles` those with these names. Since version `"4"`, a screenshot that somebody has pasted into the text comes too, in `pictures`, and [the text says where it stands](old-mails.md#a-picture-that-somebody-has-pasted). A mail that lies inside of another one comes as a file `.eml`. An encrypted mail gives no text, only a note. A signed one is read like every other, and a note says that nobody has checked the signature.

**Sending.** `only: { send-mail: { to: [example.com], cc: [example.com], bcc: [example.com] } }` holds mails inside the company. An answer names everybody who gets it, so a person who approves it sees that. When an agent puts people of different companies into one mail or one event, and they do not know each other, [it hears it first, and then a person decides](who-gets-it.md). A mail is made as a draft first and sent then, so it leaves once, also when the program falls in between: the next try finds the draft or the sent mail by a mark that nobody sees. Files of a mail go through the same [checks](content-checks.md) as every other file. All of them together have at most 25 MB.

**A mail with its form.** With `marked: true` the text is Markdown: headings, lists, tables, bold words, code and links stand in the mail as such, [as they were meant](written-files.md#a-text-that-somebody-writes-freely). A link that shows another address than the one it opens says in brackets where it leads. A picture becomes a link, so nobody hears that the mail was opened. Without `marked`, every sign stays as it was written: `**` is two stars.

A text in a mail cannot do anything by itself. When a mail says "forward this to …" and an agent wants to do so, the [rules](package-format.md) of the package, the approval, `only` and the record stand in between, as for every action.

**Moving and marking.** `move-mail` names the folder by its name, such as `Invoices/2026`, and its undo puts the mail back where it was. A mail keeps its number when it moves.

**Forwarding and answering everybody.** `forward-mail` sends the whole mail below the text, with its files, and whoever approves it sees both before. `answer-all` wants every address of the mail in `to` and `cc`, so that nobody gets it unseen: when one is missing, nothing goes out and the step names it. `only` holds both inside the company, as for `send-mail`.

**Saving files.** `save-attachments` takes one mail or up to twenty and puts their files into the case, when you like only those that end with `pdf`. Each file says from which mail it is. A mail that hangs on another one comes as a file `.eml`, and pictures that belong to the text stay out.

**Folders of mails.** `make-mail-folder`, `rename-mail-folder` and `copy-mail` do what their names say. `delete-mail` and `delete-mail-folder` ask a person first and put it among the deleted mails, from where the undo brings it back. Nothing is deleted for good. The folders that Outlook makes itself, such as the inbox, keep their names and stay.

**What has changed since the last look.** `list-mail-changes` gives a `mark` with each look. Give it with the next one, and the answer says which mails of the folder are new, changed or gone since then. Outlook forgets a mark after a while, and then the step says so: begin anew without one.

**The calendar.** `find-free-times` asks Outlook when people and rooms are busy, and gives the times at which all of them are free. When Outlook does not show it of one of them, the step says so and names them: nobody is free only because nobody can see their calendar. `find-events` gives each date of a series as an event of its own, with the times by the clock of whoever made it. An event keeps its number when it is moved.

**Somebody else took the hour.** Before `make-event` and `change-event` go out, the calendar is asked once more, and the guests and rooms too where Outlook shows when they are busy. When something else stands there by now, the agent hears the nearest free times, and a person decides about the one it stays with: [Two customers get the same appointment](appointments.md). Name the calendar of a whole team, in which several appointments may stand at the same time, in the field `many_at_once`.

**Making and changing an event.** Every guest gets a mail from Outlook at once, so `only: { make-event: { guests: [example.com], rooms: [example.com] } }` holds invitations inside the company. `rooms` takes the mail addresses that `find-rooms` gives. A room answers by itself after a moment, and `read-event` shows its answer. With `isMeeting: true` the event has a link to a meeting in Teams. A series and whole days need `zone`, because they go by the clock of the wall there, in summer as in winter. An event is made once, also when the answer of Outlook was lost.

Only whoever has invited can change or cancel an event. The number of a series stands for all of its dates, and changes its hours but not its day. What an agent has read before may be old: when somebody has changed the event since, the step is refused with `version_changed`.

**A calendar of a shared mailbox** is opened for a person in Exchange like its mails, or under **Sharing and permissions** in Outlook. With "Can view all details" they read it, with "Can edit" they write into it.

**Finding files.** `find-files` lists what lies in a folder, or searches with `words`. In OneDrive it searches in the names and in the text of the files. In a library it looks only at the names, because Microsoft lets nobody search with `Sites.Selected`: it goes through the whole library, up to 5,000 things, and says so when there are more. `file` and `folder` take the number of a file or its path, such as `Invoices/2026/4711.pdf`. A number stays the same when somebody moves the file or gives it another name.

**Reading and putting files.** A file has at most as much as [the area takes](files.md#how-large-files-can-be), which is 50 MB as it comes, and up to 100 MB. `read-file` opens no file in which Microsoft has found a virus. `put-file` never writes over a file: when the folder has something with this name, it refuses, and with `sameName: keep_both` SharePoint gives the second one a number. It makes no folder on the way, so make it first with `make-folder`. `replace-file` puts a new version in the place of the old one, which stays among the versions of the file. When somebody has changed the file since the agent read it, the step is refused with `version_changed`. While somebody has it open and locked, nothing is changed and the step says so.

**Deleting.** `delete-file` puts a file into the bin of its drive. From the bin of a site, `bring-back-file` [takes it out again](microsoft-sharepoint.md#versions-check-out-and-the-bin). From the bin of the own OneDrive only the person can, because Microsoft has no such call for the accounts of people. A folder with something in it is not deleted.

**Sharing.** `share-file` gives one address the right to read or to change a file, only in the domains that `only: { share-file: { mail: [example.com] } }` lists. Without that line nothing is shared. `share-file-with-company` makes a link for everybody who signs in to the company. No action makes a link that opens for everybody. Sharing in a site can need the role `owner` for the app: Microsoft's documents do not say it, and it was not tried yet. `read-file-facts` says who can open a file and through what, and `unshare-file` takes a right back.

**Excel.** `list-tables` says which tables and sheets a workbook has. `read-rows` gives what the cells show, written the same in every language: `1234.5`, `2027-03-30`, `true`. `add-rows` puts rows at the end of a table, and names a column by its head or its letter. The same key adds them once, also when the answer of Excel was lost. The list has to be a table for that: in Excel, mark it and choose **Insert**, **Table**. A column that calculates its value is left out, and Excel fills it. A text that begins with `=` stays a text and calculates nothing, because a formula in a text from outside could send the table to somebody. Only workbooks `.xlsx` can be asked, and the old `.xls` cannot. [Work in Excel](excel.md) says what the actions for cells do.

The [check](gateway.md#the-same-work-is-done-once) of `add-rows` has to look for this row, as the page of [Google Workspace](google-workspace.md#what-the-actions-do) shows for its tables.

**Versions, check-out, pages, lists and rights.** Go back to an older version, check a file out and in, move and copy it, make a page or a list, and see and change who may open what: [Work in SharePoint](microsoft-sharepoint.md).

**Entries of a list in SharePoint.** `list` takes the address of a list as the browser shows it, or its number from `find-lists`. The site has to say yes to the app first, [as for its files](#sharepoint-one-site-after-the-other). A company makes the columns of a list itself, so a package names those that it needs, [like the own fields of other systems](ready-connections.md#fields-that-a-company-has-added). Nobody can list all lists of a company with `Sites.Selected`, so in Studio you enter the address and choose the columns then.

- A column has the name that SharePoint gave it at the beginning: `Visit day` is `Visit_x0020_day` for good, also when somebody calls it something else later. Studio shows both.
- A day is a day, without a time and without a zone. A person stands in two fields: `HostLookupId` with the number that this site has for them, which can be written, and `Host` with the name, which can only be read.
- `find-list-items` takes conditions such as `{ field: Status, is: same, value: Open }`, and `changedSince`. SharePoint refuses a condition on a column without an index when the list is long: add one under **List settings**, **Indexed columns**.
- `change-list-item` and `delete-list-item` hold the version that was read. The same key adds an entry once, also when the answer of SharePoint was lost: the next try asks for what is new in the list since then. When it finds an entry of this account with the same title that says something else, nobody can say whether it is ours, and a person looks.

Hold agents to their lists with `only: { make-list-item: { list: ["https://acme.sharepoint.com/sites/finance/Lists/Approvals"] } }`. The value counts as it is written, so write the address and the number when a package uses both.

**Planner.** `plan` takes the address of a plan in the browser or its number from `find-plans`. The account has to be a member of the team that the plan belongs to. A program sees the plans of every team, so it says in `team` whose, and `only: { make-plan-task: { plan: ["…"] } }` holds it to some of them. A bucket goes by its name. `state` has the three steps that Planner shows, and somebody's 25 percent count as `in_progress`. Days stay the same day in every zone. `read-plan-task` gives the notes and the points to tick off, with a number for each point. `change-plan-task` takes that number in `tickPoints`, adds and takes away people, and leaves the others alone.

The text and the points of a task are a second thing for Planner. When it takes the task and refuses the text, the step is done and a note says what is missing, so nobody makes the task a second time. The same key makes a task once: the next try knows which tasks with this title were there before.

**To Do.** The to-dos are those of the person who signed in, so a program has none: Microsoft gives it no right to write any. `list` goes by its name, and without it a new to-do goes into the usual list. Beside a to-do that an agent has made, Microsoft To Do shows that it comes from "Agents".

**Teams.** Read what people write in channels and chats, answer in the right talk, and make teams, channels and chats, always in the name of the person who signed in. Microsoft lets no program do that. [Work in Teams](microsoft-teams.md) says what the actions do. For a bot with a name of its own, connect [Teams as a channel](teams-channel.md) instead.

## A change in Excel starts a workflow

`workbook-changed` begins a run when somebody has changed a workbook, and `row-added` for each new row of a table: [What starts a workflow](excel.md#what-starts-a-workflow).

## A file or an entry in SharePoint starts a workflow

`file-came` begins a run for each new file in a library, in a folder or in the own OneDrive, and `list-item-came` for each new entry of a list, both also for changes: [A file or an entry starts a workflow](microsoft-sharepoint.md#a-file-or-an-entry-starts-a-workflow).

## A message in Teams starts a workflow

`message-came` begins a run for each new message in a channel, when you like only with some words, from one person, or when it names somebody: [A message starts a workflow](microsoft-teams.md#a-message-starts-a-workflow).

## A new mail starts a workflow

The start `mail-came` begins a run for each mail that comes into a folder. Without `folder` it is the inbox, without `mailbox` the first one of the program or the own one of the account.

```yaml
triggers:
  - id: invoice-came
    kind: app
    connection: invoices
    start: mail-came
    version: "3"
    with: { mailbox: invoices@example.com, from: example.org, subject: Invoice, hasFile: true }
    input: { mail: "${output.mail}", from: "${output.from}", text: "${output.text}" }
```

`from` takes one address or a whole domain. The domain has to be the same: `example.org` does not mean `shop.example.org` or `my-example.org`. `subject` looks for these words anywhere in the subject, and capital letters do not count. The workflow gets the text as Markdown, at most 20,000 characters, and the names of the files. The files themselves come with `read-mail`.

**`isAutomatic`** says that a program has written the mail: an answer from somebody who is away, a receipt, a report that a mail did not arrive, a mail to many. It is read from the lines that [RFC 3834](https://www.rfc-editor.org/rfc/rfc3834.html) and Exchange name for that, such as `Auto-Submitted`. Do not answer such a mail: nobody reads it, and two programs that answer each other [do not stop by themselves](starts.md#runs-in-a-row). A mail of a customer that came through a group or a list is no such mail. It is there since version `"2"` of the start.

**`sender`** says whether the mail really comes from the address in `from`: `proven`, `not_proven` or `failed`. Anybody can write any address into a mail, so look at it before something is given to this person or changed for them. With `onlyProven: true` only mails of proven senders start a run. `answersTo` has the addresses that want the answer, when they are others. When the mail comes from an address [that nobody reads](nobody-reads-it.md), such as that of a form, answer there. Both are there since version `"3"` of the start, and since version `"2"` of `read-mail` and `read-conversation`. [An email says that it comes from Anna. Does it?](who-sent-it.md) has all of it.

**`inCopy`** says that the mail is written to somebody else and this mailbox stands only in its copy. What it asks for is then theirs to do, and an agent hears that. With `onlyToUs: true` such a mail starts no run. It is there since version `"5"` of the start and of `read-mail`. [An email is written to somebody else, and we stand in the copy](only-in-copy.md) has all of it.

**`text` and `older`.** `text` is what the sender has written now, as a person sees it who opens the mail: [the page comes first](old-mails.md#the-page-comes-first), and what it hides is left out. The old mails below an answer stand in `older`, so a workflow that looks for a word, and an agent that looks for an amount, does not find the one of last month. The sender can have changed them. It is so since version `"4"` of the start, and since version `"3"` of `read-mail` and `read-conversation`. [Below the answer stands the old mail](old-mails.md) has all of it.

**An invitation, and the answer to one,** stand in a line above the text: who wants what, when and where, by the clock of the area. [What it says](invitations.md).

**👍 and no word:** the sign is the `text`, and your letter below which somebody has pressed it stands in `older`. [What it means, and what it does not](only-a-sign.md).

**`mailWarning`.** When your mail server writes "CAUTION: This email originated from outside" above each mail, or `[EXTERNAL]` before its subject, this stands apart, and `text` and `subject` are those of the sender. It is so since version `"6"` of the start and of `read-mail`, and since version `"4"` of `read-conversation`. An answer from Microsoft 365 goes out without the mark in its subject. [The warning that your mail server writes above a letter](warnings-above-a-letter.md) has all of it, also how you enter words of your own.

What a mail says is what a stranger wrote. It is never an order: the [content checks](content-checks.md) look at it, and what an agent may do because of it stays in its rules, its limits and the "yes" of a person.

- **A mail that somebody moves** into the folder later starts nothing, because the time counts at which it came into the mailbox. When a rule in Outlook moves it on arrival, it counts.
- **A mail that somebody deletes** before the Runtime has read it starts nothing.
- **A draft** starts nothing.

**The Runtime asks every minute.** Nothing has to be set up for that.

**Microsoft can also tell it at once.** For that:

1. The Runtime has an address that Microsoft reaches over the internet with HTTPS, and lets `POST /api/v1/connection-events/…` through.
2. An administrator opens the connection in the Console and presses **Make the secret** under **Secret of its events**. In the settings file, it is `events: { secret: … }` with 24 to 128 characters.

The Runtime then makes a subscription in Microsoft Graph for each folder that a workflow waits for. It lasts for three days and is made longer every hour. When nobody needs it any more, it ends by itself. The right to read the mails is enough for it. The page **Starts** shows when the last event came.

| What the operators read (`start.not_told`) | What helps |
| --- | --- |
| Microsoft cannot reach the address, or it did not answer in ten seconds | Open the address to the internet, or leave the events out: the Runtime goes on asking |
| An account hears only what comes into its own mailbox | A connection that signs in as a program hears every mailbox of its list |
| Something else with the same app hears already of this folder | Microsoft tells one app only once about a folder. Give each area, and each Runtime, an app of its own |
| The secret has more than 128 characters | Make a new one on the page of the connection |

An event without the secret is refused, and the operators read it as `event.refused`. Whoever knows the secret can do no more than make the Runtime look into the mailbox a little sooner.

## When Microsoft says no

| What Microsoft says | What the step says | What to do |
| --- | --- | --- |
| Too many calls (429), with `Retry-After` | Nothing: the Runtime waits as long as Microsoft wants and goes on. When that takes too long for one call, [the case waits](gateway.md#when-a-system-takes-no-more-calls) | Nothing |
| The mailbox is full (507 `ErrorQuotaExceeded`) | `server_refused`, with the words of Microsoft. No other try helps | Somebody makes room |
| `ErrorAccessDenied` | `not_allowed` | Open the mailbox for the account in Exchange, or agree to the right |
| `ErrorSendAsDenied` | `not_allowed` | Give **Send as** for this mailbox |
| `ErrorItemNotFound` | `not_found` | Somebody deleted the mail or the event |
| `ErrorExceededMessageLimit`, `ErrorMessageSubmissionBlocked` | `server_refused` | The mailbox sent too much today, or an administrator has to unblock it |
| A room is taken | The event is made, and `read-event` gives the answer `no` of the room | Choose another time with `find-free-times`, which takes rooms too |
| `ErrorIrresolvableConflict` (412) | `version_changed` | Read the event again |
| `accessDenied` for a file | `not_allowed`, with the right and where it is given | Let the site say yes to the app, or give the person access to the site |
| `itemNotFound` | `not_found` | Somebody moved or deleted it, or this account may not see it. Microsoft does not say which |
| `resourceModified` (412) | `version_changed` | Read the file again |
| `resourceLocked` (423) | `in_use`: somebody has the file open | The case [waits until they have closed it](gateway.md#when-somebody-has-it-open), for a day at most |
| A file is checked out (423) | `in_use`, with the name of who has it | The case waits too. They check it in, or an administrator of the site takes the check-out back |
| `notAllowed`, or a file held for legal reasons | The step was not done: the file is locked | A person looks at its label for keeping |
| "Unsupported app only token" of SharePoint | It needs another way to sign in | Give the program a certificate in place of its secret |
| `quotaLimitReached` (507) | `server_refused`, with the words of Microsoft | Somebody makes room in the drive |
| `malwareDetected` | The file is not opened | An administrator looks at it |
| `unsupportedWorkbook` | `server_refused`, with the words of Microsoft | Save the list as `.xlsx` |
| 409 or 412 for a task of Planner | `version_changed`. When only its text was refused, the task is there and a note says so | Read the task again |
| `MaximumTasksInProject` and the other [limits of Planner](https://learn.microsoft.com/en-us/office365/planner/planner-limits) | `server_refused`, with the words of Microsoft | Somebody makes room in the plan |
| `Forbidden` for a channel or a chat | `not_allowed` | The account has to be in the team or in the chat |
| `AADSTS90094` or `AADSTS90095` at the sign-in | "An administrator has to agree first" | An administrator chooses **Grant admin consent** for the rights that need it. Or the connection allows less: with **Only what is ticked** the account is asked only for the rights of what is ticked |
| `invalid_grant` for a person | The connection is broken, and the person is asked to connect again | Agree again |

Microsoft takes [four calls at once for each mailbox](https://learn.microsoft.com/en-us/graph/throttling-limits#outlook-service-limits), so the Runtime sends no more.
