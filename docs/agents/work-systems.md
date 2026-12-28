# Systems for issues, pages and tasks

This page says how an administrator connects each system in which teams plan and write down their work, one of the [ready connections](ready-connections.md), what a package can do there, and what the system does not say by itself. All of them were tried with [made-up copies](made-up-apps.md) only. The checks with real accounts are on the list in [#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960).

## What holds for all of them

- **Texts are Markdown, in both directions.** Headings, lists, tables, code, links and mentions keep their form. The system writes them in its own way, and the connection translates. When a text holds something that Markdown cannot say, such as a picture or a panel, a change of the whole text is refused and the answer names what would be lost. "Add text" only writes something at the end and loses nothing.
- **One piece of work, once.** Each new record carries the number of its attempt, where nobody sees it. When an answer gets lost, the Runtime looks for this number and does not send it again.
- **Nobody overwrites a colleague.** When a change follows a read, it carries the version that was read. When somebody was faster, nothing is changed, and the step says so.
- **What somebody writes stays a value.** Quotes, wildcards and words of the search language in a field are looked for as they stand there. They are never a command.
- **The fields that your company has added** come in the field `more`, by their names. A package gets those that it names. How it names them: [fields that a company has added](ready-connections.md#fields-that-a-company-has-added). A choice that does not exist is refused before anything leaves, with the choices that do.
- **A start leaves out what the connection did itself.** Otherwise a workflow that writes a comment would start itself. `alsoOwn: true` takes those too.

## Jira

There are two connections, because a Jira in the cloud and one on your own servers differ in how one signs in and in how a text is written. Their actions and starts are the same, so a package that works with one works with the other after its `app` is changed.

### Jira in the cloud

```yaml
issues:
  kind: app
  settings:
    app: jira
    sign_in: key                                           # or program, area, person
    fields: { site: acme, cloud: 11223344-a1b2-4c3d-9e8f-112233445566 }
  secret: { env: JIRA_TOKEN }
  events: { secret: { env: JIRA_EVENTS } }                 # only for events at once, see below
```

`site` is `acme` in `acme.atlassian.net`. `cloud` is the number of this site, and `https://acme.atlassian.net/_edge/tenant_info` shows it.

| `sign_in` | The secret | Whose work it is |
| --- | --- | --- |
| `key` | An API token with scopes, of a service account | The service account. This is the simplest one for work that belongs to the area |
| `{ program: { client_id } }` | The secret of an OAuth credential of a service account | The service account. The token is a new one every hour |
| `{ area: { client_id } }`, `{ person: { client_id } }` | The secret of an app in the [developer console](https://developer.atlassian.com/console/myapps/) | Whoever agrees on the page of Atlassian |

**A service account.** In [Atlassian Administration](https://admin.atlassian.com), open "Directory", "Service accounts", and make one. Give it a role in the projects where the agents work, as you would for a colleague. Then make "Create credentials": an API token, or OAuth 2.0. Choose the scopes below. A token ends after a year at the latest, and the page of the connection does not know when: write the day down where you keep such days.

**An app.** Its callback address is `https://<address of the Runtime>/connect/callback`. Under "Permissions" add the Jira API with the scopes below. Under "Distribution" share it when people other than you have to agree.

**Its rights** are the scopes `read:jira-work`, `write:jira-work` and `read:jira-user`. They only say what the token may do at most. Which projects it sees and whether it may change, delete or comment there is what its role in the project allows.

### Jira on your own servers

```yaml
issues:
  kind: app
  settings:
    app: jira-data-center
    sign_in: key
    fields: { host: tools.example.com/jira }               # with its port and its path, when it has them
  secret: { env: JIRA_TOKEN }
```

The key is a personal access token: in Jira, open your picture, "Profile", "Personal access tokens". It may do what its person may, so make a person for the agents. Jira Data Center 11 was read for this. The Runtime needs a way to this address, and Jira needs one to the Runtime when it sends events.

Two things differ from the cloud. A person is the name with which they sign in, and not a number. The connection cannot see from a project alone which issues are below an epic, so it uses the field "Epic Link" that Jira has for it.

### What to know

- **What a project asks for is found out by itself.** Before an issue is made, the connection asks which types the project has and which fields the screen of this type wants. A type that is not there, a field that has to be filled in, or a value that is no choice is refused before anything leaves, and the answer names what is possible. What only a rule of your company knows comes back in the words of that rule.
- **States follow the workflow.** "Read ways to other states" says where an issue can go from here and what each way asks for, such as a resolution. "Move an issue" takes the state, or the name of the way. When the workflow does not lead there, nothing is changed.
- **An answer and a note are two actions.** "Write a comment" writes what everybody sees who sees the issue; in a service project that is the customer. "Write an internal note" works in service projects only and is refused elsewhere, because every project member would read it as a comment.
- **Mentions.** `[@Mia](mention:<number of the person>)` names somebody, and Jira tells them. "Find people" gives the number.
- **The search** needs some seconds or minutes until it knows a new or changed issue. To read an issue that was just made, use its key. `jql` takes a question in Jira's own language. It stays one condition beside the others, so it cannot widen what they allow.
- **Two people at once.** Jira has no way to change an issue only while nobody else has changed it. The connection reads its time of change right before it writes, and refuses when it is another one than the step has read. Between the two lie some milliseconds.
- **Deleting an issue** deletes its parts and comments with it, and Jira has no bin for them. Give a package this action only with an approval.
- **Starts** ask every five minutes for issues, changes, moves and comments. For events at once, an administrator of Jira opens "System", "WebHooks", enters the address that the Console shows, chooses "Issue: created, updated" and "Comment: created", and sets a secret of at least 24 characters, the same one as in `events`. An event only says that something is new: what a run gets is always read from Jira.
- **How much it takes.** Jira counts points for each call and an hour, and allows 20 changes of one issue in two seconds. When it says that this is too much, the Runtime waits as long as Jira asks for.

### When something is refused

| What the step says | What it means | What to do |
| --- | --- | --- |
| The sign-in is needed | The token is over, or somebody has taken it away | Make a new one and enter it on the page of the connection |
| It needs the right "Make and change issues" | The scope is missing in the token, or the role of the account in this project does not allow it | Look at the scopes first, then at "Project settings", "People" |
| The system does not have this | There is no such issue, or the account may not see it. Jira does not say which | Look at the project with the account of the agents |
| The project has no type "…" | The type has another name there. The answer has the names | Change the package, or use a table that gives each project its type |
| From the state "…", nobody can move this issue to "…" | The workflow does not lead there | Go through the states that the answer names |
| It has changed since it was read | A colleague was faster | Nothing. The step can read it again and decide anew |
