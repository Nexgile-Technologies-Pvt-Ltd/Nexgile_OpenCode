# Google Workspace

This page says how an administrator connects Gmail, Google Calendar, Contacts, Drive, Docs, Slides, Sheets and Tasks, what the actions of agents and workflows do there, and what one has to know about Google before. It is one [ready connection](ready-connections.md), `google-workspace`, so what holds for all of them stands there: choosing an action in Studio, the pages in the Console, the test, and what happens after a lost answer.

Its description lies in `packages/agent-connectors/apps/google-workspace`, its functions in `packages/agent-connectors/src/run/google`. It was tried with the [made-up Google](made-up-apps.md#google-workspace-sign-in-gmail-pubsub-calendar-contacts-drive-sheets-docs-slides-tasks-and-youtube) and not yet with a real account.

## Whose account

| | Each person their own | A service account for a list of people |
| --- | --- | --- |
| In the settings | `sign_in: { person: … }` | `sign_in: { service_account: { acts_for: […] } }` |
| Who agrees | Each person, once, at Google | An administrator of Google Workspace, once for all |
| What for | An agent that works with the mails and the calendar of whoever talks with it | A mailbox or a calendar that belongs to the work, such as `service-desk@example.com`. No person is there to sign in |
| When a person leaves | Their access ends with their account | The name leaves the list |

`sign_in: { area: … }`, one account to which an administrator of the area agrees, works too. A service account is better for that: Google ends the access of an account when its password changes and the access includes Gmail.

A company can have both, as two connections with two names.

### Each person signs in

In a project of the [Google Cloud console](https://console.cloud.google.com):

1. Switch on the APIs that the actions of your packages need: Gmail, Calendar, People, Drive, Docs, Slides, Sheets, Tasks.
2. On the consent screen, choose **Internal** as the audience. Then only people of your company can agree, and Google wants no review of the program. With **External** in the state "Testing", every access ends after 7 days.
3. Make an OAuth client of the kind **Web application**. Its redirect address is `https://<address of the Runtime>/connect/callback`.

```yaml
areas:
  support:
    features: [connections]
    connections:
      office:
        kind: app
        settings:
          app: google-workspace
          sign_in: { person: { client_id: 1234567890-abc.apps.googleusercontent.com } }
          actions: [find-free-times, make-event, read-event, cancel-event, find-mails, read-mail, draft-mail]
          only: { make-event: { guests: [example.com] } }
        secret: { env: GOOGLE_CLIENT_SECRET }
```

What the Runtime asks for is what these `actions` need, and no more. The page of the system in the Console, **Accounts**, has the list. Google shows each person the same list, with a box beside each right, and they can leave one out. Then nothing is connected: a page names the right that is missing, and they try again.

### A service account

1. In the Google Cloud console, make a service account and a key of the kind JSON. The whole file is the secret of the connection.
2. In the [admin console](https://admin.google.com/ac/owl/domainwidedelegation), under **Domain-wide delegation**, an administrator enters the client id of the service account and the rights. The page **Accounts** has both to copy.
3. Name the people for whom it may act.

```yaml
      desk:
        kind: app
        settings:
          app: google-workspace
          sign_in: { service_account: { acts_for: [service-desk@example.com, bookings@example.com] } }
        secret: { file: /run/secrets/google-key.json }
```

**Google does not hold this key to your list.** With it, a program can open the mailbox, the calendar and the files of everybody in the company. The Runtime asks only in the name of an address in `acts_for`, and refuses every other name with `value_not_allowed` before it asks Google. Whoever gets hold of the key is held back by nothing. So give it few rights, keep it in a key service, and take it back in the Google Cloud console when somebody may have seen it.

The field `person` of each action says for whom it is done. A package can write it down for good, `values: { person: service-desk@example.com }`, and then neither an agent nor a text from outside can choose it.

## A workflow that starts with a mail

The start `mail-came` begins a run for each new mail in the inbox. Without anything else, the Runtime asks each mailbox once a minute. To hear of a mail within seconds, let Google tell it through Cloud Pub/Sub:

1. Make a topic, and give `gmail-api-push@system.gserviceaccount.com` the role **Pub/Sub Publisher** on it.
2. Make a service account that has no rights. It only signs what is sent.
3. Make a subscription of the topic with delivery **Push**. Its address is the one that the Console shows beside the start. Switch on **authentication**, and choose the service account of step 2. The audience is the same address.
4. Write both names into the settings:

```yaml
          fields:
            mail_topic: projects/example-agents/topics/new-mails
            push_account: push@example-agents.iam.gserviceaccount.com
```

The Runtime asks Google to tell what is new, and asks again every day, because Google stops after 7 days. What arrives counts only with a token that Google has signed for this account and this address. It says no more than "something is new in this mailbox", so the Runtime asks the mailbox then. A message that comes twice starts nothing twice.

Google leaves out what comes faster than once a second for a mailbox, and sometimes loses a message. The mail is found all the same, within a minute, because the Runtime goes on asking.

**`isAutomatic`** says that a program has written the mail: an answer from somebody who is away, a receipt, a report that a mail did not arrive, a mail to many. It is read from the lines that [RFC 3834](https://www.rfc-editor.org/rfc/rfc3834.html) and other mail programs name for that, such as `Auto-Submitted`. Do not answer such a mail: nobody reads it, and two programs that answer each other [do not stop by themselves](starts.md#runs-in-a-row). A mail of a customer that came through a group or a list is no such mail. It is there since version `"2"` of the start.

**`sender`** says whether the mail really comes from the address in `from`: `proven`, `not_proven` or `failed`. Anybody can write any address into a mail, so look at it before something is given to this person or changed for them. With `onlyProven: true` only mails of proven senders start a run. `answersTo` has the addresses that want the answer, when they are others. When the mail comes from an address [that nobody reads](nobody-reads-it.md), such as that of a form, answer there. Both are there since version `"3"` of the start, and since version `"2"` of `read-mail` and `read-conversation`. [An email says that it comes from Anna. Does it?](who-sent-it.md) has all of it.

**`inCopy`** says that the mail is written to somebody else and this mailbox stands only in its copy. What it asks for is then theirs to do, and an agent hears that. With `onlyToUs: true` such a mail starts no run. It is there since version `"5"` of the start and of `read-mail`. [An email is written to somebody else, and we stand in the copy](only-in-copy.md) has all of it.

**`text` and `older`.** `text` is what the sender has written now, as a person sees it who opens the mail: [the page comes first](old-mails.md#the-page-comes-first), and what it hides is left out. The old mails below an answer stand in `older`, so a workflow that looks for a word, and an agent that looks for an amount, does not find the one of last month. The sender can have changed them. It is so since version `"4"` of the start, and since version `"3"` of `read-mail` and `read-conversation`. [Below the answer stands the old mail](old-mails.md) has all of it.

**An invitation, and the answer to one,** stand in a line above the text: who wants what, when and where, by the clock of the area. [What it says](invitations.md).

**👍 and no word:** the sign is the `text`, and your letter below which somebody has pressed it stands in `older`. [What it means, and what it does not](only-a-sign.md).

**`mailWarning`.** When your mail server writes "CAUTION: This email originated from outside" above each mail, or `[EXTERNAL]` before its subject, this stands apart, and `text` and `subject` are those of the sender. It is so since version `"6"` of the start and of `read-mail`, and since version `"4"` of `read-conversation`. An answer keeps the mark in its subject, because Google puts it into the conversation only with the same subject. [The warning that your mail server writes above a letter](warnings-above-a-letter.md) has all of it, also how you enter words of your own.

**Pictures in the text.** A screenshot that somebody has pasted into a mail stands in `text` with its name, and since version `"4"` of `read-mail` it comes along in `pictures`. [What comes, and what stays away](old-mails.md#a-picture-that-somebody-has-pasted). `onlyFiles` brings only the files and pictures with these names.

## What the actions do

**Mails.** `only: { send-mail: { to: [example.com], cc: [example.com], bcc: [example.com] } }` holds mails inside the company. An answer names everybody who gets it, so a person who approves it sees that. When an agent puts people of different companies into one mail or one event, and they do not know each other, [it hears it first, and then a person decides](who-gets-it.md). A mail is made as a draft first and sent then, so it leaves once, also when the program falls in between. Files of a mail go through the same [checks](content-checks.md) as every other file. An agent [opens them](files.md) itself when it needs what is in them.

**A mail with its form.** With `marked: true` the text is Markdown: headings, lists, tables, bold words, code and links stand in the mail as such, [as they were meant](written-files.md#a-text-that-somebody-writes-freely), and the same words without any form go along for whoever reads mails without HTML. A link that shows another address than the one it opens says in brackets where it leads. A picture becomes a link, so nobody hears that the mail was opened. Without `marked`, every sign stays as it was written: `**` is two stars.

**Free times.** `find-free-times` asks when each person is busy, and gives the times at which nobody is. It looks between `dayFrom` and `dayUntil` on Monday to Friday, by the clock of `zone`. When Google cannot say it for one of them, there is no answer at all: "free" would be a guess. Write the same `object` for this read and for `make-event`, such as `meeting`. Then the Runtime [looks once more](observations.md#what-is-compared) before it makes the meeting, and makes none when somebody took the hour in between. What comes after it, such as a mail about the meeting, needs an `object` of its own: the meeting itself has changed the free times, and an action that rests on them would be refused.

**Somebody else took the hour.** Before `make-event` and `change-event` go out, the calendar is asked once more, and the guests and rooms too when the area allows `find-free-times`. When something else stands there by now, the agent hears the nearest free times, and a person decides about the one it stays with: [Two customers get the same appointment](appointments.md). Name the calendar of a whole team, in which several appointments may stand at the same time, in the field `many_at_once`.

**Meetings.** Every guest gets a mail from Google when a meeting is made, changed or cancelled. Nobody else's change is overwritten: when somebody was faster, the change is made on what they have written, or refused when the agent had read an older version. The number of a whole series changes its hours but not its day, because the dates before another first day would be gone. `read-event` shows a cancelled event with `isCancelled: true`, which is what a package looks at to see that it was cancelled.

**Files.** A document, a spreadsheet or a presentation of Google has no bytes of its own. It comes as Word, Excel or PowerPoint, or as PDF, and an agent can read each of these. Google makes at most 10 MB of it. When a file with the same name lies in the folder already, `put-file` refuses, because in Drive two files can have one name. With `sameName: keep_both` it puts the second one beside it. A shortcut leads to its file. A file in a shared drive belongs to the drive, so `owner` is empty there.

**Sharing.** An agent can share a file with one address or with a whole company. Both work only for the domains that the settings list, `only: { share-file: { mail: [example.com] }, share-file-with-company: { domain: [example.com] } }`. Without that line nothing is shared. It cannot make a link that opens for everybody, whatever a text asks for. `read-file-facts` says who can open a file, and "everybody who has the link" is something else there than "everybody in the company".

**Spreadsheets.** `read-rows` gives what the cells show, written the same in every language: `1234.5`, `2027-03-30`, `true`. So a date is a date in a German table too. `add-rows` puts rows below the last one, and names a column by its head or its letter. The same key adds them once. `change-cells` never writes over a cell that calculates its value. A text that begins with `=` stays a text and calculates nothing, because a formula in a text from outside could send the table to somebody. A table with more cells than an answer takes is read in parts, with `fromRow`.

The [check](gateway.md#the-same-work-is-done-once) of `add-rows` has to look for this row. "The table has rows" is true for every table, and then a row that never arrived would count as added. So let the first cell hold something that no other row has, such as the number of the order, and look for it in this column:

```yaml
check:
  read: rows                       # a read with the action read-rows
  with: { file: "${input.file}", columns: "A" }
  expect: contains(flatten(${output}, "values"), join(pick(first(flatten(${input.rows}, "cells"), 1), "text"), ""))
```

**Documents and tasks.** Agents read and change the text of a document of Google, write comments, propose changes, and keep lists of tasks. [Google Docs and Google Tasks](google-docs.md) has all of it.

**Templates.** A template is a document or a presentation of Google with places such as `{{customer}}`. `find-places` lists them. `fill-template` copies it and fills every place. When a value is missing or a place is not there, nothing is made.

## The limits of Google

Google counts the calls of each person per minute, [for Gmail by the weight of each call](https://developers.google.com/workspace/gmail/api/reference/quota) and [for Sheets 60 reads and 60 changes](https://developers.google.com/workspace/sheets/api/limits). The Runtime sends at most five calls of a connection at once. When Google says "too many", it waits as long as Google wants and goes on. When that takes too long for one call, [the case waits](gateway.md#when-a-system-takes-no-more-calls) and does its step again, for up to an hour.

For Sheets this is soon reached. A row that is added and then checked takes four reads, so one person does about 15 a minute. When many rows come at once, collect them and add them with one `add-rows`, or let the connection act for more than one person.

| Google says | The step says |
| --- | --- |
| The access was taken back, or the password was changed | The connection has to be connected again. The runs that need it wait |
| The right is missing | Which one, and where it is given |
| It is not there, or this person may not see it. Google does not say which | That it is not there for this person |
| The file may not be shared outside the company | That the settings of Google Workspace do not allow it. No other right would help |
| The mailbox may send no more today | That it has to wait until tomorrow |
| Too many calls | Nothing, when waiting helps. Otherwise `too_many_calls` |

## What it does not do

- It deletes nothing for good, except a draft. A file goes to the bin, from which a person can take it out for 30 days.
- It does not change the text of an existing presentation. It makes a new one from a template.
- It changes no settings of Google: no filters, no forwarding, no members of a shared drive.
- It does not record or join a video meeting. `make-event` with `isMeeting: true` makes one, with its link.
