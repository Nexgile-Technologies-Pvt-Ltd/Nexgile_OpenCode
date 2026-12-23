# Tickets from Jira

A company that has worked for years has its requirements, bugs and decisions in Jira. This page is how Nexgile Specs reads
them from there: a Jira project is copied into a Specs project, the copy follows what changes in Jira, and the agent makes
features, requirements and work items from it, group by group. Nexgile **only reads**. Nothing is ever written to Jira.

The service is the "Tickets from Jira" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#tickets-from-jira). Importing a Jira **file** (CSV, XML
or JSON) works as before, without any connection:
[Import from Jira or old documents](skills.md#import-from-jira-or-old-documents).

## Connect Jira

An Owner or Admin of the organisation connects Jira once, under **Settings, Connections** (the same page as
[SharePoint and Confluence](knowledge.md#connections-to-sharepoint-and-confluence)). It works with **Jira Cloud** and with
**Jira Data Center** from version 8.14 on.

1. Press **Connect a system** and choose the kind. **Open the guide** or **Copy its address** and send it to the person who
   runs your Jira: [Connect Jira to Nexgile Specs](connect-jira.md). It opens without an account. They make an account that
   may only read, and send you its token.
2. Enter the address, the token and the day it ends.
3. **Projects** may stay empty: then every project the account sees can be chosen. Name some to make sure that Nexgile
   reads no other.

Nexgile signs in at once and says what does not work. When the account could also change tickets, it says so and asks
before it stores the token. A Jira that only your own network reaches cannot be connected.

For Jira Cloud the token is the one of a **service account** of your own organisation at Atlassian. Nexgile has no app of
its own at Atlassian that you would have to agree to.

## Choose the projects

Open a project in Specs, then **Settings, Jira tickets**. **Add Jira projects** lists the projects of the connection; find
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

Comments, attached files and logged work are not copied.

**A ticket without its text.** When a ticket's text holds something that looks like a password or a key, or personal data
that your organisation refuses ([personal data](personal-data.md)), the ticket is copied with its key, type and status but
without its text, and the card says how many these are.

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
2. It proposes the **features** that the group describes and that the project does not have yet, with their requirements. For a
   feature that is there already it suggests what the group adds.
3. It asks on a card whether to make the work items. You press **Create** under each feature first, then answer **Create them,
   then go on**, or **Stop here**.
4. It proposes the **work items**, 20 at most in one proposal, each with its type, the status it starts in, its acceptance
   criteria and a link to its ticket. A blocked one says why. **Create work items** makes them.
5. It says the numbers of the group, such as "Payments (SHOP-1): 42 read = 18 proposed + 3 imported before + 12 done + 1 epic
   + 8 left out (5 not changed since 2024-01-01, 3 closed without being built)." At the end it says the same for all of them.
   Nexgile counts these numbers; the agent only repeats them.

**Nothing exists until you press Create**, and nothing changes in Jira. You can stop after any group and ask for the next one
later.

**A group again.** Change what a type becomes, or the day, save, and ask: "Import the group SHOP-1 again." Only the tickets that
have no work item yet are proposed. A ticket never gets a second work item: when two chats propose the same one, the second
**Create work items** leaves it out and names the item that is there. A work item that was **canceled** does not count, so its
ticket is proposed again.

**A ticket whose text was not copied** ([above](#what-is-copied)) is proposed with its title, and the agent says so.

**Without a connection** the same skill imports a file, as before: attach the CSV or JSON export to the question.

An operator can turn the import from the copy off (`specs.agent_tracker_items`,
[kill switches](../runbooks/kill-switches.md#specsagent_tracker_items)). The button is gone then, and importing a file still
works.

## Is it complete?

The card of each project says two numbers: the tickets that are copied here, and **"The account sees 38,412 tickets. Compare
with the number in Jira."** Open the project in Jira and search for all its tickets: the number should be the same. When Jira
shows more, the account does not see them all. The usual reason is a security level that hides some tickets from it.

**Details** shows the types and statuses with their numbers, what each status means (to do, in progress or done, as Jira
says it), and the last ten readings.

## How it is kept up to date

- The **first reading** takes every ticket. 40,000 tickets take minutes, or longer when Jira slows Nexgile down.
- After it, Nexgile reads **every hour** what changed. **Read now** does it at once, at most every 5 minutes.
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
| **Not read**, "The sign-in was refused" | Ask the person who runs your Jira for a new token, then **Replace sign-in** under **Settings, Connections**. |
| **Not read**, "This project is not in Jira any more, or the account cannot see it" | Ask whether the account is still in the project. |
| **Not read**, "more than 100,000 tickets" | One Jira project can have at most 100,000 tickets. |
| Fewer tickets than in Jira | The account does not see all of them; ask about security levels. |
| No button **Import with the agent** | You need to be an Editor, Admin or Owner of the project, and tickets must be copied. |
| "This project has no copy of the skill" | Somebody deleted it. Add **Import from Jira or old documents** on the project's **Skills** page. |

An operator can turn the reading off (`specs.trackers`, [kill switches](../runbooks/kill-switches.md#specstrackers)). The tab
is gone then, nothing is read, and the copies stay.

## For operators

- **How much it takes.** 40,000 made-up tickets with a description of about 500 characters each took 40 MB of the database
  (32 MB of rows, 8 MB of indexes) and 11 seconds against the made-up Jira. A real Jira is slower: it answers 100 tickets a
  call at most, and one call runs at a time for each project.
- **Look at a project**, as the organisation: `select id, state, seen, read_at, next_read_at from tracker_projects;` and
  `select kind, state, phase, expected, read, failures, waiting_code, next_step_at, error_code from tracker_runs order by
  started_at desc limit 10;`. Do not copy keys, names or addresses into a ticket.
- **Log events**: `trackers.run_started`, `trackers.run_waiting`, `trackers.run_ended`, `trackers.step_failed` (one turn
  failed, another follows), `trackers.runs_lost` (their job had gone, the next schedule starts one), `trackers.removed`. They
  hold ids, counts and words of ours only.
- **Metrics**: `tracker_tickets_total{result}`, `tracker_waits_total{reason}`, `tracker_runs_total{state}`. Many
  `unreachable` in one organisation is its Jira; in many at once it is Atlassian, or our own way out of the network.
- **Try it on your machine**: the local stack has a made-up Jira Cloud and Data Center
  ([local-stack.md](../cloud/local-stack.md)); `curl http://127.0.0.1:4140/_dev` says their addresses and tokens.
