# Agents in tickets

Assign a ticket to the agent like to a colleague, or mention it in a comment. It works on the ticket in the cloud, and says in the ticket
what it does, what it asks and what came out. Nobody has to open the app for it.

It works for the tickets of **Jira Cloud and Jira Data Center** and of **Linear** that Specs follows ([Jira](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/specs/jira.md),
[Linear](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/specs/linear.md)). What this page says of Jira is true for Linear too, except what stands under [In Linear](#in-linear). For GitHub Issues, GitLab Issues
and Azure Boards [the label](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/specs/automations.md#build-it) starts the agent, as before.

Whoever runs Nexgile turns this on for an organisation first: until then the page Automations has no part **Starts from a ticket**. So far it was tried with a made-up
Jira of both kinds and a made-up Linear, which answer as their makers write about them, and not yet with real ones.

## Switch it on

An Owner or Admin of the organisation does it once for each project, under **Settings, Automations, Starts from a ticket**:

| Column | What it means |
| --- | --- |
| **Label** | A ticket that gets this label is built. This is the automation [Build it](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/specs/automations.md#build-it) of the project, with its own limits and its own people |
| **Assigned** | A ticket that is assigned to the agent |
| **Mentioned** | A comment that mentions the agent. The assignee stays who it is |
| **Who may start** | At first the Owners, Admins and Editors of the project in Specs. **Change** chooses other roles, or people by name |

The agent is the account whose token may write into the tickets ([a second account that may write](/guides/connect-jira#a-second-account-that-may-write)).
So give that account a name that people recognise. Three things have to be there, and the page says which one is missing:

1. Work items and tickets are [kept in step](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/specs/jira.md#work-items-that-follow-their-tickets), and somebody said under **People** which account belongs to which member.
2. The tracker tells Nexgile at once when a ticket changes: a webhook, also for comments ([Jira](/guides/connect-jira#a-webhook-when-your-colleague-asks-for-one),
   [Linear](/guides/connect-linear#a-webhook-when-your-colleague-asks-for-one)).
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
or [Jira decides the status](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/specs/jira.md#who-decides). The status of the ticket follows by the rules that the project has.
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

**When the project that follows the tickets is archived, or [its system is switched off](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/specs/close-old-system.md)**, its agents stop within seconds and say so
in their tickets, once. After that nothing that somebody says there reaches an agent. Once the project can be changed again, mention the agent and it goes on.

## In Linear

**Delegate an issue to the agent**, or mention it in a comment. Whoever the issue is assigned to stays that: in Linear a person is
responsible, and the agent works for them. This needs [an app of your workspace](/guides/connect-linear#when-changes-go-to-linear) that has the rights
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
| Many tickets at once | They start one after the other, as the [limits](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/limits.md) allow. The comment says that it waits |

**To stop everything**: **Pause all** on the same page. Agents that work go on; nothing new starts. A single one is stopped in the app, or by taking the ticket away from it.
