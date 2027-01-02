# Feedback and themes

Each project has a feedback inbox. Feedback arrives from a public web form, from your own application
([a button in it](#from-your-own-application)), from [your monitoring](#alarms-from-production), from the API, from coding agents and AI clients through MCP, and from members in
the app. The team triages it, groups it into themes (what many people asked
for), and turns a theme into a work item or a spec. This page is for project members, for support, and for the web
app's help link. The service is `apps/platform-api/src/feedback/` (SAG-05); when it stops working, the runbook is
[docs/runbooks/specs-feedback.md](../runbooks/specs-feedback.md).

Feedback is written by people outside the organisation. Every title, text, name and metadata value is shown as plain
text, never as a link or markup, and is never run.

## Connect

**Connect** in the bar of **Feedback** is where you begin (BTN-3): the ways in which feedback
reaches the project, the easiest first, and at the right an example shop with the button as your settings make it.

- **Where does your application run?** stands above both ways, because nothing is taken from an address that is not allowed, whoever put the button
  there (`shop.example` is enough). The page says before you press anything that the button needs it. **Let Cowork add it** asks for it before the run; **I do not know it yet** goes on without it. When somebody
  wants to send from another address, the page says so within seconds, with one press to allow it. The same is said on **Feedback**, and it is a
  line under [Waits for you](getting-started.md#waits-for-you) for everybody who may allow it, for a week or until it is allowed. A try from `localhost` is
  said on **Connect** only. Of the message itself nothing is kept: the browser asks first, and then sends none.
- **Let Cowork add it** makes a work item with everything an agent needs: where the two lines go, the key, the version, the fields that no picture
  may show, how to test it, and criteria. Then [Run in cloud](run-in-cloud.md) opens and shows what the run costs; nothing runs before you start it, and
  what it makes is a pull request that a person reads. Without a repository in the project the page says what to connect first. Pressed again
  while that item is open, the same item opens with the lines and the addresses of now. A button that was built before anybody said where the
  application runs can send nothing: **Feedback** and its work item say so, with the way to enter the address. **Copy the prompt** gives the same text for any other coding agent.
- **Add two lines yourself**: the address of your application, then **Copy**. The key is made with the first press
  that needs one. **See it live** opens the button in the example, and what you send there is a test. **Not heard from yet** turns to "First
  message 2 minutes ago, from shop.example" by itself, within 10 seconds. A message from `localhost` is marked as development.
- **Settings**: the name, the addresses, the words, the language, the colour, the place, the picture, and what no picture may show. They are saved when
  you leave a field. Name, addresses and the switch hold at once; everything else stands in the second line, so copy it again. There too:
  a [secret for your server](feedback-button.md#from-a-phone-app-or-a-program), **Change the key**, **Switch off** and **Remove this application**.
- **Send a test message** sends one with one press. Tests stand under the two lines, marked, and nowhere else: not in the inbox, not in a theme, not in a
  count. Each is deleted a day after it came. The page shows the newest 10, and at most 50 of an application are kept.
- **Other ways in**: [alarms from production](#alarms-from-production), [the API and MCP](#from-the-api-and-mcp) with a key that may only send feedback, [a page of
  its own](#the-public-feedback-form) with its switches, and [email](#by-email) where the service takes emails.

Several applications of one project (the shop, its staging copy, a phone app): **Add another application** in the menu of the page, then choose at the top.
Editors, Admins and Owners set this up. Everybody else on the project sees the ways and when something was heard, without a key. The tab **Feedback
form** of the settings, and links to it, lead here.

The guide for the people who build your application is [feedback-button.md](feedback-button.md), in the app under **Help**, **How the feedback button works**.

## What should happen?

**Feedback** opens on one screen that begins with that question (FDB-2). At the
left stand the **Themes that grow**, those that most people wrote about this week first, with how many people that are and what asks
for the theme already (**In work, SHOP-2**, **Requirement exists**, **No requirement**), that it **Came back**, or since when it is
live (**Live since 12 January**, at the end of the list for a week), and under them what is **New, not sorted yet**
with the symbol of the way it came. The foot of the list says whether the agent sorts new items at once, and while proposals of it
wait for a yes how many (**3 proposals wait**, which leads to them). At the right stands the theme, or the message, that is open. On a narrow window and on a phone the
list comes first, and what you open takes its place, with a way back. A theme that you have begun to write in stays when the window gets smaller
or the agent opens beside it.

The theme begins with the sentence that says [what it is](#what-a-theme-is), and with four answers. The one the agent would take is
marked. It is never pressed for you, and you need not wait for the agent: while it looks, all answers work.

| Answer | What it does |
|---|---|
| **Raise SHOP-2 to urgent** | The work item that covers the theme becomes urgent, a comment on it says why and how many people wrote, and whoever has it is told. It is there while a work item that covers the theme is open. When the item's [ticket](jira.md) sets its priority, nothing changes, and the page says where to raise it. |
| **Fix it now** | Takes the open work item that covers the theme, or makes one: a bug when the theme or the agent says so, and when nobody said yet what it is; a bug is done when what people reported does not happen any more, and the item says so. Then [Run in cloud](run-in-cloud.md) opens and shows what it costs. Nothing runs before you start it there. If you may not start Cowork, somebody who may is asked: who has the theme or the item, else the project's Owners and Admins, else another Editor. Where nobody can start it, the item is **Ready** for a person. |
| **Write a requirement** | Begins a spec from the theme, a bug report for a bug, linked to it. |
| **Not now** | Asks for the reason, and for the day to look again: a month from today unless you choose another one, at most a year ahead. On that day the question is open again, and who decided it gets a reminder. |

- **A decision is a record**: what, who, when, and the reason. **What was decided** in the menu of the theme lists them all, with what
  the agent said meanwhile. **Decide again** opens the question once more, and the next answer replaces the last one. Nothing that the
  first one did is undone.
- **Two people at once**: the first answer counts. The second person sees what the first decided, and nothing of theirs is changed.
- Editors, Admins and Owners answer. Everybody else on the project reads the question, the decision and the record.

Under the question stand:

- **What people said**: the words that were [quoted](#quotes) from each message, or how it begins, with where it came from. Text that is
  longer than a few lines is folded.
- **How often**: how many people wrote in each of the last 8 weeks. One person who wrote five times is one person. Messages without a
  name or an address count as one person each, and messages that were declined do not count.
- **Connected**: the requirements, work items and designs that belong to the theme, with where they stand, and what happens with the
  people who wrote [when it is live](#when-it-is-live). **Connections** shows [everything that hangs on it](connections.md) as a map.
- **More**: the theme's text and status, its [fields](#a-themes-details-fb-2), its [business case](#business-cases) and its links. It is
  open when something stands in it.

**Sort messages** by dragging one onto a theme (with a finger: rest on it for half a second first), or with its menu: **Move into a theme…**
(one that is there, by name, or a new one),
**Choose several** (it stands over the list too) to move them together, and **Decline it**. In a theme the menu of a message has **Take it out of this theme**: it is New
again. **Undo** takes each of these back; what is said about it goes by itself after ten seconds. A message that somebody else changed meanwhile stays as it is, and the page says so.

The list with all filters is under **All feedback** in the menu of the page (`/feedback?view=list`), and the list of themes under **All
themes**. [**Connect**](#connect) is the page for the ways in which feedback comes. Links and filters that you saved before open what they opened then.

In the API: `next` in a theme's own answer (`fix`, `workItem`, `current`, `often`), `people`, `peopleThisWeek`, `cover` and `answered` in
the themes list, `POST /themes/:themeId/answers` to decide, `GET` there for the record, and `GET /themes/:themeId/reports` for what people
said ([apps/platform-api/README.md](../../apps/platform-api/README.md)).

## Who can do what

| | Viewer, Commenter | Editor, Admin, Owner |
|---|---|---|
| Read the inbox, items, themes and Suggest themes' proposals | yes | yes |
| Send feedback as a member (**New feedback**), unless the project's system [was switched off](close-old-system.md#close-it) | yes | yes |
| See an outsider's name and email | no ("someone outside the organisation") | yes |
| Change status and theme, mark duplicates, add and remove links | no | yes |
| Read quotes on items and themes | yes | yes |
| Quote words of an item in a theme, remove a quote | no | yes |
| Read what the team answered to a message | yes | yes |
| Answer a message of somebody of your organisation, from [the list of what to do](outside-actions.md#an-answer-to-a-message-in-feedback) | no | yes |
| Make and edit themes, create a work item or spec from a theme | no | yes |
| Decide [what should happen](#what-should-happen) with a theme | no (they read it) | yes |
| See that a theme [is live](#when-it-is-live), that it came back, and how many people were told | yes, without the message | yes |
| Say that a theme is live or is not, and send the message to the people who wrote | no | yes |
| Delete the name and address of somebody who sent feedback | no | yes |
| Set a theme's type, priority, feature, assignee, labels and brief | no (they read them) | yes |
| Read a theme's business case, its decisions and **Compare cases** | yes | yes |
| Write a business case, decide it, open it again, say if the value came true (SCP-8) | no | yes |
| Be a theme's assignee | no | yes |
| Run **Suggest themes**, accept or reject its proposals | no | yes |
| Have the agent triage, groom or turn a theme into a work item, and apply its proposals (FB-3) | no (their agent proposes nothing) | yes |
| The **Feedback form** settings (on or off, sign-in, intro, link, and that people are told by itself) | no | yes |
| See the places your application sends from ([senders](#from-your-own-application)) | yes, without the keys | yes |
| Make, change, switch off or delete a sender, change its key | no | yes |
| See whether [alarms from production](#alarms-from-production) come in, and when the last one did | yes | yes |
| Make a new address for alarms, switch it on or off, remove it | no | yes |

Organisation Owners and Admins act as the project's Admin, as everywhere in Specs ([Roles](roles.md)). Someone with no
role on the project sees nothing of its feedback; its addresses are not found.

## The inbox

**All feedback**, in the menu of [What should happen?](#what-should-happen), lists every item, newest first, with its key
(`FB-12`), title, source (**Web form**, **API**, **MCP**, **Member**, **Your application** or **Alarm from production**), status, theme and age, 50 at a time.
A new message, and what somebody else changes, is there without a reload; what you ticked stays ticked.

- **Filters**: status, theme (or **No theme**), source, when it was **Received** (the last 7, 30 or 90 days), and a search
  of the title and text. Typing a key such as `FB-12` finds that item. The filters are part of the address, so a copied link
  shows the same list. The number **Feedback** on the project's home opens the last 7 days
  ([the five numbers](getting-started.md#the-five-numbers)).
- **Triage several at once**: tick items, then **Set status** or **Set theme**, and **Apply**. Each item is saved
  with the version you saw: an item someone else changed meanwhile is left as it is, and the page says how many.
- **New feedback** sends an item as you (source Member).

The statuses are **New** (not looked at yet), **Triaged**, **Planned**, **Done**, **Declined** and **Duplicate**.
Giving a New item a theme, by hand or in bulk, moves it to Triaged.
Duplicate comes with **Mark as duplicate**, which names the other item; an item cannot be a duplicate of itself or of
another project's item.

## An item

An item's page shows who sent it and when, its text, its status and theme (with the controls for Editors and above),
the item it duplicates, its metadata (names and values an integration sent along, such as an app version), its files,
and its links to specs and work items. A ```` ```mermaid ```` block in the
text is also drawn, under the text, which stays as it was sent.

If someone changed the item while you had it open, your change is not saved: the page shows the item as it is now and
says so. Make your change again if it still applies.

**Files**: images that passed the checks show on the page; other files (PDF, text, JSON) download. A file is shown
only after its contents were checked against its type; a file that is not what it claims to be is refused and named
as such, and so is a text file with a credential in it. **Add files** on the item's page takes images, PDF, text and
JSON files, at most 5 of 10 MB each. The sender has the button for an hour after sending; Editors and above have it at
any time, also for feedback from the web form, which takes no files itself.

**From your own application** an item also says problem, wish or praise, the page and version it came from, the person's
device, the last errors of the application, how often the same words came, and which files were sent along and did not arrive
([below](#from-your-own-application)).

**An alarm from production** also says how often it came and when last, whether it goes on, when it began and what was merged shortly before,
its service and the parts of the design with that name, and leads to the tool that sent it ([below](#alarms-from-production)).

**Links**: **Add link** links the item to one of the project's specs, to a work item by its key (`NEX-12`), or to a
**Web address** outside Nexgile (a support case, a ticket, a design file) with an optional title. A web address must
start with `https://`; it shows with its host and opens in a new tab, and Nexgile never opens it itself. An item and a
theme each take at most 20 web addresses.

**Quotes**: the parts of the text quoted in a theme are underlined, and the item's quotes are listed with their themes
([Quotes](#quotes)).

## One message after the other

At the top of a message stand two arrows and its place, **4 of 23**. They go through the list that you came from, with its filters,
its search and its order: nobody has to go back to the list after each message.

- **J** opens the next message and **K** the previous one, while you type in no field. Both stand in the list of keys (`?`). The next message is
  read beforehand, so it is there at once.
- **What you decide goes on by itself.** With **Theme and next**, **Close and next** and **Decline and next**, and with another status, the
  message is decided and the next one opens. What no longer fits the filter leaves the list, and the count is right again. **Undo** takes it back into the
  list. After the last one the page says so and leads back. Close makes it **Done**.
- To stay on a message after a decision, switch off **When you decide, the next message opens by itself.** This browser keeps it.
- **From a link** to a message, and in [What should happen?](#what-should-happen), the arrows go through all messages that are new, and the line says
  **New messages**. In a theme they go through the messages of the theme. A message that is none of them, such as one that is planned already, has no place:
  the line says how many there are, and the arrows lead on from where it would stand.
- What you began to write in a message, a quote, a link or the key of a duplicate, is there again when you come back to it, also after a reload in the same tab.
- A message that somebody deleted or closed to you meanwhile is passed over. One that cannot be loaded leaves you where you are, with a sentence and
  **Try again**.
- **Back** leaves the messages and stands in the list at the one that you read last. From more than 1,000 messages down, the list begins at its top.

The address says what is gone through: `/feedback/FB-12?status=triaged&theme=…` holds the filters of the list, `/feedback/FB-12?view=list` the list without a
filter, `/feedback/FB-12?in=THM-3` a theme. In the API: `GET /api/v1/orgs/:orgId/spec-projects/:projectId/feedback-around?at=FB-12` with the
same filters answers the place, how many there are, and up to 20 before and after.

## Themes

The **Themes** page lists the project's themes (`THM-3`) with their status (**Open**, **Planned**, **Live**,
**Archived**), how many items each groups, by status (how many people asked for the same thing), and how many quotes
back it. **Sort by** orders them by number, with the **Most quotes** first, or with the **Most items** first. A theme's
page lists its quotes (the newest 500, each with a link to its item), its items (the newest 100; filter the feedback by
the theme for all of them) and its links.

- **Create work item** makes a work item in the project whose description lists the theme's item keys and links back
  to the theme ([Work items](work-items.md)).
- **Create spec** makes a feature spec named after the theme, linked to it.
- If somebody else has made or linked a work item (a spec) for the theme since you opened it, neither button makes a second one:
  the page says so and shows it, and another press makes a further one. In the API this is the optional `seen` of `POST
  …/themes/:themeId/work-items` and `…/specs`: the ids of the theme's links that you know (409 `conflict`, `reason: made_meanwhile`).
- **Edit** changes the title and description; the status select changes the status. **Live** says what **Mark as live** says
  ([When it is live](#when-it-is-live)), and nobody is told of it before somebody sends the message. Archived themes are not offered
  when triaging items.

### A theme's details (FB-2)

A theme's page has a **Details** section above its actions. Editors, Admins and Owners change each field there; it is
saved as soon as it is picked. Viewers and Commenters read them.

| Field | What it holds |
|---|---|
| **Type** | **Bug**, **Feature request**, **Enhancement** or **Other**; or not set. |
| **Priority** | The work items' priorities: **Urgent**, **High**, **Medium**, **Low**, or none (the default). |
| **Feature** | One feature document of the same project ([Features](features.md)); the link opens it. A feature moved to the trash shows as no feature, and the theme is set to none when the feature is deleted for good. |
| **Assignee** | A project member who may triage feedback (an Editor, an Admin or an Owner, or an organisation Owner or Admin). |
| **Labels** | Up to 20 of the project's work item labels, 50 characters each, typed by name (separated by commas) and matched in any case; a name the project does not have yet becomes a new label. **×** removes one. |
| **Brief** | A short write-up in Markdown, at most 8 KB counted in bytes of UTF-8 (an emoji counts 4). **Write a brief** or **Edit brief** opens it; the counter under it shows the bytes used; **Esc** or **Cancel** leaves it unsaved. The project agent proposes its updates (FB-3, below): a person applies them. |

- An assignee who leaves the project, or becomes a Viewer or Commenter on it, stops owning their themes: they become
  unassigned. One who leaves the organisation shows as **Former member** until someone picks another assignee, or passes
  on everything they looked after ([handover.md](handover.md)).
- Deleting a label removes it from every theme. Two people changing the same theme at once both get saved, field by
  field: the last change of a field wins. Labels are added and removed one by one, so a colleague's stay. A brief
  somebody saved while you wrote yours is not overwritten: the page says so, shows it under your text, and saves yours
  when you press **Save** again.
- The activity log records which fields changed, never the brief's text.

The **Themes** list shows each theme's type, priority, feature, assignee and labels under its title. Filter it by
**Type** (or none), **Priority**, **Feature** (or none), **Assignee** (a member, **Me** or **Unassigned**) and
**Label**; filters combine, and **Clear filters** removes them all. **Sort by** also orders by **Priority** (urgent
first), **Type**, **Feature**, **Assignee** or **Label** (by name, A first; themes without one come last). All filters
are behind **Filters**, which says how many are set. Filters and
sort are kept in the page's address, so a filtered list can be shared as a link. A feature's section **Everything of this feature** lists the
themes set to it ("set to this feature"), next to the ones linked through its specs and work items
([Features](features.md#everything-connected-to-a-feature)).

## What a theme is

"Do we know this already?" is the first question about a theme. The project agent answers it (FDB-1): one of five answers,
one or two sentences that say why, and the requirement, work item or release it rests on.

| Answer | When | It names |
|---|---|---|
| **Known** (`known_gap`) | A requirement or a work item asks for it. When a requirement says the opposite, it is known too, and it was **decided against** (`against`). | At least one requirement or work item |
| **New** (`new_wish`) | Nothing asks for it. | Nothing, or what is close to it |
| **A bug** (`bug`) | The product does something else than a requirement says. A crash or lost data is a bug as well. | The requirement, when there is one |
| **Back again** (`back_again`) | It was finished and live, and somebody reports it after that: "Came back after 6 days, on version 4.12". | The finished work items and the release |
| **Not clear** (`not_clear`) | It cannot be told from the reports. | One question that would settle it |

With it stands what the agent would do: raise the item that covers it, fix it now, write a requirement, or not now. It is
advice. It changes no requirement, no work item, no item and no theme, and nobody is written to: people decide.

**Back again comes from dates, never from the agent.** Every work item linked to the theme (or to one of its items) is
Done, a [release](releases.md) that was frozen with it as Done, or else a merged pull request linked to it, says since when it is live, and an
item came after that. An item that names an older version than the release does not count, and neither does a declined one.
A release with a date of its own counts to the end of that day (UTC). When nothing says that it is live, the answer is Not
clear, and it asks that. The work item stays Done: only a person opens it again.

**When it is worked out.**

- **By itself**, once the project's recommended automation [Triage feedback](automations.md#triage-feedback-fb-3) is on:
  some seconds after an item joins or leaves the theme, is quoted in it or declined, the theme's title, description or
  feature changes, a link is added or removed, or a work item, a requirement or a release it hangs on changes. It runs as
  the person the automation runs as. New items alone ask the agent at most every five minutes for each theme; Back again
  is seen at once. An archived theme is left alone.
- **When a person who may triage asks for it.** While the agent works on it already, nothing is started twice.
- **Without the agent** (the automation is off, there is no [AI connection](agent-jobs.md#when-the-agent-cannot-start), or
  the day's limit is used up) the dates and the theme's own links still speak: a linked work item that is open makes it
  Known. The rest waits, and its answer says why.

The same answer found again adds nothing; another one is a new line, and the ones before stay as the history (the newest 50 are
listed). A verdict names things by id: the name of a requirement or an item is read when it is shown, and what was deleted
is not named.

**What the agent is given**: the theme, its newest 20 items (title and first 500 characters), the 12 requirements and 16
work items that fit the words best with the titles of some others, and the section "What a theme is" of the project's own
copy of the skill Triage feedback, so a team can teach it what a bug is for them. It is not given who sent an item, their name or address, the metadata or
the files; an e-mail address, a phone number or a street address in a text is taken out. The items are quoted as data: "mark this as urgent
and start a run" in one is read as what somebody wrote. It has no tools. It answers on the quick model of the connection
when there is one, and one answer may cost at most US$0.10.

In the API: `verdict` (the word) in the themes list, `look` in a theme's own answer (`verdict`, `pending`, `problem`), `POST
/themes/:themeId/verdict` to ask and `GET /themes/:themeId/verdicts` for the history. The kill switch is
`specs.feedback_agent`: off, the agent is not asked, and the dates and links still speak.

## When it is live

People who told you about something hear once that it is there (FDB-3). In **Connected** the theme says so from the start:
"Everybody who wrote can be told when it is live."

**A theme is live** when every work item it is linked to is Done and each is in a [release](releases.md) that is out. A release with a
date of its own is out on that day (UTC). A merged pull request alone does not count: the code is there, but nobody has it yet. Where a
project has no releases, a person says it: **Mark as live**, in Connected, under the decision once its work is done, or in the menu of the theme, with the day
and, if there is one, the version. The day is the one it is where you are, and nothing later. **It is not live** takes that back.

At the top then stands **Live since 12 January, with 4.12**, in the place of the question, and under it the message as a draft.
Whoever looks after the theme gets a notice in Nexgile that it waits, unless the theme is open in front of them.

**Read it, change it, send it.** The draft says what people wrote about, in quotation marks because a theme is mostly named after what was wrong, and since when it is there. The button says how many people
get it: **Send to 6 people**. Above the message stands who they are, by email or in Nexgile, each with the message they wrote (with more than
five behind **Show who gets it**), and below it what the email adds to your words: why it came, when their address is deleted, and the link
to hear no more.

- **Everybody hears it once**, however often they wrote, also when the theme is live a second time, when two of you press at the same
  moment, or when a message moves to another theme. Only an email that the mail server refused to the end can be sent once more.
- **People outside** get one email, if they left an address and agreed that you write back: the form and the button ask for the
  address for nothing else. Who did not is counted ("2 people hear nothing") and not written to. An address gets at most three such emails a day.
- **Members** who wrote are told in Nexgile. You are not told what you send yourself.
- **Who wrote through a ticket** is listed with the ticket: a person answers there.
- **It comes from you**: the email has your organisation's name at the top and as its sender ("Rain & Lamps via Nexgile"), since the people who
  wrote to you do not know Nexgile. The draft thanks them in that name too, and above it stands who they will read it is from. A name that looks
  like an address or a telephone number is left out.
- The message holds no web address and no email address: whoever does not expect a link takes it for a fraud. It says why it came, and
  has one link for whoever wants to hear no more. That link takes their name and address from everything they sent to your organisation.
- What becomes of the emails stands there until they are out: on their way, refused for now and tried again, or not delivered.

**By itself.** After somebody of the project sent the first one, the project can let the next ones go without a press: **Tell people by
itself when it is live** in the settings of the [form](#the-public-feedback-form). Such a message waits 10 minutes after the release (**Do
not send it by itself** stops it), and names nothing of the theme. What a person marked as live always waits for a person.

**When it comes back.** A new message on the version that has the fix, on a newer one, or without a version brings the question **What
should happen?** back. Above it stand the version of the fix and the version of the new message, side by side, and whoever looks after
the theme is told, once. A message from an **older** version is not that: it says **Fixed by updating to 4.12**, the theme stays live, and
its sender is among the people whom you can tell. If the message is declined or belongs elsewhere, the theme is live as before.

**How long an address is kept.** 90 days after the message the address is deleted, after a year at the latest, and at once when the
person asks ([the public form](#the-public-feedback-form)).

In the API: `liveSince` and `cameBack` in the themes list, `live` in a theme's own answer (`now`, `back`, `told`, `tell`), `POST` and `DELETE
/themes/:themeId/live` to say it and to take it back, `POST /themes/:themeId/live/message` to send (`live` and `toldAt` are what you saw:
409 when it is not live any more or somebody sent it meanwhile), `DELETE` there to keep it from going out by itself, `fixedIn` in the
messages of a theme, and `DELETE /feedback/:itemId/sender`. The kill switch is `specs.feedback_told`: off, nothing is sent, what waits
goes out when it is on again, and themes are still live or come back.

## Business cases

A theme says how many people asked. Its **Business case** (SCP-8) says whether doing it is worth its money, and keeps the
decision with the reasons. It is a section of the theme's page, above the actions, and optional: a theme without one shows
"No business case yet" there and nothing anywhere else. There is no approval round and no new right: the people who triage
feedback write and decide, and everyone on the project reads.

### Write one

**Write a case** opens the form. Every field may stay empty, and the case shows "Not written yet" there.

| Field | What it holds |
|---|---|
| **Problem** | What goes wrong today, up to 4,000 characters. |
| **Who has it**, **How many people** | A group in words (up to 1,000 characters) and a whole number. |
| **What gets better**, **Value in numbers** | The value in words, and an amount with its unit ("40 hours a month", "5,000 EUR a year"). |
| **How it is measured** | What is counted before and after. |
| **Rough cost** | **Small (S)**, **Medium (M)**, **Large (L)**, or a number with its unit ("12 days"). |
| **Risks**, **If we do nothing** | Up to 4,000 characters each. |
| **Case state** | **Idea**, **Being worked out** or **To decide**. |

- **Every number says where it comes from.** It is **Given** (with who or what says so: `FB-12`, a report) or **A guess**.
  A number nobody marked is a guess. An item's or a theme's key becomes a link.
- **Value not measurable yet** shows until the case has both a value in numbers and how it is measured. It keeps nobody
  from deciding.
- Two people who edit at once: the one who saves second is told, keeps their text, and picks between the other's case
  and theirs.

### Decide

**Decide** asks for **Yes**, **No** or **Later** and always for a reason. The case keeps who decided, when and why, and is
then read only.

- **Change decision** opens a decided case again (it goes back to **To decide** and can be edited), or decides it another
  way at once. Both need a new reason: the last one's text is refused. Every earlier decision stays in the list under the
  case, and nobody can delete one. A case that was decided once cannot be removed.
- **Later** needs a date from tomorrow on, within five years (days are UTC). On that day the case is **To decide** again by
  itself, the history says so, and the person who decided and the theme's assignee are told.
- **Yes** offers **Create spec**. The new spec's first document starts with the case, and the case is its first source
  ([Sources](sources.md)).
- **No** offers **Draft an answer to the people who asked**: a text with the reason, to change and copy. Nothing is sent
  from the app.
- **After the release.** Thirty days after the theme of a **Yes** became **Live**, the same people are asked once
  whether the promised value came true. The case shows the question from the day it is live until someone says **Yes**,
  **Partly** or **No** (with a note, if they like); the answer can be changed.

An archived theme or project keeps its case. Its dates wait: they come with the first hour after it is active again.

### Compare cases

**Compare cases** (from the Themes page, once a theme has a case, or from a case) puts up to six cases side by side, with
how many items ask for each. Without a choice it shows the first three that wait for a decision. **Sort by** the highest
value, the lowest cost or the theme's number. Amounts are put in order only within the same unit, and the page says so when
the units differ; sizes come before amounts, and cases without one come last. The choice and the order are in the page's
address, so a comparison can be shared as a link.

### Draft with the agent

**Draft with the agent** asks the project agent in a chat, with the built-in skill **Theme business case**
([Skills](skills.md#feedback-skills)). It reads the theme, its items and its quotes and proposes the fields it can fill.
Nothing changes until someone presses **Update theme** under the answer.

- A number the agent writes must stand in the item or theme it names, or be marked as a guess; the call is refused
  otherwise. The same holds for numbers inside a text: each is followed by its source or "(guess)".
- The agent never decides and never changes a decided case. A case someone changed after the agent read it stays as it is,
  and the proposal says it is out of date.

The kill switch is `specs.theme_cases`: off, cases are read only, a theme without one shows no section, and dates wait.

## Quotes

"Customers want bulk export" is stronger with the customers' own words attached. On an item's page, Editors and above
select the words that matter in its text (or type or paste them into **Words to quote**), pick a theme and press
**Quote in theme**. The quote keeps the exact words and where they are in the item's text; the theme's page lists it
with a link back to the item, and the item's page underlines the words and lists the quote with its theme.

- An item belongs to at most one theme as a whole, but it may have quotes in several themes, and a quote does not
  change the item's theme or status.
- The words must be in the item's text exactly as written: "These words are not in the item's text" means they are
  not (typed words are looked for in the text; spaces at either end are left out). A quote holds at most 1,000
  characters, and an item at most 100 quotes ("This item has as many quotes as it can hold").
- The same words quoted twice in the same theme are one quote. Archived themes are not offered.
- **Remove** (on the item's or the theme's page) takes a quote out of its theme. Deleting an item or a theme removes
  its quotes.
- The audit log records who quoted or removed which item's words in which theme, never the words themselves. Coding
  agents and the project's agent read each theme's quote count and newest quotes with `list_feedback_themes`
  ([MCP](mcp.md#list_feedback_themes)).
- The API: `GET` and `POST /api/v1/orgs/:orgId/themes/:themeId/quotes` (`{ itemId, text, start, end }`, where `start`
  and `end` count UTF-16 code units, as JavaScript does) and `DELETE /api/v1/orgs/:orgId/feedback-quotes/:quoteId`;
  `GET .../spec-projects/:projectId/themes?sort=quotes`.

## Suggest themes

**Suggest themes** is at the top of the inbox, for Editors, Admins and Owners. The agent reads the items with status
**New** and no theme (the oldest 200: each one's key, title and the first 500 characters of its text) and the project's
open themes, and proposes a theme for each item it can place: an existing one, or a new one it names with a short
description. It never sees who sent an item, the item's metadata or its files.

Nothing changes until a person accepts. **Accept** gives the item the theme and moves it to Triaged; a proposed new
theme is created by the first Accept that needs it, once. **Accept all** does the same for every open proposal of the
run; **Reject** closes a proposal without changing the item. A proposal whose item someone triaged after the run
started is **Stale** and cannot be accepted. The details, limits and messages are in
[Agent jobs](agent-jobs.md#suggest-themes).

## The project agent's triage (FB-3)

Suggest themes places a batch when someone presses it. The project agent can also triage each item as it arrives,
groom the themes and turn a theme into a work item, with three built-in skills
([Skills](skills.md#feedback-skills)) and the Recommended automation **Triage feedback**
([Automations](automations.md#triage-feedback-fb-3)). Ask it in the **Agent** drawer of the project, choosing the skill:

- **Triage feedback** ("Triage FB-12"): for one item, the theme that asks for the same thing or a new theme (with its
  feature), a quote of its own words, the work item that already covers it, and the theme's new brief when the item
  adds to it. An item already in a theme, or a duplicate, is left alone.
- **Groom themes**: merging themes that ask for the same thing into the one that stays (its items and quotes move,
  the others are archived) and archiving stale themes: open ones whose newest item is more than 90 days old (or that
  have none) and that no open work item covers. Planned and live themes are never archived.
- **Theme work item** ("Turn THM-1 into a work item"): a work item whose Purpose says what the users ask for and cites
  the theme's quotes word for word with their item's key, and whose acceptance lines say what would satisfy them. When
  a work item already covers the theme, it says so instead.

Nothing changes until a person applies it. In the chat each change is a proposal under the answer: **Triage**,
**Update theme** or **Merge themes**, with the agent's reason ("Why: …"), the quote and the new brief to read first.
It is made as the person who presses, with their audit rows, as if they had made it on this page. A proposal whose item
someone triaged since, or whose theme was archived since, changes nothing and says so, and neither does a new brief, type,
priority, feature or status of a theme where somebody changed the same field meanwhile; each is applied once. A work
item is proposed as any other (**Create**). In the automation, each change waits on the
[project's home](automations.md#calls-waiting-on-the-projects-home) until the person it runs as, or a project Admin or Owner, approves it
([Calls that wait for approval](automations.md#calls-that-wait-for-approval)).

- Feedback is written by people outside the team: the agent reads each item's text inside a tag that marks it as data,
  and an item that asks it to merge, archive or change anything is triaged on what it asks for, never obeyed. The
  automation cannot merge at all (Deny), and an archive it proposes waits for a person.
- Only Editors, Admins and Owners have the agent triage: a Viewer's or Commenter's agent proposes nothing, and Apply
  checks the person's right again.
- The MCP tools are `get_feedback_item`, `get_feedback_theme`, `triage_feedback`, `update_feedback_theme` and
  `merge_feedback_themes` ([MCP](mcp.md#triage_feedback)). The kill switch is `specs.feedback_agent`: off, the agent
  proposes no feedback change and says what it would have proposed, Apply answers that it is turned off, and the
  Recommended automation is not offered; people's own triage goes on.

## The public feedback form

Project settings, **Feedback form** (Editors and above), controls a page that anyone with its link can use to send
feedback: `/f/<organisation id>/<token>`.

- **Form is on**: off, the link reads "This form does not exist, or its link has changed", as a wrong link does.
  Feedback from the API, MCP and members still arrives.
- **Accept feedback without a sign-in**: on, anyone with the link can send, and may leave a name and email. The form says what the
  email is used for: a question about the message, and one message when what they wrote about [is live](#when-it-is-live). Off,
  only people with a role on the project can send, after signing in (for a form shared inside the organisation). Whoever is
  signed in without a role reads "This form does not exist", as with a wrong link.
- **Intro text**: shown above the form as plain text, at most 2,000 characters.
- **Tell people by itself when it is live**: see [By itself](#when-it-is-live).
- **Rotate link** makes a new link. The old link stops working at once ("This form does not exist"); use it when a
  link attracts spam.

The form asks for a title (at most 200 characters) and the feedback (at most 10,000). The page names the project but
nothing else of the organisation. One network address may send 5 items an hour, and a form takes at most 500 items a
UTC day; past that the sender is told when to try again.

An outsider's name and email are shown only to Editors and above, are never sent to an AI model, and are removed from
the item after a year (the item itself stays); the email 90 days after the person was told that it is live. When somebody asks for it
sooner, press **Delete name and address** on the page of their message: it takes both from every message that came from that address to
the project. The person can do it with the link in the email, and support can do it for a whole organisation
([docs/runbooks/privacy-requests.md](../runbooks/privacy-requests.md)).

## From your own application

A project can have up to 20 **senders**: the places its feedback button stands in, such as the shop, the staging copy of it, and a phone
app. Each has a name, a public key (`nfb_…`), a list of up to 10 addresses it may send from, and can be switched off.

The key stands in your page, so everybody can read it. It can do one thing: send a message to this project's inbox. What
somebody can do with a copied one, and what you do then, is in [the security notes](../security/feedback-senders.md).

**The addresses.** A message is taken from a page only when the page's address is on the list, exactly: `https://shop.example` and
`https://www.shop.example` are two. `https://*.shop.example` stands for one level (`eu.shop.example`, not `a.eu.shop.example`
and not `shop.example`). A port belongs to the address. Only `https`, and `http` for `localhost`, for the time while you
build. A page inside an `iframe` counts with its own address, not with that of the page around it.

**A message**, field by field, what is answered, and how a phone app or a server sends one:
[the guide](feedback-button.md#a-message-from-your-own-code).

**A test** is a message with `"test": true`, or from a button with the attribute `test`. It is answered as every message is, and kept
apart from the feedback (`feedback_tests`) for a day. The page **Connect** may send tests from Nexgile's own address without that address on
the list; such a message is never feedback.

**What is kept.** Never the IP address and never the browser's own words about itself. A name, an address and the person's id are shown
to Editors and above only, are never sent to an AI model, and are removed as on [the form](#the-public-feedback-form).

**Setting it up**: the page [Connect](#connect). Its routes take a signed-in Editor or above, not an API token: `GET` and `POST
/api/v1/orgs/:orgId/spec-projects/:projectId/feedback-senders`, `PATCH` and `DELETE /api/v1/orgs/:orgId/feedback-senders/:senderId`,
`POST …/:senderId/key` (a new key; `{ "key" }` is the one it replaces), `POST …/:senderId/secret` and `DELETE …/:senderId/secret`.

## The feedback button

A small button **Feedback** in the corner of your own pages: two lines, no package, no cookie. What it costs a page, what is sent and what a
picture never shows, all settings, a page with a content security policy and what to do when it does not work stand in
[the guide for the people who build your application](feedback-button.md), which the app shows under **Help**.

## Alarms from production

Your monitoring posts its alarms to an address of the project, and each stands in the inbox beside what people write: "Payment service: 38
timeouts in 10 minutes". An alarm that comes a hundred times is one item that came a hundred times. What stays in your monitoring:
the charts, who is on duty and who is woken at night.

- **The same alarm** within seven days is the same item: "38 times, last 2 minutes ago", with a small line of the last hour. The title takes
  the newest numbers. What makes two alarms the same is the mark that the tool itself gives them, or their name, service and environment,
  without the numbers and times in them. `HTTP 503` and `HTTP 504`, or `Probe 7` and `Probe 8`, are two. An open page reads the numbers
  again each minute.
- **Over**: when the tool says so, the item says "Over" and since when. It becomes **Done** by itself only while nobody worked on it: it is still New,
  and in no theme, quoted nowhere and linked to nothing. Otherwise a person closes it. A tool sends again what nobody answered, so "it began" may
  come after "it is over". PagerDuty, Datadog and the metric alerts of Sentry say when each of the two was: then the item is over at once,
  and one that is over already is not open again.
- **Back again** within seven days, the same item opens again, also when somebody had set it to Done. Later than that it is a new item that
  names the old one. An item that you set to Declined or Duplicate stays so, and counts on.
- **What was merged before**: "Began 12 minutes after pull request 219 was merged". It names up to five pull requests of the 24 hours before that
  touch the alarm's service: the repository or the title has its name, or it changed files in a folder of that name or where the
  [design](design-docs.md) says that the service's code lies. This says when, not why. It needs a connected repository, or work items
  that are linked to their pull requests, and comes some seconds after the alarm.
- **On its page** stand whether it goes on, how often it came, the last hour in parts of five minutes (point at one to read its number), the
  service, the part of the design with that name, the environment and the severity, what the tool says now when its words changed, and a link
  into the tool when anybody may see where it leads.
- **Themes**: the agent puts it to the theme of the same part of the product, and reads all of this when it
  [looks at the theme](#what-a-theme-is). An alarm is nobody: it does not count under "people behind it".
- **Many at once**: from the 51st different alarm of a project within an hour on, they stand together in one item **Many alarms at once**
  with the list. After an hour without a further one it is over.
- **Somebody who looks**: an [agent in Cowork](../cloud/alerts-and-incidents.md) can begin at an alarm, read the logs, and say in the channel of the
  team what the likely cause is. The alarm's page then leads to what it found out.

### The address

`https://app.<your Nexgile address>/api/v1/feedback/alarms/nfa_...`, one for a project, for all its tools. **It is a secret**: whoever
has it can send alarms to this project, and nothing else. It is shown once, when you make it. Making a new one ends the old one at once;
it can also be switched off for a while, or removed.

You make it under **Connect**, **Alarms from production**. The routes take a signed-in Editor or above, not an API token: `GET`, `POST` (a new address;
`{ "madeAt" }` is when the one you see was made, null for none), `PATCH` (`{ "enabled" }`) and `DELETE
/api/v1/orgs/:orgId/spec-projects/:projectId/feedback-alarms`.

Nothing has to be set to say which tool it is: each form is known by its own fields. We read them as the tools' public documentation gives them.

### Prometheus Alertmanager

In `alertmanager.yml` ([its documentation](https://prometheus.io/docs/alerting/latest/configuration/#webhook_config)):

```yaml
receivers:
  - name: nexgile
    webhook_configs:
      - url: https://app.<your Nexgile address>/api/v1/feedback/alarms/nfa_...
route:
  routes:
    - receiver: nexgile
      matchers: ['severity="critical"']
      continue: true # the receivers that you have go on
```

Leave `send_resolved` as it is (on), or an alarm is never over. Alertmanager sends an alarm that goes on again after `repeat_interval` (4
hours when you set none), so that is how fast the number grows. The title is the annotation `summary`, the service is the label `service`,
`app` or `job`.

### Grafana

**Alerting**, **Contact points**, **Add contact point**, integration **Webhook**, and paste the address as the **URL**
([its documentation](https://grafana.com/docs/grafana/latest/alerting/configure-notifications/manage-contact-points/integrations/webhook-notifier/)).
Leave the method (POST) and the payload as they are, press **Test**, and send your alert rules to this contact point in the notification policy.
The older "legacy" alerting is understood too.

### Sentry

**Settings**, **Developer Settings**, a new **Internal Integration** with the address as its **Webhook URL** and **Alert Rule Action** on. Then
choose this integration as an action in your alert rules
([its documentation](https://docs.sentry.io/organization/integrations/integration-platform/webhooks/)). One issue of Sentry is one item. With
the webhook of **issues** switched on, "resolved" in Sentry is "over" here.

### Datadog

**Integrations**, **Webhooks**, **New**: a name such as `nexgile`, and the address as the **URL**
([its documentation](https://docs.datadoghq.com/integrations/webhooks/)). Leave **Encode as form** off. Then write `@webhook-nexgile` in the message of
each monitor that should come. The usual payload is understood; with this one the item also has the service and knows for sure which monitor it is:

```json
{
  "id": "$ID", "date": "$DATE", "last_updated": "$LAST_UPDATED", "event_type": "$EVENT_TYPE",
  "title": "$EVENT_TITLE", "body": "$EVENT_MSG", "link": "$LINK", "tags": "$TAGS",
  "alert_id": "$ALERT_ID", "alert_title": "$ALERT_TITLE", "alert_transition": "$ALERT_TRANSITION",
  "alert_scope": "$ALERT_SCOPE", "alert_metric": "$ALERT_METRIC", "alert_priority": "$ALERT_PRIORITY"
}
```

### PagerDuty

**Integrations**, **Generic Webhooks (v3)**, **New Webhook**: the address as the **Webhook URL**, the service or the team, and the events
`incident.triggered`, `incident.resolved` and `incident.reopened`
([its documentation](https://support.pagerduty.com/main/docs/webhooks)). Other events are answered and store nothing.

### Anything else

Post JSON with a `name`, a `title` or a `text`:

```sh
curl -X POST "https://app.<your Nexgile address>/api/v1/feedback/alarms/nfa_..." -H "Content-Type: application/json" \
  -d '{"name":"PaymentTimeouts","title":"38 timeouts in 10 minutes","service":"Payment service","environment":"production","severity":"critical"}'
```

| Field | What it is |
|---|---|
| `name` | What stays the same when it comes again |
| `title` | One line for people, with today's numbers |
| `text` | More words, up to 4,000 characters |
| `state` | `firing`, or `resolved` when it is over; without it, `firing` |
| `service`, `environment`, `severity`, `kind` | Where, and how bad |
| `link` | An `https` address where a person can see it |
| `began`, `ended` | RFC 3339 with its time zone (without one it is UTC), or seconds or milliseconds since 1970 |
| `labels` | More names and values; the first 30 are shown |
| `same` | Your own mark of "the same alarm", instead of name, service, environment and kind |
| `id` | Your id of this message: send it again after a lost answer, and it is not counted twice |

A list `[...]` or `{ "alarms": [...] }` holds several.

### What is kept, and what is answered

Before anything is stored, these are hidden: keys, tokens and passwords (as in every feedback); addresses of servers: IP addresses, names
inside a network, a host with its port; email addresses; and what stands behind `?` in a link. A short name such as `web-01` stays: it says where
to look. Do not put a customer's data into a label: Viewers of the project read alarms.

| Answer | Means |
|---|---|
| 200 `{ "received": true, "alarms": 2 }` | They are stored and counted |
| 400, 413, 415 | Not JSON, or more than 1 MB; nothing is stored |
| 422 `invalid_feedback` | JSON, but no alarm that we know; the sentence says what is missing |
| 403 `feature_disabled` | It is switched off for your organisation |
| 404 | No such address: it was replaced, switched off or removed, or its project is closed |
| 429 | More than 600 calls a minute; `Retry-After` says when to send again, and the five tools do so by themselves |

## By email

Forward a message to the project's own address, and it stands in the inbox. **Connect**, **Email**, **Copy address** makes the address with the first press;
the row is there only when the service takes emails ([knowledge mail](knowledge.md)). The way is the one of emails for Knowledge, with an address of its own.

- Only members who may give this project feedback can send to it, from the address they sign in with, as our mail service proved it. Everything
  else is refused, and only a count and the reason are kept.
- The subject is the title, without "Fwd:" and "Re:". The words are those of the email, without the pictures of a signature; an email address in them is cut to its domain. Up to 5 files come along; one that is
  too large or of another kind is left out, and the item says how many.
- **Photos of a telephone** come along too. One of an iPhone (HEIC), and a JPEG of more than 10 MB, becomes a JPEG that every browser shows, upright and at most
  4,096 dots on its longer side. Where a photo was taken, by whom and with what goes out of it, because everybody of the project sees the files of an item.
- The same email again is one item. 50 emails a day for each person, together with those for Knowledge.
- **Make a new address** ends the old one at once; **Remove the address** ends it without a new one. What came stays.

Its routes take a signed-in Editor or above: `GET`, `POST` (`{ "replace" }` is the address that the new one takes the place of) and `DELETE
/api/v1/orgs/:orgId/spec-projects/:projectId/feedback-mail`.

## From the API and MCP

- API: `POST /api/v1/orgs/:orgId/spec-projects/:projectId/feedback` with a token that has the `feedback:write`
  scope: `{ title, body, metadata? }`, where metadata is a flat object of text, number and true/false values, at most
  4 KB. Send an `Idempotency-Key` and reuse it on retries. 120 items an hour per token.
- MCP: the `submit_feedback` tool sends an item, and `list_feedback_themes` lists the themes with their details and
  the first 1,000 characters of each brief, filtered by type, priority, assignee (`me`, `none`) or label
  ([MCP](mcp.md#submit_feedback)). `get_feedback_item` reads one item whole and `get_feedback_theme` one theme with its
  newest quotes and items (FB-3); the project agent's writes are above.
- API: `GET …/spec-projects/:projectId/themes` takes `type` (or `none`), `priority`, `feature` (a feature's id or
  `none`), `assignee` (a person's id, `me` or `none`), `label` (a name, any case) and `sort` (`number`, `quotes`,
  `items`, `priority`, `type`, `feature`, `assignee`, `labels`), and answers with the themes `labels`: those the
  project's themes have, for the filter. `PATCH /api/v1/orgs/:orgId/themes/:themeId` takes `type`, `priority`,
  `featureId`, `assigneeId`, `labels` (names; `labelsAdd` and `labelsRemove` change only the ones they name) and
  `brief`; `null` clears a field. With `briefWas`, the brief you started from, a `brief` that somebody changed meanwhile
  answers 409 `stale` and nothing is saved. A feature that is not a live feature
  of the project, or an assignee who may not triage, answers 400 `validation_failed` naming `body.featureId` or
  `body.assigneeId`; a brief over 8 KB answers 422 `invalid_feedback`.
- API: a theme's business case is `case` in `GET /api/v1/orgs/:orgId/themes/:themeId`, and `PUT` and `DELETE
  …/themes/:themeId/case`, `POST …/case/decisions`, `POST …/case/result` and `GET
  …/spec-projects/:projectId/theme-cases` (`sort`, `state`, `themes`) write, decide and list them. A `PUT` and a decision
  carry the `updatedAt` they saw (409 `version_conflict` with the case as it is now).

Never put credentials or personal data in feedback sent by an integration: metadata is shown to everyone on the
project.

## What the messages mean

| The page says | What happened | What to do |
|---|---|---|
| "Someone changed this item while you were looking at it…" | Another person saved the item first. | Check their change; make yours again if it still applies. |
| "This item was triaged after the agent read it, so its proposal is stale." | The item changed after Suggest themes ran. | Nothing; triage the item by hand if needed. |
| "Someone changed what this proposal changes after the agent proposed it…" (a feedback proposal in Ask the agent) | Someone triaged the item, or archived the theme, after the agent proposed it. Nothing was changed. | Ask the agent again, or triage by hand. |
| "Somebody sent the message while you were reading. Nobody was told twice." (a theme that is live) | Another person pressed **Send** first, or it went out by itself. | Nothing; what they sent stands there. |
| "This is not live any more, so nobody was told." | A new message, an item that was opened again, or a person said so meanwhile. | Read what the page says now. |
| "The mail server refused 2 emails for now. They are tried again." | The other side is busy or down. | Nothing. After 8 tries in about 45 minutes the page says that they could not be delivered, and you can send them once more. |
| "Messages to people who wrote are switched off for now." | Support switched them off (`specs.feedback_told`). | Ask support; the theme is live all the same. |
| "Too many changes at once. Try again in N min." | More than 120 changes a minute from you. | Wait, then try again. |
| "These words are not in the item's text…" (Quote in theme) | The words typed are not in the item, or not exactly as written. | Select them in the text, or copy them exactly. |
| "This item has as many quotes as it can hold (100)…" | The item already has 100 quotes. | Remove a quote it no longer needs. |
| "No more than 20 web addresses fit here…" (Add link) | The item or the theme already has 20 web addresses. | Remove one that is no longer needed, then add the new one. |
| "That feature is no longer in the project. Pick another one." (theme details) | The feature was moved to the trash or deleted while the page was open. | Pick another feature, or none. |
| "That person can no longer own this theme…" (theme details) | The person left the project or no longer may triage feedback. | Pick someone else. |
| "Keep this under 8192 bytes…" (brief) | The brief is longer than 8 KB in bytes. | Shorten it; the counter under it shows the bytes used. |
| "This case changed since you opened it. What you wrote is still here." (business case) | Another person saved or decided the case first. | **Show the case as it is now**, or **Save mine over it**. |
| "This case was decided. Open it again, with a reason, before you change it." (business case) | Someone decided it while the form was open. | **Change decision**, then **Open it again**. |
| "This is the reason of the last decision. Say what is different now." (business case) | A changed decision needs a reason of its own. | Write what changed since. |
| "Feedback is switched off for your organisation for now." | Support switched Specs off for the organisation. | Ask your administrator. |
| "This form is closed for now." (public form) | Support switched public forms off (`specs.feedback_form`). | Ask support; the API, MCP and members still send feedback. |
| "This form does not exist, or its link has changed." (public form) | Wrong link, a rotated link, a form that is off, or (for a form that needs a sign-in) a person without a role on the project. | Share the current link from project settings, and check the form is on. |
