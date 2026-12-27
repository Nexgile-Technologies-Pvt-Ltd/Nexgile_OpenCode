# Tickets from GitHub Issues and GitLab Issues

Nexgile Specs reads the issues of GitHub and of GitLab as it reads [tickets from Jira](jira.md): a repository of GitHub, or a
project of GitLab, is copied into a Specs project, the copy follows what changes there, the agent imports it, work items can follow
their tickets, and changes and new issues can go back. This page says what is different. Everything else is on the page about Jira,
with the same pages, buttons and rules.

**An issue is called a ticket here**, whatever it is there. Its key is the one that people know: `shop#12` in GitHub,
`contoso/shop#12` in GitLab, and `contoso&5` for an epic of a group in GitLab.

Nexgile **only reads** until an Owner or Admin presses [**Start**](jira.md#start) and gives it a token that may write. The service is the
"GitHub Issues and GitLab Issues" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#github-issues-and-gitlab-issues).

**Bitbucket** has no page here: it has had no issues of its own since
[August 2026](https://community.atlassian.com/forums/Bitbucket-articles/Announcing-sunset-of-Bitbucket-Issues-and-Wikis/ba-p/3193882).
Teams with repositories on Bitbucket keep their tickets in [Jira](jira.md).

## Connect it

Open the Specs project, **Settings, Tickets**. While nothing is copied, the page asks **Where do your tickets live?** Choose **GitHub
Issues** or **GitLab Issues**, and press **Connect**. The guide beside the button is for the person who looks after your GitHub or
GitLab: [Connect GitHub Issues](connect-github-issues.md), [Connect GitLab Issues](connect-gitlab-issues.md).

- **GitHub:** the address of the organisation or account, such as `https://github.com/contoso`, and a fine-grained token that may read
  issues. It also works with an address that ends in `.ghe.com`, and with GitHub Enterprise Server.
- **GitLab:** the address of your GitLab, and a token with the scope `read_api` and the role Reporter. It works with GitLab.com and with a
  GitLab of your own, also below a path.

This connection is not the one of your repositories: that one is the Nexgile app for GitHub, or the
[connection of GitLab](../cloud/gitlab.md), under **Settings, Git**. Each has its own sign-in and its own rights.

## What is copied

| In GitHub | In GitLab | Here |
|---|---|---|
| Title, description, type, state, labels, milestone, dates | The same | The ticket's title, text, type, status, labels, sprint and dates |
| The issue above it | The epic, issue or task above it | The epic or parent |
| **Priority** and **Target date**, where the organisation has these fields | **Priority**, where the group has this field; **Due date** | Priority and due date |
| "Blocks" and "is blocked by" | Also "relates to" | The links |
| Closed, opened again, and the changes of the type | - | The changes, when the server tells them |
| Comments | Comments | The newest 500 |
| Fields of the organisation | Fields of the group, and the weight | **Own fields**, when you choose them |

- **Pull requests and merge requests are no tickets**, and are not copied.
- **Attached files** are links in the text there, which open only for a person who is signed in. So none is listed.
- **Comments.** Whoever can open an issue of GitHub can read all its comments, so there are two choices: **All comments** or **No
  comments**. GitLab has **internal notes**, which only the team reads: they are left out, unless you choose them.
- **Confidential issues** of GitLab are copied when the token sees them
  ([how to keep them out](connect-gitlab-issues.md#confidential-issues)).
- **Epics of GitLab** belong to a group and are in no project. Nexgile copies those that an issue of the project is in. GitLab has them in
  its paid plans.

## What the tickets become

**Types.** GitHub has types only where the organisation made them. An issue that holds others, and is in none itself, is an epic here
unless its own type says more. In GitLab the types are fixed: epic, issue, task, incident and a few more.

**Statuses.** Both have statuses of their own in some places: GitHub where its statuses of issues are turned on (they were a preview in
December 2026), GitLab in its paid plans since version 18. Where there are none, an issue is only open or closed:

- An open issue does not say how far it is. So it leaves the status of a work item alone that is ready, in progress or in review, and only
  opens one that was done or canceled.
- GitHub says why an issue was closed: **completed** is done, **not planned** and **duplicate** are canceled. GitLab does not say it, so a
  closed one is done, unless the work item was canceled already.

You can change every row under **What the tickets become**, as for Jira.

## Work items that follow, and changes that go there

[Work items and tickets in step](jira.md#work-items-that-follow-their-tickets) works in the same way. What is different:

- **Hear of changes at once** is always made by hand: a token that only reads may make no webhook. The page shows the address, the
  secret and the events for the form there. Without it Nexgile asks every 5 minutes, and nothing is lost.
- **GitHub sends no message** when only a field such as **Priority** changed, and GitLab none to a project when an epic changed. Those come
  with the next question, 5 minutes later at most.
- **Labels.** A label that the repository or the project does not have is made there. In GitLab a comma in a label becomes a space.
- **What GitHub leaves out.** GitHub drops labels, people and types without a word when the account has less than the role **Triage**. Nexgile
  compares the answer with what it sent, and says so on the work item.
- **The due date** in GitHub is the field **Target date** of the organisation. Without it no date is sent.
- **Priority** goes to the field of this name. Without it none is sent.
- **Texts for GitLab:** a line that begins with a slash, such as `/close`, would be an order to GitLab. Nexgile sends it as text.
- **A canceled work item** closes its issue in GitHub as **not planned**. GitLab without statuses can only close it.
- **Duplicate** is no status that a ticket gets from Nexgile: GitHub closes an issue as a duplicate only together with the issue that
  it repeats. So **Statuses in GitHub** does not offer it. An issue that somebody closed as a duplicate in GitHub is still read, and
  cancels its work item.

**Start** asks for a second token ([GitHub](connect-github-issues.md#a-second-one-that-may-write),
[GitLab](connect-gitlab-issues.md#a-second-one-that-may-write)). Nexgile checks at once whether it may write, and makes no issue for
that.

**[A whole spec](jira.md#make-a-whole-spec-in-jira)** becomes one issue, each requirement one below it, and each task one below its
story:

| | Epic | Story | Task |
|---|---|---|---|
| GitHub | An issue with sub-issues | **Feature**, where the organisation has this type | **Task**, where it has this type |
| GitLab | **Epic** in the group; without epics an issue | **Issue** | **Task** |

You can choose other types.

## How much it reads

50 issues in a call, with all that belongs to them. Both allow an account so many questions in an hour or a minute and say when it is
too much: Nexgile then waits as long as it is told, and the card says until when. One project can have at most 100,000 tickets.

## When something is wrong

| It says | What to do |
|---|---|
| **The sign-in was refused** when you connect | Has the token ended? In GitHub: did an owner of the organisation approve it? |
| **No access to** … | GitHub: add the repository to the token. GitLab: give the token, or its account, the role Reporter in the project. A name that was changed there needs the new name in the connection. |
| No epics from GitLab | The token belongs to one project, or the plan has no epics. A token of the group sees them. |
| A label or a person does not get to GitHub | The account that writes has less than the role **Triage**. |
| Everything else | [When something is wrong](jira.md#when-something-is-wrong) on the page about Jira |

The switches are those of Jira: `specs.trackers`, `specs.tracker_sync`, `specs.tracker_sending`, `specs.tracker_comments` and
`specs.agent_tracker_items` ([kill switches](../runbooks/kill-switches.md#specstrackers)).

## For operators

- **Look at a project, log events and metrics** are the same as [for Jira](jira.md#for-operators). `kind` of `knowledge_connections` is
  `github_issues` or `gitlab_issues`.
- **Try it on your machine:** the [made-up GitHub and GitLab](../cloud/local-stack.md#fake-document-systems) of the local stack have issues;
  `curl http://127.0.0.1:4140/_dev` says the sign-ins.
- **What was tried against the real ones.** Every question and change that Nexgile sends was checked against the official descriptions of
  both interfaces (December 2026), and the issues of a public project were read from GitLab.com without a sign-in. A connection with a token,
  a webhook and a change that goes there were tried only against the made-up GitHub and GitLab.
