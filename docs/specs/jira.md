# Tickets from Jira

A company that has worked for years has its requirements, bugs and decisions in Jira. This page is how Nexgile Specs reads
them from there: a Jira project is copied into a Specs project, the copy follows what changes in Jira, and the agent makes
features, requirements and work items from it, group by group. When you want it, work items then
[follow their tickets](#work-items-that-follow-their-tickets), and tickets follow their work items in the fields that you
choose. A ticket can also [give the agent work](../cloud/agents-in-tickets.md). Nexgile **only reads** tickets until an Owner or Admin presses [**Start**](#start) and gives it a token that may write.

Work items of **Azure DevOps Boards** are copied, imported and followed in the same way:
[Tickets from Azure DevOps Boards](azure-boards.md) says what is different there. The same goes for **GitHub Issues** and **GitLab
Issues** ([Tickets from GitHub Issues and GitLab Issues](github-gitlab-issues.md)) and for **Linear** ([Tickets from Linear](linear.md)). An export of **ServiceNow** or **Rally** is imported
[as a file](skills.md#an-export-of-servicenow-or-rally).

The service is the "Tickets from Jira" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#tickets-from-jira). Importing a Jira **file** (CSV, XML
or JSON) works as before, without any connection:
[Import from Jira or old documents](skills.md#import-from-jira-or-old-documents).

## Connect Jira

An Owner or Admin of the organisation connects Jira once, under **Settings, Connections** (the same page as
[SharePoint and Confluence](knowledge.md#connections-to-sharepoint-google-drive-notion-and-confluence)). It works with **Jira Cloud** and with
**Jira Data Center** from version 8.14 on.

1. Press **Connect a system** and choose the kind. **Open the guide** or **Copy its address** and send it to the person who
   runs your Jira: [Connect Jira to Nexgile Specs](connect-jira.md). It opens without an account. They make an account that
   may only read, and send you its token.
2. Enter the address, the token and the day it ends.
3. **Projects** may stay empty: then every project the account sees can be chosen. Name some to make sure that Nexgile
   reads no other.

Nexgile signs in at once and says what does not work. When the account could also change tickets, it says so and asks
before it stores the token.

**A Jira Data Center that only your own network reaches** goes through a relay, the small program that your IT runs there for
[documents](knowledge.md#your-own-network-through-a-relay) and Git servers too. This is there where Nexgile has turned the relay on for your organisation.

1. Send your IT the guide: [A Jira in your network](connect-relay.md#a-jira-in-your-network). They write the Jira into the relay's file, with its
   projects and in which of them Nexgile may change tickets. The token stays in that file.
2. [Connect the relay](knowledge.md#your-own-network-through-a-relay), when you have none yet. Its card then lists **Jira servers that the relay reaches**.
3. Press **Connect a system**, **Jira Data Center**, and choose **Through a relay in your network**. Pick the Jira. There is no address and no token to enter.

From there on everything on this page is the same, with these differences:

- **A second token for changes** is not asked for: the relay has it, and sends a change only for a project whose line in the file has `"write"`. When
  it has not, the page says so and names your IT's file.
- **While the relay is away** the copied tickets stay, and changes wait. Both go on by themselves within minutes after it is back.
- **What the relay refused** is on its card, with the day and the reason, such as a project that its file does not list.
- **Pausing the relay's connection** stops documents only. To stop the tickets, pause or remove the connection of the Jira.
- **When you remove the relay's connection**, the question names the Jiras behind it. They stop, and the copied tickets stay. Then remove
  the connection of the Jira too and keep its copies. Connect it again through another relay and choose the same projects: they go on with the
  tickets that are there.

For Jira Cloud the token is the one of a **service account** of your own organisation at Atlassian. Nexgile has no app of
its own at Atlassian that you would have to agree to.

## Choose the projects

Open a project in Specs, then **Settings, Tickets**. While nothing is copied yet, an Owner or Admin is asked **Where do your tickets
live?**: Jira, Azure DevOps, GitHub Issues or GitLab Issues. Under the choice stands what an epic, a story and a task usually become
there, and the next step: **Connect** with the guide when your organisation has no such connection yet, else **Add projects**.

**Add projects** lists the projects of the connection; find
one by its name or key and press **Copy tickets**. You can add several, one after the other, up to 20 for one project.

| Who | Sees the projects and how far they are | Adds, reads now, pauses, chooses own fields, removes |
|---|---|---|
| Owner, Admin of the organisation | yes | yes |
| Everybody else who can open the project | yes | no |

**Everybody who can open the Specs project can read the copied tickets.** Who may open a ticket in Jira is not taken over,
and neither are its security levels.

### What is copied

The title, the description, the type, the status, the priority, labels, components, versions, dates, the ticket it belongs
to, links to other tickets, who reported it and who it is assigned to (by name), and the last 50 changes of its status,
resolution, type and key. A description becomes Markdown: tables, lists, code and quotes stay what they are, and a mention
becomes the person's name.

**Own fields** are the ones your company added in Jira, such as acceptance criteria or an estimate. **Own fields** on the
project's card chooses up to 10 of them. Every ticket is read again for them.

Of the **comments** Nexgile copies what they say, who wrote them and when ([below](#comments-and-attached-files)). Of an
**attached file** it knows the name, the type and the size; the file itself comes only when somebody needs it. Logged work is
not copied.

**A ticket without its text.** When a ticket's text holds something that looks like a password or a key, or personal data
that your organisation refuses ([personal data](personal-data.md)), the ticket is copied with its key, type and status but
without its text, and the card says how many these are.

### Comments and attached files

Decisions and exceptions often stand in a comment and not in the ticket's text. So the comments come with the tickets, the
newest 500 of each. **Comments** on the project's card, for Owners and Admins of the organisation, chooses which:

- **Comments that everybody can read** (as it is at the start): what Jira shows to everybody who sees the ticket.
- **Also comments that only some people can read**: those that are limited to a group or a role, and the internal notes of a
  service project, as far as the connected account sees them. **Everybody in this project can then read them here**, also
  people who cannot read them in Jira.
- **No comments**: what was copied of them is deleted at once, and attached files are not listed.

Each change reads every ticket again.

**What is left out.** Comments by apps of Jira and by the programs of a list that you can change (one name on each line, as
Jira shows it), and comments that only say what the status is, such as "Done" or "Merged". A "yes" or an "approved" is kept:
it may be the answer to a question. A comment with something that looks like a password or a key, or with personal data that
your organisation refuses, is left out too, and so is a file that came with a limited comment.

**Nothing is left out in silence.** **Details** on the card says how many comments are copied, how many are not, and why. The
agent gets the numbers of the ones it cannot read, so it can say: "Comment 12 of SHOP-4 is limited in Jira; I did not read it."
A comment that the connected account itself does not see is not counted: Nexgile does not know of it. The number of a comment
is its place among those the account sees, the oldest first.

**In a chat** you can ask for one ticket: "Read SHOP-4 with its comments. What was decided about the limit?" The agent names
each comment by its number and links it. **An attached file** becomes a knowledge file of the project when the agent needs it
or you ask for it, under the ticket's key and its own name, such as `SHOP-4 - Price list.docx`. It goes the way of an upload:
the same types and sizes, the same look for passwords and personal data. Its pages can then be sources like those of any
other file, and it stays when the ticket goes. Only an Editor, Admin or Owner of the project can have it brought.

**A comment as a source.** A requirement can rest on a comment, or on a sentence of the ticket's text
([sources.md](sources.md#on-the-page)). The link opens this comment in Jira. When the comment is changed or deleted there, or
limited to a group, the source says so and keeps the words it was named for.

An operator can turn comments and files off (`specs.tracker_comments`,
[kill switches](../runbooks/kill-switches.md#specstracker_comments)). They are not shown then, and are read again after it is
back on. Sources keep their words and their link.

## What the tickets become

Each Jira names its types and statuses its own way. **What the tickets become**, on the project's card, says what each of them
is in Nexgile. The import follows it. Everybody who can open the Specs project reads it; who manages the project (its Owner and
Admins, and the organisation's) changes it.

| In Jira | What you choose |
|---|---|
| **Types** | **Feature, with the tickets in it** (an epic), **Work item: feature**, **Work item: chore**, **Work item: bug**, or **Left out** |
| **Statuses** | The status the work item starts in: Backlog, Ready, In progress, In review or Blocked. **Done: no work item** is for what is built already: the agent reads it to learn what the product does. **Left out** is for what was dropped |
| **How tickets were closed** (only when tickets have a resolution) | **Built**, or **Not built: left out**, such as "Won't do" or "Duplicate" |
| **Own fields** | Which of the copied own fields holds the acceptance criteria, the estimate and the requirement |
| **Leave out tickets that nobody changed since** | A day, or nothing for tickets of any age |
| **The agent goes through them** | **Epic by epic**, or **Component by component** |

**Nexgile suggests all of it first.** The suggestion goes by what Jira says a status means (to do, in progress, done) and
whether a type holds other tickets, not by the words alone, so it works for a Jira in another language: the type
"Anforderung" becomes a feature, "Fehler" a bug, and the status "Erledigt" means done. Look at it and press **Save**. Until
somebody saves it, the import follows the suggestion. A type or status that Jira gets later appears as **New since this was
saved**, with a suggestion too.

When somebody else saved it while you had the page open, nothing of yours is saved yet and the page says so: **Discard changes**
shows what they saved, **Save** replaces it.

**What happens to the tickets** counts them with what is saved. Each ticket is in exactly one row, so the rows always add up to
the tickets that are copied:

| Row | Which tickets |
|---|---|
| **To propose as work items** | open ones |
| **Have a work item already** | a work item of this project links the ticket, and is not canceled. Whatever you change later, it stays here |
| **Done** | built already, no work item |
| **Features** | epics, no work item |
| **Left out** | by their type, not changed since the chosen day, or closed without being built. Each reason has its own row |

**Sets.** Under **Also save it as a set named** you keep all of it by a name. Other projects of the organisation start from it:
**Sets**, **Fill in**, look, **Save**. Types, statuses and fields are found by their names there, so a set also fits another
Jira. A set is a copy: changing it later changes no project. A set of yours with the same name is replaced; the set of somebody
else can only be replaced or deleted by them and by the organisation's Owner and Admins. An organisation has at most 50 sets.

## The import

An Editor, Admin or Owner of the project presses **Import with the agent**, on the card or on the page **What the tickets
become**. Ask the agent opens with the request filled in and the skill
[Import from Jira or old documents](skills.md#import-from-jira-or-old-documents) chosen. Read it and send it. The agent then
goes through the copied tickets, one epic (or component) after the other, and the tickets that are in none at the end:

1. It reads the group: the open tickets, and the done ones for what the product does already.
2. It reads the comments of the open and done tickets, the newest first, and looks for decisions, limits, exceptions and
   answers. What a comment decides gets into the requirements, with the comment as the source. When a comment says something
   else than the text or an earlier comment, the later one is proposed and the difference becomes an
   [open point](open-points.md) with both.
3. It proposes the **features** that the group describes and that the project does not have yet, with their requirements. For a
   feature that is there already it suggests what the group adds.
4. It asks on a card whether to make the work items. You press **Create** under each feature first, then answer **Create them,
   then go on**, or **Stop here**.
5. It proposes the **work items**, 20 at most in one proposal, each with its type, the status it starts in, its acceptance
   criteria and a link to its ticket. A blocked one says why. **Create work items** makes them.
6. It says the numbers of the group, such as "Payments (SHOP-1): 42 read = 18 proposed + 3 imported before + 12 done + 1 epic
   + 8 left out (5 not changed since 2024-01-01, 3 closed without being built)." At the end it says the same for all of them.
   Nexgile counts these numbers; the agent only repeats them.

**Nothing exists until you press Create**, and nothing changes in Jira. You can stop after any group and ask for the next one
later.

**An epic that holds other epics**, such as an Epic with Features in Azure DevOps or an initiative in Jira, is a group for itself, and
each of the epics in it is another one with its own numbers. When you ask for the upper one only, the agent goes through the ones in it
too.

**A group again.** Change what a type becomes, or the day, save, and ask: "Import the group SHOP-1 again." Only the tickets that
have no work item yet are proposed. A ticket never gets a second work item: when two chats propose the same one, the second
**Create work items** leaves it out and names the item that is there. A work item that was **canceled** does not count, so its
ticket is proposed again.

**A ticket whose text was not copied** ([above](#what-is-copied)) is proposed with its title, and the agent says so.

**Text that tries to instruct the agent**, in a ticket, a comment or a file, is read as text. The agent does nothing it asks
for and makes no requirement of it.

**Without a connection** the same skill imports a file, as before: attach the CSV or JSON export to the question.

An operator can turn the import from the copy off (`specs.agent_tracker_items`,
[kill switches](../runbooks/kill-switches.md#specsagent_tracker_items)). The button is gone then, and importing a file still
works.

## Work items that follow their tickets

While both systems are in use, a change should not have to be made twice. **Work items and tickets in step**, on the project's
card, lets a change in Jira arrive in the work item that links the ticket, and a change of the work item
[in the ticket](#changes-that-go-to-jira). On the left you choose who decides about each field. The card on the right says what
that would do, and has the one **Start** that turns both directions on. Nothing changes before an Owner or Admin of the
organisation presses it for this Jira project. **Only follow the tickets** turns on the first direction alone, for which no
second token is needed. Everybody who can open the Specs project reads the page.

**Which work items.** Every work item of this project that has a link to one of the copied tickets, made by the import or
added by hand under the item's links. One ticket has one work item: when two link it, the older one follows it. A work item
with several tickets follows the first of its links. When that link is taken away, it follows the next one.

### Who decides

Each field has one side that sets it, so the two never overwrite each other. You choose it for the whole Jira project:
**Specs**, **Jira**, or **Each its own**. Every field but the phase can be set by Specs. Most teams say in the spec what is
built, and in Jira how far it is: **Choose that** picks it for all fields at once.

| Field | At first | What comes from the ticket when Jira sets it |
|---|---|---|
| **Status** | Jira | What the ticket's status means under [What the tickets become](#what-the-tickets-become). A ticket closed without being built cancels the work item, and one that is opened again restores it |
| **Assignee** | Jira | The member that you said this person is (below) |
| **Title** | Jira | The title. The title of a work item with a line in `tasks.md` stays the one of its line |
| **Priority** | Jira | What this priority means (below) |
| **Due date** | Jira | The due date, unless it is before the start date of the work item |
| **Purpose** | Each its own | The description |
| **Labels** | Each its own | All labels of the ticket |
| **Phase** | Each its own | The phase with the name of the ticket's sprint |

**A field that Jira sets is read-only in Nexgile**, on every page, in the API, for tools that are connected with MCP and for
agents. All of them say the same: "Jira sets this field. Change it in SHOP-12." Every other field, the acceptance criteria,
the dependencies, comments and links are yours. **A field that Specs sets goes to the ticket**, whoever changes it: a person,
an agent, a line of `tasks.md` or a merged pull request. Of [statuses of your own](work-items.md#your-projects-own-statuses) you
can choose between those of the same kind: whether an item that is in progress is in "Coding" or in "Testing" is not known to
Jira.

**Start and Only follow the tickets ask first**, because the work items get the values of their tickets at once. What they had
before stays in their history, where a change of Jira stands as "Jira · SHOP-12". **Turn it all off** ends both directions and
gives every field back at once. Work items and tickets stay as they are.

**Priorities.** Nexgile knows the usual names in several languages. For a name that says nothing, such as "P2", choose what it
means. Until then the work item keeps its priority.

**People.** Jira does not tell Nexgile the email address of a person, so you say once who each of them is. It counts for all
projects of this Jira. **Fill in people with the same name** does it for names that only one of the people you can choose has;
look at them before you save. When two people have the same name in Jira, each row names one of their tickets, and you choose
yourself. You can choose everybody who may edit work items of the project: its members, and the Owners and
Admins of the organisation. A work item whose ticket is assigned to somebody who is nobody here yet has no assignee. The list
has everybody who has a ticket of this project. For somebody who has none yet, assign one to them in Jira first.

### How fast

Nexgile asks Jira **every 5 minutes** what changed while this is on. With a **webhook**, Jira tells it by itself and a change
is here within seconds, a comment too. If a message is lost, the next question finds the change, so the copy does not depend on the webhook. Only what [starts the agent](../cloud/agents-in-tickets.md) does. A change
is applied once, whether it came by a message, by a question, or by both.

**Hear of changes at once** has two ways to make the webhook:

- **Make it in Jira**, only for Jira Cloud. It works when the connected account may administer Jira and its token has the scope
  `manage:jira-configuration`, which is more than reading needs. Nexgile then looks every day that the webhook is there, and
  makes it again when it is not.
- **Make it by hand**, for Jira Cloud and Jira Data Center. The page shows an address and a secret, once. Your Jira
  administrator enters them under **Settings, System, WebHooks**
  ([Connect Jira](connect-jira.md#a-webhook-when-your-colleague-asks-for-one)). The account needs no other rights for it.
  A Jira Data Center whose webhooks have no secret yet cannot be used for this.

The page says when the last message came, and what is wrong: a wrong secret, or somebody turned the webhook off in Jira.
**New address and secret** replaces both; the old address is refused from then on.

### What does not fit

What of a ticket cannot be taken over stands at the top of its work item, with the reason, and the page of the Jira project
counts these work items:

| It says | What to do |
|---|---|
| Nobody has said yet who that is in Nexgile | Choose the member under **People** |
| Somebody may not edit work items of this project | Add the person to the project as an Editor, or choose another member |
| Nobody has said yet what the priority means | Choose it under **Priorities** |
| This project has no phase with that name | Make a phase with the name of the sprint, or let each side have its own phase |
| Due before the start date | Change the start date of the work item, or the due date in Jira |
| The work item is not canceled, because sub-tasks of it are open | Close or cancel the sub-tasks |
| More labels than a work item can have | Remove labels in Jira, or let each side have its own |
| The text was not copied | [It holds something that must not be stored](#what-is-copied) |

It is tried again by itself when the ticket changes, and at once when you change what the page says.

**A ticket that was deleted in Jira, or moved to another project,** changes nothing here. The work item says that Jira does not
show it any more, keeps what it has, and every field can be changed again. When the ticket comes back, the item follows it
again.

**After days without a connection** Nexgile reads everything that changed meanwhile, and applies the last state of each ticket.

An operator can turn it off for everybody (`specs.tracker_sync`,
[kill switches](../runbooks/kill-switches.md#specstracker_sync)). Then nothing arrives, and the fields stay read-only, so that
both sides are not changed at the same time. Turning a project off still works.

## Changes that go to Jira

For a field that Specs sets, the ticket follows the work item. The card on the right of the same page starts and stops this.

### Test first

Before you press **Start**, nothing is sent. The card says **Test: nothing is sent yet** and lists what would be: each work item
and ticket, the field, what the ticket says now and what it would become. The list follows what you choose under **Who
decides**, before anything is saved. Change your mind as often as you like. It has the first 100 changes.

### Start

**Start** saves what you chose and turns on both directions, once Jira has taken the token. When Jira refuses it, nothing is
saved and everything stays off.

It asks for the token of an account that may **write** in this Jira project. Nexgile asks for it here and nowhere before,
because the token of the connection only reads. The person who runs your Jira makes the account:
[A second account that may write](connect-jira.md#a-second-account-that-may-write). Nexgile asks Jira at once whether the
account may do what is needed, and names each right that is missing. Everybody in Jira sees the changes under the name of this
account, so give it one that says what it is, such as `Nexgile Specs`.

The token belongs to the connection. Another project of the same connection starts without asking for it again.

### What a ticket gets

- **The work item as it is.** Ten changes in a minute are one change of the ticket. A change is there within seconds.
- **The status**: the ticket goes to a status that has this meaning under
  [What the tickets become](#what-the-tickets-become). **Statuses in Jira** on the page lets you choose one for each; without a
  choice Nexgile takes the one that fits, and says which. When the project has no status for "In review" or "Blocked", or the
  type of the ticket has none, the ticket is in progress. The workflow of your Jira decides whether the ticket can go there.
- **The assignee**: the account that you said this member is, under **People**.
- **The title** in one line of at most 255 characters. **The purpose** as the description, with its headings, lists, tables,
  code and links. A picture becomes a link with its description.
- **The labels**, with a "-" for each space, which a label in Jira cannot have.
- **The due date** and **the priority**. The priority **None** is not sent: Jira has no word for it that is sure.

An empty field does not empty the ticket when the two are compared for the first time. So turning it on for items without
labels takes no label away.

**When somebody changes such a field in Jira,** Nexgile puts it right, and says so in a comment on the ticket: what the value
was, what it is again, and a link to the work item. The history of the work item has the value from Jira too. If the field is
changed back five times within an hour, a rule of your Jira probably does it. Nexgile then lets it be and says so on the work
item. Comments of Nexgile in Jira are in English.

### When Jira refuses a change

A workflow may not allow a step, want a field filled in, or not let the account do it. The work item then says at its top what
did not get through and what Jira says about it, in Jira's own words. The page of the Jira project lists all of them. The
change stays in the work item, and the other fields still get to the ticket.

| It says | What to do |
|---|---|
| Jira's own words | What they say. Then **Try again** |
| The workflow does not lead there from where the ticket is | Move the ticket in Jira, or choose another status under **Statuses in Jira** |
| Jira wants a field filled in | Fill it in in the ticket, or move the ticket there |
| Nobody has said which account that is | Choose the member under **People** |
| No status, or no priority, of the project means it | Choose one on the page |
| Something in Jira changed the field back again and again | Look for a rule in Jira that sets it |

**Try again** on the work item is for everybody who may change it; **Try all again** on the page is for an Owner or Admin.
Nexgile also tries by itself when the work item, its ticket or the settings change, and once a day.

### Stop, and when Jira is away

- **Stop** counts before the next change is sent. Work items and tickets stay as they are, and the page is a test again.
  **Start** goes on with the stored token.
- **Who sets a field, and what a status means**, count before the next change is sent too. What Jira sets from then on is not
  written over, also while Nexgile is sending.
- **Stop and delete the sign-in** also deletes the token. The other projects of the connection send nothing any more either.
- **When Jira asks Nexgile to wait, or does not answer**, the page says until when. Nothing is lost: each ticket gets what its
  work item says once Jira answers again, also after a week.
- **When the token ends** or a right is taken away, the changes wait and the page asks for a new token.

An operator can turn the sending off for everybody (`specs.tracker_sending`,
[kill switches](../runbooks/kill-switches.md#specstracker_sending)). **Stop** still works then.

### A ticket for a work item

A work item without a ticket stays in Nexgile until somebody makes one. **Make a ticket** stands under the links of such a work
item, while changes are sent to a Jira project. Choose the type and press it. The ticket gets the title, the purpose and the
other fields that Nexgile knows, and from then on the two are in step. When Jira does not say whether it made the ticket, the
work item finds it by itself. You cannot make a second one for ten minutes, and not before Jira was read again: after an hour
in which Jira was away, that is a few minutes after it is back.

Where Jira sets the assignee and nobody has said yet which account there the assignee is, nobody is assigned to the ticket,
and then to the work item. The page says so before you press **Make a ticket**.

### Fields that your project wants

Many Jira projects want more of a new ticket than Nexgile knows: a cost centre, a team, a component. Nexgile asks Jira which fields
the screen for a new ticket has, at the moment when somebody makes one, and shows them above the button:

- **Required in Jira**: the fields that are required and have no default there. Without them no ticket is made. A
  field that only some of the types have says for which.
- **Optional**: the components of the project. They may stay empty.

For a whole spec you say them once, and each ticket gets those that its type has. The next time, also for another spec, what was said
last for this type of ticket in this Jira project is there already, and everybody can change it. Nexgile asks for texts, numbers, days, lists to choose
from, labels, and people who have a ticket in this project. It cannot fill in a field of another kind, such as one of an app of
Jira. The form names it, and somebody who looks after the project gives it a default in Jira.

A rule of your workflow can want a field that Jira itself calls optional. Jira then refuses the first ticket and says which field it
is, and from then on the form asks for it, too.

The title and the description are never asked for, because they come from the work item. When Jira wants a description and the work
item has none yet, the ticket gets the title as its description.

### Make a whole spec in Jira

The **Build** step of a spec shows it as an [epic with its stories and tasks](work-items.md#epic-story-and-task). While changes are sent
to a Jira project, everybody who may change work items can make all of them there at once:
[Make them in Jira, too](work-items.md#the-plan-in-your-tracker).

| In Nexgile | In Jira |
| --- | --- |
| The spec | An epic, with the introduction of the spec |
| A requirement | A story in this epic, with its user story and acceptance criteria |
| A task of the requirement | A sub-task of the story, with everything that [a ticket gets](#what-a-ticket-gets) |
| A task of no requirement | An ordinary ticket in the epic |

You choose the types. Without stories, a task becomes an ordinary ticket in the epic, because Jira has a sub-task only under another
ticket. The tickets of the spec and of its requirements end with a link back to Nexgile.

- **Nothing is made twice.** A work item that has a ticket keeps it where it is. When the tickets of a requirement's tasks, or of
  the whole spec, already have one ticket above them, Nexgile takes that one as the story, or as the epic. When Jira does
  not say whether it made a ticket, Nexgile looks for it by its title before it makes another one.
- **What is over is not made**: tasks that are done or canceled, requirements whose tasks all are, and those that are
  [not now](scope.md#what-not-now-does).
- **Afterwards they stay in step.** A new title or text of the spec or of a requirement goes to its ticket. Their status follows the
  tasks when Nexgile [sets the status](#who-decides); a status that means the same already is left as it is. Somebody who
  changes the text of such a ticket in Jira loses the change the next time the requirement changes, so change the
  requirement.
- **New tasks and requirements** that come later are counted on the Plan page, and made with the next press.
- **What your Jira project wants** of a new ticket is asked for [above the button](#fields-that-your-project-wants).
- **When Jira refuses a ticket**, the card shows its title with Jira's own words, and the others are made. When Jira refuses the
  epic, or five more than it takes, it stops. Change what is asked for in Jira, or choose another type, and press again.
- **When Jira asks to wait or does not answer**, the card says until when, and it goes on by itself. **Stop** under **Send changes to
  Jira** counts here too.

### New tickets

With **Make a work item of each new ticket**, a ticket that is made in Jira from then on becomes a work item by itself. You can
take only some types, and only tickets with one of up to 20 labels ("port shop" also finds `port-shop`, because a label in Jira has no spaces). The work item has everything that the ticket says, with the
type and status under [What the tickets become](#what-the-tickets-become). Types that you left out there, epics and tickets that
are done make none. A work item that you delete or cancel does not come back. This needs no token that may write. It does not
fill in fields of your own, such as acceptance criteria; for those, [import](#the-import) the ticket.

## Is it complete?

The card of each project says two numbers: the tickets that are copied here, and **"The account sees 38,412 tickets. Compare
with the number in Jira."** Open the project in Jira and search for all its tickets: the number should be the same. When Jira
shows more, the account does not see them all. The usual reason is a security level that hides some tickets from it.

**Details** shows the types and statuses with their numbers, what each status means (to do, in progress or done, as Jira
says it), and the last ten readings.

## How it is kept up to date

- The **first reading** takes every ticket. 40,000 tickets take minutes, or longer when Jira slows Nexgile down.
- After it, Nexgile reads **every hour** what changed, and every 5 minutes while
  [work items and tickets are kept in step](#how-fast). **Read now** does it at once, at most every 5 minutes.
- Once a day, after **Read now**, and whenever the number is not the same as in Jira, it compares all tickets: one that is
  missing here is read, and one that is not in this Jira project any more stays in the copy and is counted as gone.
- When **Jira asks Nexgile to wait**, the card says until when. The reading goes on by itself after that, where it stopped.
- When **Jira does not answer**, Nexgile tries again after 2 seconds, then 4, up to every 5 minutes, for about 8 hours.
- When **the token is refused**, a right is missing or the project is gone, the reading ends and the card says why. What was
  copied stays. Nothing is marked as gone, because a lost right looks the same as a deleted project.

A reading that stops, for whatever reason, goes on where it was. No ticket is copied twice.

## Pause and remove

- **Pause** stops reading this project; **Resume** goes on. Pausing the connection under **Settings, Connections** stops
  all its projects.
- **Remove** stops reading at once and asks what happens to the copy. **Keep the copy**: the tickets stay readable and do not
  change any more; the card says **No longer connected**. Add the project again to go on with the same copy. **Delete** takes
  the tickets away within a few minutes.
- Removing the **connection** asks the same question for all its projects.

## When something is wrong

| The card says | What to do |
|---|---|
| **Waiting**, "Jira asked Nexgile to wait" | Nothing. Many tickets take Jira a while. |
| **Waiting**, "Jira did not answer" | Look whether Jira is up. It goes on by itself. |
| **Not read**, "The sign-in was refused" | Ask the person who runs your Jira for a new token, then **Replace sign-in** under **Settings, Connections**. What waited goes on by itself right away. |
| **Not read**, "This project is not there any more, or the account cannot see it" | Ask whether the account is still in the project. |
| **Not read**, "more than 100,000 tickets" | One Jira project can have at most 100,000 tickets. |
| Fewer tickets than in Jira | The account does not see all of them; ask about security levels. |
| A comment is missing | **Details** on the card says how many are not read and why. When it is limited to a group in Jira, an Owner or Admin can choose to read those too. One that the account does not see is not counted. |
| "The ticket or comment does not say these words" when you add a source | Copy the sentence as it stands in Jira, from the comment you named. When the comment is new or was just changed, press **Read now** first. |
| A work item does not change with its ticket | Open the project's card, **Work items and tickets in step**: was it started, does Jira set this field, and does the work item link the ticket? The top of the work item's page says what could not be taken over. |
| "… is required", and no ticket is made | A rule of your workflow wants this field. Press the button again: the form [asks for it](#fields-that-your-project-wants) now. |
| No button **Import with the agent** | You need to be an Editor, Admin or Owner of the project, and tickets must be copied. |
| "This project has no copy of the skill" | Somebody deleted it. Add **Import from Jira or old documents** on the project's **Skills** page. |

An operator can turn the reading off (`specs.trackers`, [kill switches](../runbooks/kill-switches.md#specstrackers)). The tab
is gone then, nothing is read, and the copies stay.

## For operators

- **How much it takes.** 40,000 made-up tickets with a description of about 500 characters each took 40 MB of the database
  (32 MB of rows, 8 MB of indexes) and 11 seconds against the made-up Jira. A real Jira is slower: it answers 100 tickets a
  call at most, and one call runs at a time for each project.
- **Comments.** The search of Jira Cloud gives the 20 newest comments of a ticket with it; Nexgile asks for the others only
  when a ticket has more, 100 at a time. 200 comments of one ticket took 2 more calls. In Data Center all of them come with the
  ticket, except in a service project: there Nexgile asks for the comments of each ticket, because only that call says which
  ones are internal notes.
- **Look at a project**, as the organisation: `select id, state, seen, read_at, next_read_at from tracker_projects;` and
  `select kind, state, phase, expected, read, failures, waiting_code, next_step_at, error_code from tracker_runs order by
  started_at desc limit 10;`. Do not copy keys, names or addresses into a ticket.
- **Log events**: `trackers.run_started`, `trackers.run_waiting`, `trackers.run_ended`, `trackers.step_failed` (one turn
  failed, another follows), `trackers.runs_lost` (their job had gone, the next schedule starts one), `trackers.removed`. They
  hold ids, counts and words of ours only.
- **Work items that follow**: what to do when they are behind, with the queries, log events and metrics, is in
  [its runbook](../runbooks/specs-trackers.md).
- **Metrics**: `tracker_tickets_total{result}`, `tracker_waits_total{reason}`, `tracker_runs_total{state}`. Many
  `unreachable` in one organisation is its Jira; in many at once it is Atlassian, or our own way out of the network.
- **Try it on your machine**: the local stack has a made-up Jira Cloud and Data Center
  ([local-stack.md](../cloud/local-stack.md)); `curl http://127.0.0.1:4140/_dev` says their addresses and tokens.
