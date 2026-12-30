# Agents that work in Git repositories

> This part is being built (issue #2154). The connection, its test and the calls of the table below work. A project whose workbench has `repositories` can be
> written, checked and installed, and no area can activate it yet.

An agent with a [workbench](workbench.md) can work in the repositories of your company as a careful colleague does: it gets a copy, makes a branch of its
own, changes files, runs the tests, commits, and opens a pull request when a person has said yes. Then it reads what the server checks and what people write
there, repairs, and answers.

It never merges, never pushes to the main branch, and never pushes with force. The key of the server is never on the workbench: the Runtime fetches and
pushes, and lets through only what the area allows.

## Connect a Git server

A connection of the kind `git` says which server it is, in which repositories agents work, and what no push of theirs may hold. It stands in the settings,
or in the Console under **Connections**, **Git server**:

```yaml
kind: git
settings:
  server: github
  repositories: [acme/shop, "tools/*"]
  branches: agent/
secret: { env: GIT_TOKEN }   # or `stored`: an administrator gives it on the page
```

| Setting | Meaning |
| --- | --- |
| `server` | `github`, `gitlab`, `bitbucket` (Cloud), `bitbucket_server` (Data Center), `azure_devops`, or `other` for any server with Git over HTTPS |
| `url` | Its address, for a server of your own and for Azure DevOps (`https://dev.azure.com/acme`). The usual ones are known |
| `repositories` | Agents work in these and see no other one: `acme/shop`, or `acme/*` for all of an owner |
| `branches` | How each branch begins that an agent may push (`agent/`). The main branch is refused, whatever stands here |
| `never` | Files that no push changes, written as in a `.gitignore`. Left out: those that a server runs by itself or that say who has to look at a change, such as `.github/workflows/`, `.gitlab-ci.yml` and `CODEOWNERS`. A list of your own takes their place |
| `hide` | What no push holds: `card`, `iban`, `us_ssn` and `secret`, when nothing is written. A repository keeps for good what was once in it, so such a push is refused, and nothing is replaced by a sign |
| `author_email` | The address behind the name of the agent in its commits |
| `sign_in` | `token` (usual), `{ basic: { user: … } }`, `{ app: { app_id: …, installation_id: … } }` for an app of GitHub, or `none` for repositories that everybody reads. With `none`, nothing is pushed |
| `tls`, `ca`, `at_once`, `per_second` | As for [every other connection](connections.md) |

Give the token only the repositories that stand here, with the right to write contents and pull requests, and to read issues and checks. An app of GitHub
is better than a token of a person: each access holds for an hour, and what agents do stands there under the name of the app.

**Test the connection** says whether the server takes the token, whether each repository is there, and whether the account may push to it. One more
repository, another beginning for branches, a file less in `never` or a sign less in `hide` needs the yes of a
[second administrator](connections.md#which-kinds-there-are).

### What each server can do

| Server | Pull requests, checks, comments and issues |
| --- | --- |
| GitHub, GitLab, Bitbucket Cloud, Bitbucket Data Center, Azure DevOps | All of them |
| `other` | Fetching and pushing. There is no pull request, so a push needs `new_branch: true` in its action, and the yes for it. Checks and comments cannot be read |

### What the server runs

Most servers run checks for each new branch, with the code that the agent has written. Give those checks no secrets for the branches of agents, as you would
for a pull request of a stranger, and leave the files that describe them in `never`.

## Write it into a project

The [workbench](workbench.md#how-it-is-written) of a step names the repositories, and the agent has the actions with which something leaves:

```yaml
- id: repair
  title: Repair and open a pull request
  kind: workbench
  agent: repairer
  goal: Repair the mistake that the issue describes, prove it with a test, open a pull request, and see that its checks are green.
  with: { title: "${steps.issue.output.title}", text: "${steps.issue.output.text}" }
  workbench:
    image: node
    repositories:
      - { connection: code, repository: "${input.repository}", branch: "agent/issue-${steps.issue.output.number}" }
    checks: { within: 2h, tries: 3 }
    keep: 14d
  budget: { money: { amount: "3.00", currency: USD } }
  timeout: 3d
```

| Field | What it says |
| --- | --- |
| `repositories[].connection`, `repository` | Which server, and the name of the repository there. It can come from the run, and a list there gives several |
| `repositories[].from` | The branch from which the agent begins, and into which its pull request goes. Left out: the main branch |
| `repositories[].branch` | How its branch is called. Left out: the agent finds a name |
| `checks.within`, `checks.tries` | How long the agent waits for the checks of one push (2h), and how often it may repair a red one and push again (3) |

An agent can have `repositories` in its own [`workbench`](workbench.md#how-it-is-written), too, and then fills them from its own input.

### The calls

These are [reads and actions](package-format.md) as everywhere else, with the limits, the approval and the check that you write:

| Call | What it does | Fields of its input |
| --- | --- | --- |
| `{ git: open_pull_request }` | Pushes the branch and opens a pull request for it | `repository`, `branch`, `into`, `commit`, `title`, `text` |
| `{ git: push }` | Sends more commits to a branch for which a pull request is open. With `new_branch: true` also to one without | `repository`, `branch`, `commit` |
| `{ git: answer_review }` | Writes a comment in a pull request of the agent. With `comment`, below that one | `repository`, `pull_request`, `text` |
| `{ git: issue }`, `{ git: branch }` | Reads one issue, or where a branch stands | `repository`, and `issue` or `branch` |
| `{ git: pull_requests, limit: 20 }`, `comments`, `checks` | Reads a list | `repository`, and `branch`, `pull_request` or `commit` |

The names of the fields are fixed. `commits`, `files`, `added` and `removed` say how large a change is, so that a rule can use them:
`when: "${input.files} > 20"`. On a workbench the Runtime fills in all of them from what it finds there itself, and the agent writes only the title, the text
and the comment.

What goes out for the first time needs the yes that the action of the pull request asks for. What follows on the same branch goes by the rule of the action
that pushes, and after as many red checks as `tries` allows, the push is refused and a person goes on.

An agent that is to look and not to change gets `repositories` without any of these actions. Nothing leaves then.

### Many repositories in one run

`repository: "${input.repositories}"` with a list gives one folder for each name. Every repository has its own branch and its own result, and one that cannot be
fetched or pushed holds up no other one. `${steps.repair.output.repositories}` lists them:

| Field | What it says |
| --- | --- |
| `repository` | Its name |
| `state` | `unchanged`, `changed` (there are commits that have not left), `pushed`, `open` (with a pull request) or `failed` |
| `checks` | `not_asked`, `none`, `running`, `green`, `red` or `not_answered` |
| `branch`, `commit`, `pull_request`, `address` | What was pushed, and where the pull request is |
| `why` | Why it failed |

## What is refused

The gateway of the Runtime looks at every push itself, commit by commit and file by file, with the settings of that moment. It looks before a person is asked,
and once more before anything leaves:

- a repository that the area does not name, also by another way of writing its name
- the main branch, a branch that begins otherwise than `branches`, and a tag
- a push with force, and one that takes something out of the history of a branch or removes the branch
- a change of a file in `never`, also when a later commit takes it back
- commits with an author who is not the agent
- a key, a password, or what else stands in `hide`, in a new line, in the name of a file or in a message
- more than 200 commits, 3,000 changed files or 50 MB at a time
- a branch for which nobody has said yes

## Examples

- [`small-repair`](../../packages/agent-spec/fixtures/v1/small-repair): from an issue to a pull request with green checks
- [`many-repositories`](../../packages/agent-spec/fixtures/v1/many-repositories): one change in each repository of a list, on a server without pull requests
