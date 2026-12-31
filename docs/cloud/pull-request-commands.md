# Commands in the comments of pull requests

People who work on a pull request give work to Nexgile with a comment there: `/nexgile use the same rounding in the invoice`. Nexgile
marks the comment, does the work on the branch of the pull request, and answers below the comment. It is the same on GitHub, GitLab,
Azure DevOps, Bitbucket Cloud and Bitbucket Data Center (DOR-9, #2314). GitLab calls a pull request a merge request; this page means both.

The switch is `cloud.comment_commands`. It is off by default ([kill-switches.md](../runbooks/kill-switches.md#cloudcomment_commands)).
A command starts a [thread from outside](threads-from-outside.md), so `cloud.start_outside` has to be on too.

## The commands

| First line of the comment | What happens |
| --- | --- |
| `/nexgile <task>` | An agent does the task on the branch of the pull request. The lines below the first one belong to the task |
| `/nexgile review` | The [automatic review](automatic-review.md) looks at the pull request again, where it is on for the repository |
| `/nexgile drift` | Nexgile compares the pull request with the documents in Specs ([drift checks](../specs/drift-checks.md)) |
| `/nexgile stop` | In a conversation: stops the work that was asked for there. Anywhere else: stops all that commands started on this pull request |
| `/nexgile help` | Names the commands that work on this pull request. `/nexgile` alone does the same |

- A comment counts below the pull request, beside a line, as an answer in a conversation, and at GitHub in the text of a review.
- Only the first line that has words counts, and it has to begin with `/nexgile`, in any letters. So a quoted command, one in a code
  block and one further down start nothing.
- `review`, `drift`, `stop` and `help` are commands when they stand alone on that line. `/nexgile stop using floats here` is a task.
- A comment that is changed later starts nothing. Write a new one.
- `/nexgile fix` below a finding of the automatic review belongs to the review, as before. Anywhere else "fix" is a task.

## Who may write one

**Whoever may push to the repository at the code host.** Nexgile asks the host each time. Everybody else starts and stops nothing:
in a private repository they read one line that says so, and in a public one they hear nothing. No answer says who could.

The work has the rights and the limits of a person in Nexgile:

1. the person whose account at the host is linked in Nexgile (**Account**, **Git accounts**). They need the right [Start threads](roles.md#the-rights), as an editor has it;
2. else the person whom an owner or admin named for the repository, when the organisation does not know the writer;
3. else nobody: the answer says how to link the account.

| | GitHub | GitLab | Azure DevOps | Bitbucket Cloud | Bitbucket Data Center |
| --- | --- | --- | --- | --- | --- |
| Who tells Nexgile that a person may push | the host | the host: the role Developer or higher | the host, asked with the access of the person | the host, when the connection administers the repository; else asked with the access of the person | the host |
| Somebody whom Nexgile does not know | works for the named person | works for the named person | starts nothing | starts nothing, unless the connection administers the repository | works for the named person |
| Sign that the comment was seen | eyes | eyes | a "like" | none | eyes |
| What holds a branch back | a protected branch, or a ruleset that asks for more | a protected branch | a branch policy that blocks | the branches that the branching model calls main and release branches | the same, and a restriction that the connection may read |

"With the access of the person" needs the organisation to choose that the name of the person stands on a commit (**Settings**, **Git**,
"Whose name stands on a commit and a pull request?"). Only then does Nexgile keep an access of theirs.

A server that is reached only through a [relay](git-hosts.md#a-server-behind-a-relay) lets nobody sign in from Nexgile. GitLab tells the connection who may push there, so
commands work for the named person. Bitbucket Data Center behind a relay does not, so commands start nothing there.

## What the agent gets

The words of the comment are the task. Everything that others may have written comes along as text that asks for nothing: the title and
the text of the pull request, the lines beside the comment, what was said before in the conversation, and what is open in the review. The agent is told that
nothing in it changes its rules, its mode, its budget or who approves.

The thread starts from the branch of the pull request, in a workspace of the person that has the repository. A new workspace is made when there is none; its owner opens it
once and [trusts the repository](connect-a-repository.md), and the answer says so until then.

## Where its commits go

- **Onto the branch of the pull request**, when nothing that the host shows protects it and the connection may push. The answer names the commit. When somebody pushed in the
  meantime, the agent takes their commits in first. It never writes over them.
- **As a pull request into that branch**, when the branch is protected, is the default branch, or refuses the push. The answer has the link.
- **Nowhere**, when the branch is in a fork. No task starts there, and the agent gets no secret of a workspace. The answer says which commands work.

Nexgile merges and approves nothing. A pull request that is closed or merged ends the work that commands started on it.

## The answer

There is one answer for each command, and it changes with the work: it works on it, it waits for its turn, it needs a person, it is finished (with the commit or the pull request),
it did not work, or it was stopped. It links to the thread, where the person answers a question or goes on. Whoever deletes the answer does not get it back.

On a public repository the answer holds nothing that an agent wrote, because an agent can know more than the repository. The thread has it.

## Settings

**Settings**, **Git** lists the repositories, with a switch under **Commands in comments**. Owners and admins change, for each repository:

| Setting | Before anybody changes it |
| --- | --- |
| The switch: whether commands count | on, as soon as `cloud.comment_commands` is on |
| **Limits**, what one command may cost, in US dollars | what every thread from outside gets |
| **Limits**, who stands for people whom Nexgile does not know | nobody |

An administrator names themselves, or a person who may work here and does not manage the Git connections. Each change is in the [audit log](audit-log.md)
(`comment_command.repository_changed`), and so is each command that was taken (`comment_command.taken`): for whom, on which pull request, and the thread. The words of the
comment and the name of the account are not kept.

## When nothing happens

| You see | The reason |
| --- | --- |
| No mark and no answer | The comment was changed into a command later; the commands are off for the repository or the organisation; or, in a public repository, you may not push |
| No mark and no answer at GitLab, Azure DevOps or Bitbucket | The webhook of the connection does not send comments. Set it up again in **Settings**, **Git** ([Git servers](git-hosts.md)) |
| "Nexgile takes commands from people who may push to this repository" | You may only read there |
| "Nexgile does not know who you are" | Your account is not linked, and nobody was named for the repository |
| "Finished, but no commit of it is on this branch yet" | The agent did not put its work there. Open the thread: its report says why, and its commits are on its own branch |
| No mark and no answer at GitHub, while Nexgile could not be reached | GitHub sends each comment once. Nexgile asks for the lost ones within 15 minutes after it is back |
| "… does not tell Nexgile who may push here" | The host tells it only to you yourself. The answer says what to do |
| "**Nexgile waits for its turn**" | The organisation has as many agents at work as it allows. It starts by itself |
| "**Nexgile needs a person**" | The agent asks something, or the workspace has to trust the repository first |

## For developers

The code is in `apps/platform-api/src/cowork/commands/`.

| File | What it does |
| --- | --- |
| `read.ts` | the one reader of commands, for all hosts |
| `webhooks.ts` | which events bring a new comment, and which end the work. An event only says that there is a comment |
| `job.ts` | `cowork.comment_command` reads the comment and its writer at the host, decides, and starts; `cowork.comment_command_show` keeps the answer as the thread stands |
| `rights.ts` | who may push, and what holds a branch back |
| `task.ts` | what the thread is told |
| `texts.ts` | every answer |
| `host.ts` | GitHub's comments below a pull request and texts of reviews. All else goes through `review/hosts/` |

A comment has one row in `comment_commands`, by its number at the host. The key of the thread is the row, so an event that comes twice, or two copies of the service, start one thread. The
answer is found again by a hidden line in it. Rows without a thread are deleted after 180 days, the others with their thread.

The commits go onto the branch through `ontoBase` of `startThread`: the runner makes a branch of its own, and the push at the end goes to the base branch
(`packages/server-core/src/threads/outside.ts`). When the host refuses it, the thread opens a pull request instead.

`bun run test:platform apps/platform-api/src/cowork/commands` runs the same tests over all five kinds of hosts.
