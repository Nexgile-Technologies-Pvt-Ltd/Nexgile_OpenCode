# Tickets from Linear

Nexgile Specs reads the issues of Linear as it reads [tickets from Jira](jira.md): a team of Linear is copied into a Specs project, the
copy follows what changes there, the agent imports it, work items can follow their tickets, and changes and new issues can go back.
People can also delegate an issue to the agent or mention it, and follow its work in Linear ([agents in tickets](../cloud/agents-in-tickets.md)).
This page says what is different. Everything else is on the page about Jira, with the same pages, buttons and rules.

**An issue is called a ticket here.** Its key is the one that people know, such as `ENG-12`. **A project of Jira is a team here**: what
Linear calls a project is a component of a ticket.

Nexgile **only reads** until an Owner or Admin presses [**Start**](jira.md#start) and gives it a sign-in that may write. The service is the
"Linear" section of [`apps/platform-api/README.md`](../../apps/platform-api/README.md#linear).

This is behind the switch `cloud.ticket_agents`, off until the test walk of
[#2295](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2295)
([the runbook](../runbooks/kill-switches.md#cloudticket_agents)). While it is off, Linear cannot be connected; what is connected
already goes on.

## Connect it

Open the Specs project, **Settings, Tickets**. While nothing is copied, the page asks **Where do your tickets live?** Choose **Linear**, and
press **Connect**. The guide beside the button is for an admin of your Linear workspace: [Connect Linear](connect-linear.md).

- **An app of your workspace**: its Client ID and its Client secret. It belongs to nobody, and the agent has a name of its own there.
- **A person's API key**: where you do not want an app. What Nexgile writes stands under the name of this person.

No address is asked for, because both belong to one workspace. **Teams** holds the keys of the only teams that may be read. Without one
you choose from every team that the app or the person sees.

This connection is for tickets. The connection by which an agent uses Linear in a chat is another one, under **Settings, Connectors**, and
it stays as it is.

## What is copied

| In Linear | Here |
|---|---|
| Title, description, status, priority, labels, due date | The same |
| Parent issue | The parent, or the epic when it is the top of several |
| Cycle | The sprint |
| Project, and its milestone | The component, and the version |
| Assignee, creator | The assignee and the reporter |
| Blocks, is blocked by, relates to, duplicates | The links |
| Estimate | The estimate |
| The changes of the status, and the keys that the issue had in other teams | The changes |
| Comments | The newest 500 |

- **Files and attachments are not listed.** They are links in the text, which open only for a person who is signed in to Linear.
- **Comments.** Whoever can open an issue can read all its comments, so there are two choices: **All comments** or **No comments**.
- **Archived issues** stay in the copy, as they are in Linear. **Deleted issues** are gone here too, and come back when somebody restores
  them in Linear.
- **An issue that goes to another team** gets another key there. It is gone from the copy of the first team, and is a new ticket in the copy
  of the other one, when that is copied too. Its former keys lead to it.
- **A team that gets another key** is read again completely by itself. Tickets, work items and links stay the same ones, under the new key.

## What the tickets become

**Types.** Linear has none. An issue with sub-issues, which is no sub-issue itself, is an epic here. One with the label **Bug** is a bug.
Every other one is an issue.

**Statuses** belong to a team, and each is of one kind that says what it means:

| In Linear | Here |
|---|---|
| Triage, Backlog, Todo, and every other status before the work | Open |
| The statuses of the kind *Started* | In progress, and In review when the name says so |
| *Completed* | Done |
| *Canceled* and *Duplicate* | Canceled |

You can change every row under **What the tickets become**, as for Jira.

**Priorities** are the same five for everybody in Linear, so there is nothing to choose: Urgent, High, Medium, Low and No priority.

## Work items that follow, and changes that go there

[Work items and tickets in step](jira.md#work-items-that-follow-their-tickets) works in the same way. What is different:

- **Hear of changes at once.** Linear lets only an admin make a webhook, and thinks of its secret itself. So the page shows the address,
  the team and the events for the form there, and has a field for the **Signing secret** that Linear shows afterwards. When the
  connection has the API key of an admin, **Make it in Linear** does all of this. Without a webhook Nexgile asks every 5 minutes, and nothing
  is lost.
- **Triage and Duplicate** are no statuses that a ticket gets from Nexgile. An issue becomes a duplicate only together with the one that it
  repeats, and what waits in Triage was never taken by the team. Both are read.
- **The priority None** is sent, as No priority: it is a priority in Linear.
- **Labels.** A label that neither the team nor the workspace has is made in the team. Of a group of labels an issue has only one: when
  two are to be set, Linear refuses it, and the work item says so.
- **Mentions** in a text stay what they are: Linear keeps them as the address of a person's page.
- **A new issue of the type Bug** gets the label **Bug** of the team.

**Start** asks for a sign-in that may write. [The same app can do it](connect-linear.md#when-changes-go-to-linear). Nexgile checks at once whether
it may write, and makes no issue for that.

**[A whole spec](jira.md#make-a-whole-spec-in-jira)** becomes one issue, each requirement a sub-issue of it, and each task a sub-issue of its
story. You can choose other types.

## An agent that works on an issue

[Agents in tickets](../cloud/agents-in-tickets.md#in-linear) says how to switch it on and what stands in the issue. An issue is delegated to the app, and the person it is
assigned to stays that.

## How much it reads

50 issues in a call, with what belongs to them; the comments of an issue with many are read on by themselves. Linear counts questions and
their weight: 5,000 questions an hour for an app, 2,500 for an API key. When it says that it is too much, Nexgile waits as long as it is told, and
the card says until when. One team can have at most 100,000 tickets.

## When something is wrong

| It says | What to do |
|---|---|
| **The app may not sign in by itself yet** | An admin turns on **Client credentials tokens** in the settings of the app in Linear |
| **Linear refused it** | Is it the newest secret? One that was made anew ends the one before. An API key ends when its person leaves, or when somebody deletes it |
| **No access to team** … | A private team: add the app to it. A key that was limited to some teams: make one that sees this team too |
| **It belongs to another workspace** | A connection stays with its workspace, or the tickets of two would be mixed. Connect the other one by itself |
| **Until it is entered here, Nexgile takes no message** | The webhook needs its **Signing secret**, which stands on its page in Linear |
| **A message came without the right secret** | Somebody made the secret anew in Linear. Enter the new one |
| Everything else | [When something is wrong](jira.md#when-something-is-wrong) on the page about Jira |

The other switches are those of Jira: `specs.trackers`, `specs.tracker_sync`, `specs.tracker_sending`, `specs.tracker_comments` and
`specs.agent_tracker_items` ([kill switches](../runbooks/kill-switches.md#specstrackers)).

## For operators

- **Look at a project, log events and metrics** are the same as [for Jira](jira.md#for-operators). `kind` of `knowledge_connections` is `linear`.
- **Try it on your machine:** the [made-up Linear](../cloud/local-stack.md#fake-document-systems) of the local stack has two teams, and
  `curl http://127.0.0.1:4140/_dev` says the sign-ins. It speaks after Linear's published schema, and a test holds every question that Nexgile asks against that schema.
- **What was not tried against the real one:** a connection, a webhook and a change were tried only against the made-up Linear. The steps for a real workspace
  are in [#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294).
