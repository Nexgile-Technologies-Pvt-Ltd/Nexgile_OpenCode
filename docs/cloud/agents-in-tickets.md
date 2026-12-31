# Agents in tickets

Assign a ticket to the agent like to a colleague, or mention it in a comment. It works on the ticket in the cloud, and says in the ticket
what it does, what it asks and what came out (DOR-7, #2312). Nobody has to open the app for it.

It works for the tickets of **Jira Cloud and Jira Data Center** that [Specs follows](../specs/jira.md). For GitHub Issues, GitLab Issues
and Azure Boards [the label](../specs/automations.md#build-it) starts the agent, as before.

This is behind the switch `cloud.ticket_agents`, off until the test walk of
[#2295](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2295)
([the runbook](../runbooks/kill-switches.md#cloudticket_agents)). It needs `cloud.start_outside` too. It was tried with a made-up Jira of
both kinds, after what Atlassian writes about them, and not yet with a real one: the steps for that are in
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
2. Jira tells Nexgile at once when a ticket changes: [a webhook](../specs/connect-jira.md#a-webhook-when-your-colleague-asks-for-one), also for comments.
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
| The agent does nothing | Look at **Starts from a ticket**: is it on, is something missing? Then at the webhook of the project ([Is it complete?](../specs/jira.md#is-it-complete)): Jira tries a message only a few times. Mention the agent again |
| "I cannot take work from you" | Your account in Jira is linked to nobody in Specs (**Project settings, Tickets, People**), or your role is not among **Who may start** |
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
- **To the agent.** It starts by the door `ticket` of [threads from outside](threads-from-outside.md). The ticket, its fields and its newest comments come along as something to read, with every key and token hidden; which comments those are is what the
  project says about [reading comments](../specs/jira.md#comments-and-attached-files).
- **To the ticket.** The job `ticket_agents.write` writes, one server at a time for a ticket. Before it writes a comment again whose fate nobody knows, it looks for it in the ticket.
- **Numbers.** `ticket_agent_news_total{result}` and `ticket_agent_comments_total{kind, result}`. The log events begin with `ticket_agents.`.
- **What is kept.** `ticket_agent_projects`, `ticket_agent_settings`, `ticket_agent_news`, `ticket_agent_runs` and `ticket_agent_comments`
  ([data inventory](../privacy/data-inventory.md)). The job `ticket_agents.tidy` deletes the news after 30 days and the text of an
  answered question after 7.
- **Another tracker** (DOR-8) says in its `talk` (`apps/platform-api/src/trackers/talk.ts`) how it reads news, whom a text names, and how a comment is written and changed. All the rest is shared:
  `apps/platform-api/src/automations/ticket-starts/`.
