# Agents in tickets

Assign a ticket to the agent like to a colleague, or mention it in a comment. It works on the ticket in the cloud, and says in the ticket
what it does, what it asks and what came out (DOR-7, #2312; Linear: DOR-8, #2313). Nobody has to open the app for it.

It works for the tickets of **Jira Cloud and Jira Data Center** and of **Linear** that Specs follows ([Jira](../specs/jira.md),
[Linear](../specs/linear.md)). What this page says of Jira is true for Linear too, except what stands under [In Linear](#in-linear). For GitHub Issues, GitLab Issues
and Azure Boards [the label](../specs/automations.md#build-it) starts the agent, as before.

This is behind the switch `cloud.ticket_agents`, off until the test walk of
[#2295](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2295)
([the runbook](../runbooks/kill-switches.md#cloudticket_agents)). It needs `cloud.start_outside` too. It was tried with a made-up Jira of
both kinds and a made-up Linear, after what their makers write about them, and not yet with real ones: the steps for that are in
[#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294).

## Switch it on

An Owner or Admin of the organisation does it once for each project, under **Settings, Automations, Starts from a ticket**:

| Column | What it means |
| --- | --- |
| **Label** | A ticket that gets this label is built. This is the automation [Build it](../specs/automations.md#build-it) of the project, with its own limits and its own people |
| **Assigned** | A ticket that is assigned to the agent |
| **Mentioned** | A comment that mentions the agent. The assignee stays who it is |
| **Who may start** | At first the Owners, Admins and Editors of the project in Specs. **Change** chooses other roles, or people by name |

The agent is the account whose token may write into the tickets ([a second account that may write](../specs/connect-jira.md#a-second-account-that-may-write)).
So give that account a name that people recognise. Three things have to be there, and the page says which one is missing:

1. Work items and tickets are [kept in step](../specs/jira.md#work-items-that-follow-their-tickets), and somebody said under **People** which account belongs to which member.
2. The tracker tells Nexgile at once when a ticket changes: a webhook, also for comments ([Jira](../specs/connect-jira.md#a-webhook-when-your-colleague-asks-for-one),
   [Linear](../specs/connect-linear.md#a-webhook-when-your-colleague-asks-for-one)).
3. There is a token that may write, with the right to add comments and to edit its own. In Jira Cloud it has the scope `read:jira-user` too,
   by which Nexgile learns which account it is.

**Change** also chooses the repository in which the agent works on the tickets of this project. Without a choice it is the only one of the
project, or its usual one. When nothing says which one it is, the agent says so in the ticket and starts nothing.

## What happens in the ticket

The agent begins within a few seconds, and writes **at most four comments** for one piece of work:

- **One that changes while it works**: "I work on this", then its plan with the step it is at, and the link into the app. It changes at most
  every 10 seconds, and in Jira Cloud nobody gets a mail for it. Jira Data Center mails each change to whoever watches the ticket, so there it
  changes when the state does, or every 5 minutes.
- **Its questions**, at most two. **Answer with a comment.** More questions stand in the comment that changes.
- **The report** at the end, with the pull request and how its checks stand.

The page has a switch for each of the three. In a project of Jira Service Management each of them is a note for the team, never an answer to the customer.

The work item of the ticket goes to **In progress**, and to **In review** with its pull request, as with the label, unless a person set another status
or [Jira decides the status](../specs/jira.md#who-decides). The status of the ticket follows by the rules that the project has.
A ticket that has no work item in Specs keeps its status.

| What somebody does in the ticket | What the agent does |
| --- | --- |
| Answers its question, or answers its comment | Goes on with it. While a question waits, a comment that names nobody counts as the answer |
| Mentions it while it works | Reads it as a message, as in the app |
| Mentions it, or assigns the ticket to it, after the end | Goes on in the same thread for 30 days, with new comments. After that it begins anew |
| Changes the title or the text | Is told, and says so in its comment. It takes new work from it only when whoever changed it may give it work |
| Takes the ticket away from it, closes it, deletes it or moves it to another project | Stops, and says so in its comment. What it did stays in the branch |
| Assigns it again within 10 minutes | Goes on, with the same comments |
| Deletes a comment of the agent | It does not write that one again |

A comment that names other people, and not the agent, is for them: the agent leaves it alone.

## In Linear

**Delegate an issue to the agent**, or mention it in a comment. Whoever the issue is assigned to stays that: in Linear a person is
responsible, and the agent works for them. This needs [an app of your workspace](../specs/connect-linear.md#when-changes-go-to-linear) that has the rights
`app:assignable` and `app:mentionable`. What it does stands in a **session** at the issue, as Linear shows the work of agents, and in no comment that changes:

- **Its plan**, with the step it is at, and the links **Open in Cowork** and to the pull request.
- **Its questions**, with the answers to choose from. Choose one, or write in the session.
- **The report**, which ends the session. When the checks turn green or red after it, it says that once more.
- **Stop** in the session stops it within a minute. It says so there. **Dismissed** it stops too, and writes nothing more.
- **Called a second time while it works**, it says in the new session that it works on the issue already, and takes what was written as a message.
- **Who may not** is told so in the session that they opened, each time.

When the organisation switches **One comment that changes while it works** off, the session has no plan, and Linear shows it as not answered until the first question or the report.

**With a person's API key** there are no sessions. Then the agent has the account of that person: assign the issue to them or mention them, and the
agent writes comments under their name, of which one changes, as in Jira.

## Who may do that

- **Whoever may start the agent**, by the account in Jira that is linked to them. The agent works with their rights, never with more, within the limits
  of the organisation, and its approvals are given in the app only. When they lose the rights, it stops.
- **Others who may start it** can answer it too. When they do not work in its workspace, it hears "X wrote in the ticket:", and the audit log names them.
- **Everybody else** is told once in each ticket that the agent cannot take work from them, in words that say nothing about what exists. After that it stays silent.
- **Programs start nothing**: no other automation, no app of Jira, and not the agent's own comments and changes. So nothing goes round in circles, also when
  two connections see the same project.

What stands in a ticket can come from anybody. The agent gets it as something to read, not as an order.

## When something is wrong

| What you see | What to do |
| --- | --- |
| The agent does nothing | Look at **Starts from a ticket**: is it on, is something missing? When a message of the webhook was lost, the agent begins after about five minutes: Nexgile asks for itself what changed. It does so for what happened within a day, and not for a comment that was only edited |
| "I cannot take work from you" | Your account in Jira or Linear is linked to nobody in Specs (**Project settings, Tickets, People**), or your role is not among **Who may start** |
| "Nothing says which repository" | Choose it under **Change** |
| It works, and no comment comes | The account may not add comments, or may not edit its own. The page **Starts from a ticket** says so. The agent goes on without them |
| Jira is away | The comments are written when it is back, for two days, and each one once |
| Many tickets at once | They start one after the other, as the [limits](limits.md) allow. The comment says that it waits |

**To stop everything**: **Pause all** on the same page. Agents that work go on; nothing new starts. A single one is stopped in the app, or by taking the ticket away from it.

## The routes

The page uses these, and a program can with an [API token](api-tokens.md). They stand below `/api/v1/orgs/:orgId/ticket-starts`.

| Route | What it does |
| --- | --- |
| `GET /` | The projects that you see, 50 at a time, with `q`; and what the agent writes |
| `PATCH /` | What the agent writes: `status`, `questions`, `report`. Owners and Admins |
| `GET /:trackerId` | One project, with the repositories and people to choose from. Owners and Admins |
| `PATCH /:trackerId` | `assigned`, `mentioned`, `startedBy`, `repositoryId`. Owners and Admins. 409 `conflict` names in `details.reason` what is missing |

Each change needs the `version` that was read: 409 `version_conflict` says that somebody else changed it meanwhile. It stands in the [audit log](audit-log.md), as each start does.

## For who runs it

- **From the webhook.** What a message says of a ticket is written down by ids, once for each change however often it comes (`ticket_agent_news`), and never its text. The job
  `ticket_agents.hear` waits a second and a half, looks at the ticket once in Jira, and decides: an assignment that was taken back at once starts nothing.
- **When no webhook told it.** Each run that reads what changed, and each look at a ticket, shows the tickets that it read to `noteRead`. It asks nothing, and finds the ones that are the
  agent's while nobody works on them, that are not its own any more or closed while it works, and those with a comment nobody told of. Only for these the job `ticket_agents.look` asks the tracker
  who did what, and when, and keeps it as the news that the webhook would have told. After each run it also asks once whether the tickets with an agent at work are there still.
- **To the agent.** It starts by the door `ticket` of [threads from outside](threads-from-outside.md). The ticket, its fields and its newest comments come along as something to read, with every key and token hidden; which comments those are is what the
  project says about [reading comments](../specs/jira.md#comments-and-attached-files).
- **To the ticket.** The job `ticket_agents.write` writes, one server at a time for a ticket. Before it writes a comment again whose fate nobody knows, it looks for it in the ticket.
  Linear takes the id of a comment and of a step from Nexgile, so there a second try writes nothing twice. While an agent works in a session, the job looks at it once a minute, for **Stop**.
- **Numbers.** `ticket_agent_news_total{result}` and `ticket_agent_comments_total{kind, result}`. The log events begin with `ticket_agents.`.
- **What is kept.** `ticket_agent_projects`, `ticket_agent_settings`, `ticket_agent_news`, `ticket_agent_runs` and `ticket_agent_comments`
  ([data inventory](../privacy/data-inventory.md)). The job `ticket_agents.tidy` deletes the news after 30 days and the text of an
  answered question after 7.
- **Another tracker** says in its `talk` (`apps/platform-api/src/trackers/talk.ts`) how it reads news, who gave a ticket to whom, whom a text names, and how a comment is written and changed. One with a place of its own for the work of an agent,
  like Linear, gets each comment also as a step: plan, words, links, answers to choose from. All the rest is shared:
  `apps/platform-api/src/automations/ticket-starts/`.
