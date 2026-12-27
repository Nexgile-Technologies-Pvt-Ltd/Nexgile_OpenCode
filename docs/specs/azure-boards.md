# Tickets from Azure DevOps Boards

Nexgile Specs reads the work items of Azure DevOps Boards as it reads [tickets from Jira](jira.md): a project of Azure DevOps is
copied into a Specs project, the copy follows what changes there, the agent imports it group by group, work items can follow
their tickets, and changes can go back. This page says what is different. Everything else is on the page about Jira, with the
same pages, buttons and rules.

**A work item of Azure DevOps is called a ticket here**, so that it is not mixed up with a work item of Nexgile. Its key is
its number: `#1234`.

Nexgile **only reads** until an Owner or Admin presses [**Start**](jira.md#start) and gives it a sign-in that may write. The
service is the "Azure DevOps Boards" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#azure-devops-boards).

## Connect it

An Owner or Admin of the organisation chooses **Azure DevOps Boards** under **Settings, Connections, Connect a system**. **Open the
guide** is for the person who runs your Azure DevOps: [Connect Azure DevOps Boards](connect-azure-boards.md). It works with Azure
DevOps Services, not with a server of your own.

You sign in with an application of your Microsoft Entra ID (a certificate or a client secret), or with a personal access token.
Enter the address of the organisation, and under **Projects** the names of those that Nexgile may read, one on each line. This
connection is not the one of your [repositories](../cloud/azure-devops.md): each has its own sign-in and its own rights.

Then open the Specs project, **Settings, Tickets**, and press **Add projects**.

## What is copied

| In Azure DevOps | Here |
|---|---|
| Title, description, type, state, priority, tags, area, iteration, dates | The ticket's title, text, type, status, priority, labels, component, sprint and dates |
| **Repro Steps** of a bug | The text of the ticket, instead of the description |
| **Acceptance Criteria**, and the estimate (**Story Points**, **Effort** or **Size**) | Copied by themselves, without choosing them under **Own fields** |
| The parent, and links to other work items | The epic or parent, and the links |
| The changes of state, type and resolved reason | The last 50 |
| Comments | The newest 500 |
| Attached files | Name and size; the file when somebody needs it |

Text becomes Markdown, from HTML and from the Markdown that Azure DevOps has had since 2025. Test plans, test suites, test
cases, shared steps, reviews of code and requests for feedback are copied with their type and are left out of an import.

**Comments.** Azure DevOps has no comments for only some people: whoever can open a work item can read them all. So **Comments** on the
card has two choices: **All comments** or **No comments**. Everybody in the Specs project can then read them here. An **area** can hide
work items from the account that Nexgile uses; those are not here, and are not counted
([how](connect-azure-boards.md#some-work-items-must-stay-hidden)).

## The ready mappings

A project of Azure DevOps is made with one of four processes. Nexgile knows them, so it asks nothing about their types and states:

| Process | A work item for | Left to look at |
|---|---|---|
| **Agile** | User Story, Bug, Task, Issue | Nothing |
| **Scrum** | Product Backlog Item, Bug, Task, Impediment | Nothing |
| **CMMI** | Requirement, Change Request, Bug, Task, Issue, Review | Nothing |
| **Basic** | Issue, Task | Nothing |

In each of them **Epic** and **Feature** are features with the tickets in them, and a **Risk** is left out. The agent imports each
Feature as a group of its own; asked for an Epic, it goes through the Features in it. A state goes by its
category in Azure DevOps: proposed is Backlog, in progress is In progress, resolved is In review, completed is done, and removed is
left out. A work item that was closed as a duplicate, as designed or for another such reason counts as not built. Priority 1 is
urgent, 2 high, 3 medium and 4 low.

**What the tickets become** says which mapping it began with, such as "Azure DevOps Agile, version 1". The agent says it too when it
imports. If something looks wrong, tell our support this name and version. You can change every row and save it, as for Jira.

**A process of your own** is made from one of the four and keeps its types. Nexgile finds it by them, also when they have other
names. What you added yourself is suggested by its category; when that says too little, the row says that nobody knows it yet and
you choose.

## Work items that follow

[Work items and tickets in step](jira.md#work-items-that-follow-their-tickets) works in the same way. What is different:

- **A work item of Nexgile that is canceled** moves its ticket to **Removed**. A type without such a state, such as **Bug** in the process
  Agile, stays where it is, and the work item says so.
- **Each type has its own states.** A **Task** in the process Agile knows no **Resolved**: while its work item is in review, it is
  **Active**.
- **The reason** beside a state is the one that Azure DevOps sets when the state changes.
- **Labels are tags.** A tag has no comma and no semicolon: they become spaces there.
- **The due date** goes to the field that the type has: **Due Date**, **Target Date** or **Finish Date**.
- **The purpose** is written in the format that the text has there: HTML, or Markdown.
- **People** are found by their name and email address in Azure DevOps, and you choose who each is, as for Jira.

**Hear of changes at once** uses **service hooks**. Without them Nexgile asks every 5 minutes. **Make it by hand** shows an address, a
header with a secret, and the five events: an administrator of the project makes one subscription for each
([how](connect-azure-boards.md#service-hooks-when-your-colleague-asks-for-them)). **Make it in Azure DevOps** works when the account of
the connection may do this, which is much more than reading needs. Azure DevOps does not sign its messages, and people who may see the
service hooks of the project can read the secret there. So a message is only a sign to look: Nexgile takes the number of the work item from
it and reads the work item itself.

**Start** asks for a second sign-in: a personal access token, or an application of its own
([how](connect-azure-boards.md#a-second-one-that-may-write)). Nexgile asks Azure DevOps at once whether this account
may write in the project, without making a work item. When the rules of your process refuse a change, the work item shows the words of Azure DevOps, such as
"TF401320: Rule Error for field Resolved Reason".

**[A whole spec](jira.md#make-a-whole-spec-in-jira)** becomes a **Feature** (in the process Basic an **Epic**), each requirement a story of your
process, and each task a **Task** under its story. You can choose other types. Azure DevOps lets every type stand under another one, so a
task goes under its story also when it is no **Task**.

**The fields that your project wants** are asked for [above the button](jira.md#fields-that-your-project-wants), as for Jira: those that
your process requires and that have no default. **Optional** has the **Area** and the **Iteration**. The board of a team shows only
what is in its area, so choose it here when your project has areas. Without it a new work item is in the project itself.
When your process wants a description, or the **Repro Steps** of a bug, and the work item here has no text yet, the new one gets the
title as its text.

## How much it reads

It asks for the numbers of the work items first and then for 200 of them in a call, 20,000 numbers at most in one question. A project of
45,000 made-up work items took about 500 calls. Azure DevOps allows each account an amount of work in five minutes and says when it gets close:
Nexgile then waits as long as it is told, and the card says until when. One project can have at most 100,000 tickets.

## When something is wrong

| It says | What to do |
|---|---|
| **The sign-in was refused** when you connect | Is the application, or the person, a user of this organisation? Was the secret copied, and not its id? Has the token ended? |
| **No access to project** … | Add the account to the group **Readers** of this project. A name that was changed in Azure DevOps needs the new name in the connection. |
| Fewer tickets than in Azure DevOps | An area is hidden from the account. |
| A new tag does not get there | The account that writes has the access level **Stakeholder**, which cannot make tags. It needs **Basic**. |
| Everything else | [When something is wrong](jira.md#when-something-is-wrong) on the page about Jira |

The switches are those of Jira: `specs.trackers`, `specs.tracker_sync`, `specs.tracker_sending`, `specs.tracker_comments` and
`specs.agent_tracker_items` ([kill switches](../runbooks/kill-switches.md#specstrackers)).

## For operators

- **Look at a project, log events and metrics** are the same as [for Jira](jira.md#for-operators). `kind` of
  `knowledge_connections` is `azure_devops`.
- **Try it on your machine**: the [made-up Azure DevOps](../cloud/local-stack.md#fake-azure-devops) of the local stack has work items in
  three projects; `curl http://127.0.0.1:4141/_dev` says the sign-ins under `boards` and `boardsWriter`.
- What was only tried against the made-up Azure DevOps, and how to try it with a real one, is in issue
  [#1104](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1104).
