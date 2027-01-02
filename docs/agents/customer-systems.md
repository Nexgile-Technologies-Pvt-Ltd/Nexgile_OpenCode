# Systems for customers and tickets

This page says how an administrator connects each system for customers and tickets of the [ready connections](ready-connections.md), what a package can do there, and what the system does not say by itself. All of them were tried with [made-up copies](made-up-apps.md) only. The checks with real accounts are on the list in [#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960).

## What holds for all of them

- **An answer to the customer and a note for colleagues are two actions.** So one can need an approval while the other is free, and nobody can turn a note into an answer with a value in a field.
- **One case, once.** Each new record carries the number of its attempt. When an answer gets lost, the Runtime looks for this number and does not send it again. Where the system can tell, a change that was lost is found in the same way.
- **What somebody writes stays a value.** Quotes, wildcards and words such as `status:open` in a search field are looked for as they stand there. They are never a command.
- **A text with its form.** With `marked: true`, the text of an answer, a mail or a note is Markdown: headings, lists, tables, bold words and links arrive in HubSpot, Freshdesk, Intercom, Salesforce, Dynamics 365 and Instantly as such, [as they were meant](written-files.md#a-text-that-somebody-writes-freely). Where a system keeps the words alone beside it, they stand there without signs such as `**`. A link that shows another address than the one it opens says where it leads. Without `marked`, every sign stays as it was written, as before. An agent [hears of it](as-it-arrives.md) before such a text goes out. Zendesk reads Markdown in every text, so there the connection sees to what was meant without being told.
- **What people see.** Where a mail has a page, its text is what stands on it, with struck words as `~~90~~` and nothing of what is hidden ([the page comes first](old-mails.md#the-page-comes-first)).
- **What a customer writes now, and what stood there before.** In Salesforce, Dynamics 365, Freshdesk and HubSpot, `text` of a message is what its sender has written, and the old mails below an answer stand in [`older`](old-mails.md). Zendesk takes them away itself.
- **What your own mail server writes above a letter from outside,** such as "CAUTION: This email originated from outside" or `[EXTERNAL]` before the subject, stands in [`mailWarning`](warnings-above-a-letter.md) in the same four systems. So it is not taken for the customer's words.
- **A number in the writing of the customer.** "K 4711" finds no `K-0004711`. An agent that found nothing hears how else the number, the name or the telephone number can be written, and a workflow brings it into your form first: [the same number, written in another way](written-otherwise.md).
- **The fields that your company has added** come in the field `more`, by their names. A package gets those that it names. One that the account may not see is missing, with a sentence about it in the record of the run, and is never empty. How a package names them: [fields that a company has added](ready-connections.md#fields-that-a-company-has-added).
- **A choice that does not exist** is refused before anything leaves, with the choices that do.
- **Nobody overwrites a colleague.** When an action follows a read, it can carry the version that was read. When somebody was faster, nothing is changed and the step says so.

## Two records that became one

Somebody finds that C-17 and C-42 are the same customer and merges them in the system. One number is left. A run that began before, a workflow that waits for an approval, or an order from another program still has the other one. What happens then, in Salesforce, Dynamics 365 and HubSpot:

| The run wants to | What happens |
| --- | --- |
| read the old number | It gets the record that is left, with the new number in it. The record of the run says: "The record "17" was merged into "42" in Salesforce. This is the one that is left." The agent reads this sentence too |
| change the old number | Nothing is changed. The step fails with the code `merged_into`, and its words name the new number: "… Nothing was changed. Read "42", the one that is left, and decide with what stands there." |
| change it after a person said yes | The yes was for the record that the person saw. It is not one for the other record, so the same holds: nothing is changed. When the action follows a read, the run reads again, gets the record that is left, and asks the person again, with its new number |
| link something to the old number, or name it in a field | The same as a change: refused, with the new number |
| find all records of a list | A record that is gone is not in the list, as before |

An agent in a conversation or in a workflow is told what to do next: take the new number, read it, and begin again with what stands there. It does not try the old one a second time.

- **Merged and deleted are two things.** A number that somebody has deleted is `not_found`. Only one that lives on in another record is `merged_into`.
- **Several times.** When 17 went into 42 and 42 into 99, the run gets 99. After five steps, or when the system sends it round in a circle, the Runtime stops and the first answer of the system counts.
- **The start "two records were made one"** (`records-merged`) begins a run for each pair, with the number that is gone, the one that is left, its name and when it was. A workflow with it can bring the number in order in your own systems.
- **What agents remember** stands at the old number until somebody brings it over: [memory](memory.md#when-two-records-of-one-customer-were-made-one).

How each system says it, and where it says nothing:

| System | How the Runtime knows | What it does not know |
| --- | --- | --- |
| Salesforce | The record that lost is in the recycle bin for 15 days, and its `MasterRecordId` names the other one. Accounts, contacts, leads and cases can be merged | After 15 days, or when somebody has emptied the bin, the number is `not_found` |
| Dynamics 365 | The record that lost stays, closed, with the number of the other one in `masterid`. So the Runtime looks there before each change: Dynamics itself would take the change, into a record that nobody opens any more | Nothing. Accounts, contacts, leads and cases can be merged |
| HubSpot | HubSpot itself answers to the old number with the record that is left. So the Runtime compares the number in the answer with the one that it asked for, and looks before each change | An action for many records at once (`change-many`) has the numbers that became others in its own answer |
| Zendesk, Freshdesk | It does not. After a merge the old ticket is closed, with a note in words. We have found no field in their documents that names the other one | The old number is read as a closed ticket |
| Intercom | It does not. Its documents have a list of the merges at the contact that is left, and say nothing about what it answers to the number that is gone | What becomes of the old number: the answer of Intercom counts |

An entry of the catalogue says it with `merged`: which fields of an input hold a number of this kind, where the answer shows another number, and the function that asks the system what became of one. [Ready connections](ready-connections.md) has the format.

## Has somebody answered already

Right before an answer goes to a customer, the Runtime asks the system who of the company has written to them since the work began. When somebody has, [the answer does not go out like this](observations.md#when-somebody-else-has-answered-the-customer). An action of these systems does so by itself, also in a release that was made before:

| System | The actions | What counts as an answer | What to know |
| --- | --- | --- | --- |
| Google Workspace | `answer-mail` | A mail in the same conversation to one of those who get ours: from this mailbox, or from a colleague with an address of the same domain | Only what has come into this mailbox. When a colleague answers from an address of their own and leaves this mailbox out of it, nobody sees that |
| Microsoft 365 | `answer-mail`, `answer-all`, also from a mailbox that the action names | The same | The same. The newest 200 mails of a conversation are looked at |
| Zendesk | `answer-customer`, `answer-with-macro` | A public comment of anybody who is no customer. What a trigger or an automation writes does not count | |
| Freshdesk | `answer-customer` | A public answer of an agent. A mail that was passed on to somebody else does not count | Who it was is named only when the key may read the agents. Nobody can tell it for a ticket with more messages than the Runtime reads |
| Intercom | `answer-customer`, `answer-ticket` | What a colleague or Intercom's own agent has answered. What a bot writes by itself does not count | |
| HubSpot | `answer-customer` | What has gone out in the conversations of the ticket, by hand, with another program or from HubSpot's own agent. What HubSpot writes by itself, and what could not be delivered, does not count | The newest ten conversations of the ticket |
| Salesforce | `answer-case` | A mail from the case to its customer, and a public comment that a user of your company has written | |
| Dynamics 365 | `answer-case` | A mail of the case that has gone out to its customer | |
| Instagram | `answer-message` | What the account has written to this person, in the app or with another program | Instagram does not say who it was |
| Instantly | `answer-mail` | A mail that somebody has written by hand in the same talk. What a campaign sends does not count | |

All of it is read with the rights that the action has already. It was tried with [made-up copies](made-up-apps.md) only, and the steps to try it with real accounts stand on the list in [#2113](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113).

## The pictures and files of a ticket

"This comes up when I pay", and below it a screenshot. An agent that does not know of it asks the customer for what stands in front of every colleague. So the text says where somebody has put a picture, and by which name: `[image: image.png]`.

- **The messages of a ticket** say it in all these systems.
- **The ticket itself, and what starts a run,** say it in Zendesk and Freshdesk, and in the conversations of Intercom. So do the starts with a new mail of Salesforce and Dynamics 365. HubSpot gives the text of a ticket without a word about its pictures: there, read the conversation of a ticket before you answer it.

**One action brings them.** "Read the files of a ticket" (`read-files`) of Zendesk, Freshdesk, Intercom and HubSpot gives the files and the pictures of all messages, the newest message first. Intercom has a second one for its tickets, `read-ticket-files`, which also brings what the customer has put into the form.

| Field | What it holds |
| --- | --- |
| `name` | Its name. The text of its message says `[image: name]` where a picture stands. Freshdesk tells nobody the name of a pasted picture, so there it is a `picture` |
| `message` | The number of its message. `first` is the one with which the ticket began, where the system gives that one no number |
| `isInText` | Whether it is a picture that stands in the text, or a file beside it |
| `type`, `size`, `at` | Its kind, its size in bytes, and the time of its message. HubSpot knows the kind and the size only of a file that came along |
| `file` | The file itself. An agent reads it [like every other file](files.md), and the words in a picture [are recognised](files.md#scans-and-photos) |

- **At most 20 come at once,** and 100 MB together. A sentence says how many more there are. `message` takes one message, `onlyFiles` the files with these names, and `withFiles: false` only says what is there.
- **The logo below a mail stays away,** [as in a mailbox](old-mails.md#a-picture-that-somebody-has-pasted). It comes when `onlyFiles` names it. A picture on a foreign server is not loaded, because its owner would see that somebody has opened the mail.
- **One that does not come is still named, with the reason:** somebody has deleted it, it is larger than the area allows, Zendesk has found malware in it, or HubSpot keeps it as a sensitive file.
- **The place where the files lie hears nothing of your sign-in.** The address of a file holds the right to it and ends after a while, so it stands in no answer and in no record.
- **Salesforce and Dynamics 365** say with "List the files" which ones there are, also those of mails, and "Read a file" brings one. In the text of a mail, a picture has the name that the mail program gave it, or is a `picture`.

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
- **Files.** When your Zendesk asks for a sign-in to open an attachment, the account of the connection needs to see the ticket. "Read the files of a ticket" looks at the last 1,000 messages.

## HubSpot

```yaml
crm:
  kind: app
  settings:
    app: hubspot
    sign_in: key                                           # or area, person
  secret: { env: CRM_SECRET }
```

**First, a property for the mark.** HubSpot has no place where a program can write the number of its attempt. So an administrator of HubSpot makes one property, once for each kind of record that the agents make: contacts, companies, deals, tickets, products, line items, quotes, and the kinds of the company itself. Until it is there, an action that makes a record is refused before anything leaves, and says this. Everything else works without it.

1. In HubSpot, open "Settings", "Properties", and choose the kind of record.
2. Make a property with the type "Single-line text". Its internal name has to be `nexgile_attempt`.
3. Turn on "Require unique values for this property". This cannot be turned on later. HubSpot allows ten such properties for each kind of record.
4. The Runtime sees the new property after a minute at the latest.

Nobody has to look at this property, and nobody has to fill it in. Take it off the forms for colleagues.

**Signing in**

| `sign_in` | The secret | Whose work it is |
| --- | --- | --- |
| `key` | The access token of a private app | The app. It sees what its scopes allow, in the whole account |
| `{ area: { client_id } }` | The client secret of an app with OAuth | The app, after one administrator has agreed |
| `{ person: { client_id } }` | The client secret of an app with OAuth | Each person, with the rights that they have in HubSpot, when the app has `isUserLevel: true` in the `config` of its `app-hsmeta.json`. **Without this line everybody who agrees can see and change what the app may in the whole account.** An app that is there already cannot be changed to it: make a new one |

**Its rights** are the scopes `crm.objects.<contacts, companies, deals, tickets>.read` and `.write`, `crm.objects.owners.read` for the list of colleagues, `conversations.read` and `conversations.write` for the conversation of a ticket, and `files.ui_hidden.read` for its files. HubSpot keeps every file of a conversation as a hidden one, and without this right it says that there is none. Notes need the scopes of contacts too. Choose those that the chosen actions need: the page of the connection lists them. Some scopes exist only in a larger plan, such as the one for the kinds of records that a company makes itself (Enterprise). An app with OAuth asks for these beside the others, so an account without the plan can connect too, and the page says which right is missing where. In `app-hsmeta.json` they belong under `optionalScopes`, and all others under `requiredScopes`.

**What it can do**

| Part | What is in it | What it needs in HubSpot |
| --- | --- | --- |
| Contacts and companies, deals, tickets | Find, read, make, change, notes, the conversation of a ticket | |
| Products and quotes | The product library, the lines of a deal or a quote, tax rates, a whole quote from a deal, its link for the customer | Quotes with approval and signature: Revenue Hub |
| Campaigns and emails | Campaigns with their numbers, marketing emails with a second version for a test, the numbers of an email, sending and stopping it | Marketing Hub. That a program sends one: Marketing Hub Enterprise |
| Many at once | Read, make, change or archive up to 1,000 records in one step | |
| Any kind of object | Find, read, make, change, archive and join records of every kind, also of those that the company has made | Own kinds: Enterprise |
| Around a person | Calls, meetings, emails and tasks, lists, answers of surveys, forgetting a person, forms | |
| Fields and pipelines | The fields of a kind, and the stages of a pipeline | |

**What to know**

- **An answer to a customer goes out in the name of a colleague.** HubSpot takes no message from a program. It is the colleague who has the conversation, or the one whose number stands in `user`. "Find colleagues" gives this number. The answer goes to the customer who wrote last, in the same way as they wrote. A ticket in which no customer has written has no conversation, so nothing is sent.
- **Stages have numbers.** "List the stages of tickets" and "List the stages of deals" give them with their names. A stage of another pipeline is refused.
- The search needs some moments until it knows a new or changed record. To read a record that was just made, use its number.
- **Two people at once.** A change that follows a read is refused when somebody else was faster, and nothing is overwritten. HubSpot itself takes no such condition, so the connection looks at the record once more right before the change. Only what somebody writes in the moment between this look and the change is not noticed. A change that follows no read writes its fields, whatever stood in them. Fields that it does not name stay as they are.
- A change that was lost is found by looking whether its values stand there. When they do, it counts as done, whoever wrote them.
- A second contact with the same mail address is refused, and the answer has the number of the first one.
- **Starts** ask the search every five minutes. For events at once, add webhooks for `ticket.creation`, `ticket.propertyChange` and the same of deals and contacts to the app with OAuth, with the address that the Console shows. HubSpot signs them with the client secret, so the connection needs no other one. A connection with `key` does not know this secret, so its starts only ask.
- HubSpot takes 100 calls in ten seconds, five searches in a second, and a number of calls each day that depends on the plan. All programs of the account share the last one.
- A deleted record can be brought back for 90 days, on the page of its kind under "Actions", "Restore records".

**Quotes**

- "Quote for a deal" takes the lines, the contacts and the company of the deal, or those that the step names. It is a draft that only colleagues see. When HubSpot refuses one of the lines, the quote is taken away again, so no half of a quote stays there.
- HubSpot counts the sums. Each amount in an answer is a text with the decimals of its currency, so nothing is rounded a second time: a line has its price, its discount, its net amount, its tax and its total. A tax rate is named by its number from "List the tax rates". One that is not used any more is refused before anything leaves.
- Before "Share a quote with the customer", a person sees every line, the sums and who gets the link, and says yes to exactly this. When somebody has changed the quote since, a person is asked again. Where the account wants a colleague to approve quotes, HubSpot asks that colleague, and the answer says that the link is not there yet.
- A shared quote does not change. "Take a quote back" makes it a draft, and then its link opens nothing. What a customer has accepted or signed stays.

**Many records at once**

- Each record of the list comes back with what became of it: done, refused with the field that is wrong, not there, or not sent. One wrong record does not hold up the others. Each step sends 100 records in one request, so 1,000 records take ten, and some more when HubSpot refuses a part without naming which record it was.
- The same list once more, in the same run or after an answer was lost, sends only those that are left. A record is made or changed once.
- When HubSpot takes no more calls for the moment, the step waits a few seconds. When the calls of the day are used up, it stops, says how far it came, and the rest goes on with the next try.
- What each record had before is not in the answer. "Read many" with a time in `asOf` gives the values of that time, and a second step writes them back. Records that were made are archived again, and archiving many always waits for the yes of a person.

**A marketing email**

- It goes to exactly the people that a person has seen before the yes, or to nobody. For that, the step puts them into a list of its own, whose name begins with "Nexgile", and sends the email to this list. Whoever has said no to this kind of email, cannot be reached, or has not agreed where the account asks for it, is left out, and the person who says yes sees how many and why. When one of them says no between the yes and the sending, nothing goes out, and a person is asked again.
- An email that was sent cannot be called back. One that is planned for later can be stopped.

**Forgetting a person** deletes the contact for good, with everything that HubSpot keeps about them (the call for it is the one for the GDPR). Nobody can bring it back, not even HubSpot. So a second person always says yes, and no setting of the connection changes that. The administrator of the area first has to allow this action by its name.

**Starts for everything else.** "A record was made" and "A record was changed" work for each kind, with conditions. "Two records were joined" compares the joins of the 5,000 records that were changed last, because HubSpot does not say when a join was made: with a webhook for `<kind>.associationChange` it is told at once. "A form was sent in" gives what was filled in.

## Freshdesk

```yaml
desk:
  kind: app
  settings:
    app: freshdesk
    sign_in: key
    fields: { site: acme }                                 # acme in acme.freshdesk.com
  secret: { env: DESK_SECRET }
```

**First, a field for the mark.** Freshdesk has no place where a program can write the number of its attempt. So an administrator of Freshdesk makes one ticket field, once. Until it is there, "Make a ticket" is refused before anything leaves, and says this. Everything else works without it.

1. In Freshdesk, open "Admin", "Ticket Fields", and add a field of the type "Single-line text".
2. Its label for agents has to be `nexgile_attempt`. Freshdesk then calls it `cf_nexgile_attempt`.
3. Do not make it required, and do not show it to customers.
4. The Runtime sees the new field after a minute at the latest.

**Signing in.** Freshdesk knows only a key. It belongs to one agent and may do what the roles of this agent allow. Make a [service account](https://developers.freshdesk.com/api/#service-accounts) for the agents: it needs no paid seat, nobody can sign in with it on the website, and it holds two keys while you replace one. Its scope of tickets and its groups say which tickets it sees.

**Its rights** are the ones of its roles. Give it a role with the rights that the page of the connection lists, and no role of an administrator. "Delete a company" and "Delete a customer" need rights of their own there.

**What to know**

- **Its search does not know words.** "Find tickets" looks by status, priority, type, tag, colleague, group and day, needs a few minutes until it knows a new or changed ticket, and gives at most 300. "Find the tickets of a customer" knows a new one at once.
- A ticket that is older than 30 days is left out by Freshdesk when nobody names a time. The actions here always name one, so nothing is left out without a word.
- **Prepared answers have gaps**, such as `{{ticket.requester.name}}`. Freshdesk fills them in only on its own pages. An answer that still has one in it is refused before it goes out.
- **An answer that was lost** is found by its text. When the account of the connection has written another text to the ticket since then, nobody can say whether it is the same one, so a person is asked and nothing is sent once more. Give the agents an account of their own, and this stays rare.
- A status that your company has made has a number. It stands in the output of a ticket, and goes into the same field of a change.
- **Two people at once.** A change that follows a read is refused when somebody else was faster, and nothing is overwritten. Freshdesk itself takes no such condition, so the connection looks at the record once more right before the change. Only what somebody writes in the moment between this look and the change is not noticed. Freshdesk knows its times to the second, so two changes in the same second are not noticed. A change that follows no read writes its fields, whatever stood in them. Fields that it does not name stay as they are.
- A mail address and the name of a company are there once. A second one is refused.
- A deleted ticket or customer can be brought back, also by an action. A deleted company cannot.
- **Starts** ask every five minutes. The automations of Freshdesk can call an address, but they sign nothing, so nobody could tell who has called.
- Freshdesk takes 100 to 700 calls in a minute, by the plan, for all programs of the account together.

## Intercom

```yaml
desk:
  kind: app
  settings:
    app: intercom
    sign_in: key
    fields: { region: api.eu }                             # api (USA), api.eu (Europe) or api.au (Australia)
  secret: { env: DESK_SECRET }
```

**Signing in.** Make an app of your own in the [Developer Hub](https://app.intercom.com/a/apps/_/developer-hub) of your workspace and take its access token. Intercom's sign-in on a page is for programs that reach the workspaces of other companies, so it is not here. The token belongs to the colleague who installed the app or who last made a new token: it reaches the conversations that this colleague may see, and answers go out in this name. Give the agents a colleague of their own.

**Another name.** An answer, a note and a change take `colleague`, the number of another colleague. The package says which, so whoever checks it sees it.

**Its rights** are chosen in the app under "Authentication". The page of the connection lists what each action needs.

**What to know**

- **The search needs minutes.** Intercom says so for customers, and does not say it for conversations and tickets. "Find …" may not know what was made a moment ago. "Read …" always does.
- **An answer that was lost.** Intercom takes no number of ours. A message is found by its text, a ticket by its kind, its words and the second in which the attempt began, and a customer by the mail address. A ticket and a customer without a number of your own are looked for with the search: for ten minutes after the attempt nobody can say that they were not made, so the step waits. When the account has written another text into the same conversation since then, a person is asked.
- **Two tickets of the same kind with the same title and the same text**, begun in the same second, look like one. Write something into the title that tells them apart, such as the number of the case.
- **Every kind of ticket has fields and states of its own.** "List the kinds of tickets" gives the numbers of both. "Read a ticket" and "Change a ticket" need the number of the kind, and refuse another one before anything is changed.
- **Words of a conversation.** Every word has to stand in the first message, as a whole word. At most 15 conditions fit into one question.
- **An answer opens a closed conversation again.** A note does not, and neither does assigning it.
- **Prepared answers have gaps**, such as `{{user.name}}`. Intercom fills them in only on its own pages. An answer that still has one in it is refused before it goes out.
- **Making a company that is there** would change it over there, without a word. So the action looks first and refuses. Intercom's search and its pages show a company only once a customer belongs to it. "Read a company by your own number" always finds it.
- **Two people at once.** A change that follows a read is refused when somebody else was faster, and nothing is overwritten. Intercom itself takes no such condition, so the connection looks at the record once more right before the change. Only what somebody writes in the moment between this look and the change is not noticed. Intercom knows its times to the second, so two changes in the same second are not noticed. A change that follows no read writes its fields, whatever stood in them.
- A deleted customer, company or ticket cannot be brought back.
- **Starts** ask every five minutes. Intercom can call an address too, but signs its calls with SHA-1 only. An answer or a note of an agent changes a conversation as well: a workflow that starts with "A conversation was changed" and writes into the same conversation would start itself again. Let it start only for a state, a team or a colleague that its own work changes. After 20 runs [in a row](starts.md#runs-in-a-row), the next one waits for a person.

## Salesforce

```yaml
crm:
  kind: app
  settings:
    app: salesforce
    sign_in: { program: { client_id: the-consumer-key } }  # or area, person
    fields: { site: acme }                                 # acme in acme.my.salesforce.com, acme--test.sandbox for a sandbox
  secret: { env: CRM_SECRET }
```

**Signing in.** An administrator of Salesforce makes an [external client app](https://trailhead.salesforce.com/content/learn/projects/build-integrations-with-external-client-apps/create-and-configure-an-external-client-app): in "Setup", "App Manager", "New External Client App". New "connected apps", which older guides describe, are turned off by Salesforce. The consumer key is the `client_id`, the consumer secret is the secret.

| `sign_in` | Turn on in the app | Whose work it is |
| --- | --- | --- |
| `{ program: { client_id } }` | "Enable Client Credentials Flow". Then choose the account in its policies, under "Run As" | The account under "Run As". Give the agents one of their own, with the licence for integrations |
| `{ certificate: { client_id, user } }`, with the private key as the secret | "JWT Bearer Flow", with the certificate. In its policies, "Admin approved users are pre-authorized", and a permission set for the account | The account whose user name stands in `user` |
| `{ area: { client_id } }`, `{ person: { client_id } }` | The address that the Console shows as the callback, "Require Secret for the Web Server Flow", and PKCE, which the Runtime always sends | Whoever agrees on the page of Salesforce: one administrator for the area, or each person |

With the policies that Salesforce asks for since Winter '27, an agreement ends when nobody has used it for 30 days. Then the person agrees again.

**Its rights.** The app needs the scope `api`, and for the second way also `refresh_token`. This scope opens everything that the account may do. So the account itself says what the agents see and change: its profile and its permission sets name the kinds of records, the records and each field. Give it what the chosen actions need, "API Enabled", and nothing for administrators.

**What to know**

- **A field that the account may not see** is missing in the answer, and the record of the run says so. A field that it may see and not change is refused before anything leaves. Somebody who takes a field away from the account needs to do nothing here: the Runtime asks for the list of fields again when Salesforce refuses a call.
- **Your own rules hold.** Salesforce checks its validation rules, its required fields and its rules for doubles, also for the agents. The step says in the words of your rule what is wrong. With `allowDouble: true` a new record is made although another one looks the same. With `byRules: true` your rules for assignment say who gets a new case or lead.
- **Forms (record types)** have choices and required fields of their own. `form` takes the name of one, and "List the forms of a kind of record" gives them. A name that is not there is refused, with those that are.
- **Any kind of record**, also one that your company has made, has the five actions "… of any kind", with its API name, such as `Machine__c`. The field `only` in the settings of the connection holds a package to those that you name.
- **An answer goes to the customer of the case**, or to the address from which the case came. The package cannot name another one. Salesforce keeps the mail at the case, and what the customer writes back comes there too when your company uses "Email-to-Case".
- **A comment is no mail.** "Write a note" is for colleagues. "Write a comment for the customer" shows on your pages for customers, and sends something only when your company has set this up.
- **An answer that was lost.** New records, files and tasks carry a key, and Salesforce makes only one record for it. A mail and a comment are found by their text. When the account has written another one to the same case since then, a person is asked and nothing is sent once more.
- **Two people at once.** A change that follows a read is refused when somebody else was faster. Salesforce compares times to the second, so two changes in the same second are not noticed.
- **The search** looks for words in the title or the name of a record, and for conditions on every field that can be searched. Long texts cannot. It knows a new record at once.
- Files have at most 20 MB.
- **A report gives the same sums as in Salesforce**, because Salesforce counts it. `run-report` waits about 14 seconds. A longer one answers `isReady: false` with the number of the run, and the next call with this `run` fetches it, for 24 hours. At most 2,000 rows come, `isCut` and a note of the record say when there are more, and the sums count all of them. With `withoutRows: true` only the sums and the groups come. Own filters, a range of days (`THIS_QUARTER`) and days from and to hold for this one run and change nothing in the report. "Read how a report is made" names the columns. A cell that stands for a record says its number, so the next step can take it. Salesforce runs 1,200 reports an hour for a company, and one run costs four calls. A report that joins several blocks is refused: run its parts. In a package, give the read of a report a business object of its own: before an action, the Runtime reads the objects of the decision once more and compares them, and the number of a report's run is another one each time.
- **Campaigns.** The user of the connection needs the box "Marketing User" and the right to change campaigns, which an administrator sets at the user ([who is in a campaign](https://developer.salesforce.com/docs/platform/object-reference/references/standard-objects/object-campaignmember.html), read on 30 December 2026). `add-to-campaign`, `change-state-in-campaign` and `take-out-of-campaign` take up to 200 contacts and leads at once. One that Salesforce refuses stops nobody else: the answer names each with the reason. Nobody comes in twice, and nobody who was there is said to be new, also when the answer of Salesforce was lost and the step went once more. Every campaign has states of its own; `read-campaign` lists them, and another one is refused, because Salesforce would take the word and count it for nothing.
- **Emails to contacts and leads.** `send-email` and `send-email-from-template` send each person a mail of their own, up to 200 at once, in the name of the account or from an address that is set up for the whole company. Before anything goes out, a person can see each finished text with its values, who gets it, and who is left out and why: whoever wants no mail ("Email Opt Out"), whose mail comes back, who has no address, who is not there, and a second record with the same address. Exactly what was seen goes out, also when somebody changes the template meanwhile. To more than one person it waits for a yes, whatever the package says. Salesforce writes each mail down at the person and at the record, and there we look when an answer was lost, so nobody gets it twice. A mail to a lead is written down only at the lead.
- **Templates.** Both kinds work, `{!Contact.FirstName}` of the older pages and `{{{Recipient.FirstName}}}` of the newer ones, with the values of the person, the sender, the company and the one record that the mail is about. Salesforce says each value as it writes it itself ([renderEmailTemplate](https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/sforce_api_calls_renderemailtemplate.htm), read on 30 December 2026). It stands in the page as text, so nobody can put a link into your mails by filling in a form. A template with a letterhead, with a page of code (Visualforce), a formula or a condition is refused, because only Salesforce itself can send it, and `read-email-template` says so before.
- **How many mails go out in a day** Salesforce counts for the whole company ([limits, `SingleEmail`](https://developer.salesforce.com/docs/platform/api-rest/guide/resources-limits.html)). When there is not enough room for all of them, nothing is sent and the answer says how many are left.
- **What was somewhere else.** `write-down-email` and `write-down-call` note a mail or a call from another program at the person and at the record. `delete-written-email` takes back only what an agent has written down. With a lead there can be no other record.
- **Products of a deal.** They all come from one price book, in the currency of the deal. A deal gets its price book with its first product: name it then in `priceBook`, when your company has several. `find-products` with the deal shows what can go in, at the price that holds there. The amount of the deal is then the sum of its products, and Salesforce ignores another amount. With another quantity, `change-line-item` keeps the price of one, while Salesforce by itself would keep the sum. A product that comes in parts over time (a schedule) keeps its amounts: change the schedule in Salesforce.
- **A copy of a deal** has all its fields and products, and belongs to the same person. A closed deal needs a `stage` for its copy, or it would count as won once more. When an answer is lost in the middle, the next try waits a minute, looks which products are there, and adds only the others.
- **A lead becomes a customer** with `turn-lead-into-customer`. The account needs the right "Convert Leads", and "Edit" and "Create" for companies, contacts and deals, which an administrator of Salesforce gives it ([convertLead](https://developer.salesforce.com/docs/atlas.en-us.api.meta/api/sforce_api_calls_convertlead.htm), read on 30 December 2026). Before anything happens, it looks for a company and a contact that are there: by mail address, by name and phone, by the website that goes with the mail address, and by the name of the company without "GmbH", "Inc." and the like. When there is one, it refuses and proposes it, so nobody becomes a customer twice by mistake. `find-customer-for-lead` shows all of them with the reasons, also those that are only worth a look. A person says yes before it happens, sees what is taken, what is made and who gets it, and nobody can take it back. When something of this has changed since the yes, nothing happens.
- **Records change hands** with `hand-over-records`: up to 200 at once, of up to ten kinds, also your own. Each is there in the answer, with whoever had it before, or with the reason why it was refused. Only the records that you name change hands. The contacts and deals of a company do not come along, so name them too. `give-records-back` takes it back, and leaves alone what somebody has given to another person since then. `assign-lead-by-rules` leaves the choice to the active rule for leads in Salesforce.
- **Tasks and events.** `find-tasks` takes the days between which something is due, and `finish-task` sets the state that says "done" in your Salesforce. Its answer has the state before, so `change-task` opens the task again. `find-events` finds all that is on in a span of time. An event has either two times or whole days: a whole day has no zone, and the day of the time that you ask with counts. With a new beginning alone, `change-event` keeps the length. Nobody is invited or gets a message by any of this. Salesforce archives old tasks that are done ([`IsArchived`](https://developer.salesforce.com/docs/platform/object-reference/references/standard-objects/object-task.html)), and an archived one is not found.
- **Notes** are those of the list "Notes" at a record. An administrator turns them on under "Notes Settings". `make-note` writes one at a record, where colleagues with a sign-in of the company can read it, and customers in a portal cannot. When it may not stand there, it is deleted again. `change-note` gives back what stood there before, and `put-note-back` writes that with its looks.
- **A contact with several companies** needs the setting "Contacts to Multiple Accounts" under "Account Settings". `join-contact-and-company` adds another company with the roles of the contact there. The first company stands at the contact itself, and `change-contact` changes it.
- **The search by words**, `find-by-words`, looks through companies, contacts, leads, opportunities and cases at once, or through the kinds that you name. Every word has to be there. `Print*` stands for each word that begins like this, and all other signs count as spaces, so a name can be taken as it is written. Salesforce learns of a new record some minutes later, so do not look with it for what was made in the step before.
- **Questions in SOQL.** `ask-in-soql` takes a question in Salesforce's own language, also with sums (`SUM`, `GROUP BY`), records without others (`NOT IN (SELECT …)`) and days such as `LAST_N_DAYS:30`. It only reads, and it is off until the connection says which kinds of records it may read:

  ```yaml
      only: { ask-in-soql: { kinds: [Account, Contact, Opportunity] } }
  ```

  Before a question goes out, the Runtime reads it word by word. Each kind in it has to stand under `kinds`, also behind a dot (`Account.Owner.Name` reads `User`) and in an inner question. Each field has to be one that the account may see. Values of the run belong into `values`, with a colon in the question (`WHERE Name = :company`): there a value stays a value, whatever is in it. The answer has at most 2,000 rows, and `isCut` says that there are more. Where records have several currencies, each amount has its own, and sums are in that of the company.
- **A dashboard** shows its last numbers, each part with the time when it was counted. It is seen with the eyes of the one whom the dashboard names, which the answer says.
- **A deleted record** lies in the recycle bin for 15 days. What belongs to it goes with it.
- **Starts** ask every five minutes, and see only what the account may see. `lead-became-customer` tells once of each lead, with the company, the contact and the deal that came of it. Salesforce keeps only the day of this, so a lead that became a customer earlier on the day on which the start begins to ask can be told of too, when it is changed once more.
- **All programs of your company share the calls of a day.** How many there are goes by your edition and your licences, and stands in "Setup", "Company Information". When they are used up, the runs wait: the page of each run says until when it waits, and nothing of the step has been done by then. The operators hear it once. A start asks 288 times a day, and each action needs one to four calls.

## Dynamics 365

```yaml
crm:
  kind: app
  settings:
    app: dynamics
    sign_in: { program: { client_id: the-application-id } }  # or certificate, area, person
    fields:
      environment: acme.crm4                                 # acme.crm4 in acme.crm4.dynamics.com
      tenant: acme.onmicrosoft.com                           # your tenant in Microsoft Entra ID
  secret: { env: CRM_SECRET }
```

**Signing in.** An administrator registers a program in [Microsoft Entra ID](https://entra.microsoft.com): "App registrations", "New registration", for accounts of your organisation only. Its "Application (client) ID" is the `client_id`.

| `sign_in` | What else to set up | Whose work it is |
| --- | --- | --- |
| `{ program: { client_id } }` | A client secret under "Certificates & secrets", and an [application user](https://learn.microsoft.com/en-us/power-platform/admin/manage-application-users): in the Power Platform admin center, "Environments", your environment, "Settings", "Users + permissions", "Application users", "New app user" | The application user. It needs no licence |
| `{ certificate: { client_id } }`, with the private key and its certificate as the secret | The certificate under "Certificates & secrets", and the same application user | The application user |
| `{ area: { client_id } }`, `{ person: { client_id } }` | The address that the Console shows as a redirect address of the kind "Web", a client secret, and under "API permissions" the delegated permission `user_impersonation` of "Dynamics CRM" (look for "Dataverse") | Whoever agrees on the page of Microsoft: one administrator for the area, or each person |

**Its rights.** Microsoft knows one right for all data here. So the security roles of the account say what the agents see and change. Make a role of its own with the tables that the chosen actions need, and give it to the application user. The role "System Administrator" is too much.

**What to know**

- **The names of fields and tables** are the ones that programs use: `new_serialnumber`, and for a table the one in its address, such as `new_machines`. "List the kinds of records" gives the tables. The names of the columns stand in [Power Apps](https://make.powerapps.com) under "Tables", as "Logical name".
- **A secured column that the account may not see** is missing in the answer, and the record of the run says so. Dynamics 365 itself only shows it as empty. One that it may not change is refused before anything leaves.
- **A choice** comes as its number, and its words come in a field beside it: `new_level: "100000000"` and `new_levelname: Gold`. An input takes either. When two choices have the same words, the number is needed.
- **A field that can lead to several kinds of records** needs the kind in front of the number: `accounts/3f2504e0-…`.
- **The customer of a case** is a person (`customer`) or a company (`company`), never both. The person to ask at the company is its `contact`.
- **Your own rules hold.** Business rules, flows, required fields and the search for doubles work for the agents too. With `allowDouble: true` a new record is made although another one looks the same.
- **A case is resolved, and an opportunity is won or lost, with an action of its own.** A plain change to such a status is refused, because Dynamics 365 would not write down how it ended.
- **An answer goes to the customer of the case.** The package cannot name another address. For a case of a company it goes to the contact of the case, or to the company when it has none. It leaves from the queue to which the customer wrote last, or from the queue in `from`. The account needs the right to send mails as this queue, and the mailbox of the queue has to be set up. A customer with "Do not allow emails" gets nothing.
- **A note is for colleagues.** Dynamics 365 shows a note to customers when its text has `*WEB*` or `*PUBLIC*` in it and your company has a portal. So the action refuses such a text.
- **An answer that was lost.** Each new record gets a number that the Runtime has made, so the same call makes one record, however often it is sent. A mail is made as a draft with such a number, and then sent. When nobody knows whether it has left, the mail itself says so.
- **Two people at once.** A change that follows a read is refused when somebody else was faster, to the single change.
- **The search** looks for words in the title or the name of a record, and for conditions on every field that can be searched. It knows a new record at once.
- **Files** stand in notes. Without a setting of your company, Dynamics 365 takes about 3.7 MB. More than 20 MB do not go from here. "List the files" also gives those that came with a mail.
- **A deleted record** is gone, and what belongs to it goes with it. An administrator can have deleted records [kept for up to 90 days](https://learn.microsoft.com/en-us/power-platform/admin/restore-deleted-table-records).
- **Starts** ask every five minutes, and see only what the account may see. Dynamics 365 could also call an address, but it does not sign such a call, so nobody could know from whom it is.
- **The limits** count for each account: 6,000 calls in five minutes. When they are used up, the Runtime waits for as long as Dynamics 365 says. An action needs one to five calls.
