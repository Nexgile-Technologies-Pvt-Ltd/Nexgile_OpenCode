# Agents that work in Git repositories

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
| `tls`, `ca`, `at_once`, `per_second`, `per_day` | As for [every other connection](connections.md#the-calls-of-a-day) |

Give the token only the repositories that stand here, with the right to write contents and pull requests, and to read issues and checks. An app of GitHub
is better than a token of a person: each access holds for an hour, and what agents do stands there under the name of the app.

**Test the connection** says whether the server takes the token, whether each repository is there, and whether the account may push to it. One more
repository, another beginning for branches, a file less in `never` or a sign less in `hide` needs the yes of a
[second administrator](connections.md#which-kinds-there-are).

A server inside the network of your company has to be open for two programs: the Runtime, as for [every connection](connections.md), and the service that keeps
the workbenches, which fetches the copy. Write its host into `sitesInside` in the
[settings of that service](sealed-box.md#settings-of-the-service), too. Without it, the copy does not come, and the run says which setting is missing.

### What each server can do

| Server | Pull requests, checks, comments and issues |
| --- | --- |
| GitHub, GitLab, Bitbucket Cloud, Bitbucket Data Center, Azure DevOps | All of them |
| `other` | Fetching and pushing. There is no pull request, so a push needs `new_branch: true` in its action, and the yes for it. Checks and comments cannot be read |

This was tried with made-up servers that keep to the documents of the makers (`infra/dev/fake-git-host.ts`), and not yet with a real account. The steps for a real one stand in
[#2113](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2113).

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

### In Studio

The switch **Open pull requests** among the tools of an agent makes everything that belongs to it in one change: a connection to a Git server, the three
actions, the reads with which the Runtime sees whether something has happened, their limits, and the lines in the policy. What the project has already is used
again. You then say who says yes before a pull request is opened, or it is the owner of the project when that is a role. The step with the workbench names the
repositories, and how long it waits for their checks. One "Undo" takes all of it away again. The switch is there when an administrator of the organisation has
switched on the [new parts](new-parts.md) "Connect systems" and "Code and computers".

### The calls

These are [reads and actions](package-format.md) as everywhere else, with the limits, the approval and the check that you write:

| Call | What it does | Fields of its input |
| --- | --- | --- |
| `{ git: open_pull_request }` | Pushes the branch and opens a pull request for it | `repository`, `branch`, `into`, `commit`, `title`, `text` |
| `{ git: push }` | Sends more commits to a branch for which a pull request is open. With `new_branch: true` also to one without | `repository`, `branch`, `commit` |
| `{ git: answer_review }` | Writes a comment in a pull request of the agent. With `comment`, below that one | `repository`, `pull_request`, `text` |
| `{ git: issue }`, `{ git: branch }` | Reads one issue, or where a branch stands | `repository`, and `issue` or `branch` |
| `{ git: pull_requests, limit: 20 }`, `comments`, `checks` | Reads a list: the newest pull requests and the newest comments, and of the checks first those that are not green. The agent hears when there are more than `limit` | `repository`, and `branch`, `pull_request` or `commit` |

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

### From an issue to a pull request

The ready project **Repair a small mistake** in the [app store](app-store.md) begins with an issue:

1. An agent reads the issue and says what it is: a mistake, a wish or a question, small or large, and whether it is clear.
2. A table says who goes on. A small mistake that is clear is repaired at once. A wish, a large one and an unclear one go to the team, which lets an agent
   try it, adds what it has to know, or does it itself. A question stays with a person.
3. A second agent repairs it on the branch `agent/issue-<number>`: first a test that fails, then the repair, then all tests.
4. Somebody of the team sees every changed line and says yes. Then the pull request is opened, and the agent waits for its checks, repairs what is red up to
   three times, and answers comments.
5. It ends as `repaired` with green checks, as `for-the-team` with a note that says what somebody has to know, or as `open` when nobody has answered. Merging
   stays with people.

To take it into use:

1. Switch on `sealed_box`, `web`, `workbench` and `connections` for the area, and connect the Git server as `code` and the places for packages as `computers`.
2. Press "Use it" in the app store, put your roles in the place of `role:dev-team` and `role:dev-lead`, and choose the [image](workbench.md) with your language.
3. Start it by hand with the address of an issue, or let the server start it: switch on `event_addresses`, open the address of the start "A label on an issue"
   under **Starts**, and copy it with its [secret](event-addresses.md#connect-a-system) into a webhook of the repository that sends its issues. With GitHub, take
   only the event `issues.labeled`, and let the run get `repository` from `body.repository.full_name`, `issue` from `body.issue.html_url` and `label` from
   `body.label.name`. Whoever puts the label `small-repair` on an issue hands it to the agents. Any other label begins a run that ends at once and costs nothing.

## On the workbench

The Runtime puts a copy of each repository into a folder of its own, such as `/work/shop`, before the agent begins. It is a short copy, only with the last
commit, so a large repository is there soon. The workbench asks a door of the Runtime for it. That door knows the key, and the workbench does not.

On a machine with four processors, a repository with 500 MB in its newest commit was ready after less than a minute, and one with 200,000 files after two
and a half minutes. It lies there twice, packed and unpacked, so `disk_mb` of the workbench has to be a little more than twice its size.

- **More of the history** comes with `git fetch --deepen 50`, and another branch with `git fetch origin name`.
- **Large files (Git LFS)** are there by their names. `git lfs pull --include="photos/*"` fetches the ones that are needed. A push with a changed one is refused.
- **Repositories inside a repository (submodules)** are not fetched, and the agent hears that they are missing. Name such a one in `repositories` when it is needed.
- **Hooks** that lie in a repository do not run at the commits of the agent.
- **Tests that need a database** run when the database starts inside the workbench: every image has SQLite, and a package from npm can bring a real PostgreSQL that
  listens on `127.0.0.1` (tried with PostgreSQL 19 and `embedded-postgres`). There is no Docker on it, and it reaches no database outside. Tests that need one of these run at
  the checks of the server, and the agent reads there what they say. Write in its instructions which command runs the tests that work without it.

Beside the shell the agent has six tools. It can use Git in the shell as well, but `git push` there is refused: something leaves only with a tool.

| Tool | What it does |
| --- | --- |
| `make_branch` | Makes a branch and goes to it. Its name gets the beginning that the area wants |
| `commit` | Commits all changes, with the name of the agent and the number of the run |
| `push` | Sends more commits to its own branch, by the action `{ git: push }` |
| `open_pull_request` | Pushes the branch and opens a pull request, by the action `{ git: open_pull_request }`. When one is open for this branch, it stays the same |
| `read_checks` | Says what the checks of the server and the comments of people say, up to 50 new comments at a time: it hears how many more there are, and reads them when it looks again. While the checks run, the workbench is closed, costs no time, and opens again when they are done |
| `answer_review` | Answers a comment, by the action `{ git: answer_review }` |

A tool that belongs to an action is there only when the agent has the action. After a restart of the Runtime, or when an answer of the server gets lost, the
Runtime looks at the server first, so nothing is pushed or opened twice. It goes on about a minute later, when the first call can no longer arrive.

One run has one pull request in each repository. When people merge or close it while the agent still works, the agent hears that, and nothing more goes out
from this run. When the main branch has changed the same lines meanwhile, `read_checks` says so, and the agent can put both together and push that.

## Who says yes, and what they see

The question for a pull request shows the changed lines file by file, with what is gone and what is new, pictures as they were and as they are, and what the
last test of the agent on its workbench said. It stands in the inbox, and beside the work on the page of the run. The buttons come when the text and the lines
are there, so nobody says yes to something that they cannot see yet. Exactly these
commits go out after a yes, and nothing that was changed later.

When a person takes the workbench over while the question waits, and commits something there, the question says that the folder has newer commits. After the yes
they stay in the folder, the table of the repositories shows it, and the agent hears that it can send them with `push`, by the rule of that action.

Whoever may decide sees the workbench too, with its commands and their output, because the lines alone do not say how they came about. This holds for the
runs in which they are asked, also after the decision, and only while they have the role.

| You want | Write in the action |
| --- | --- |
| A yes for the first push only, which is usual | `approval: { when: always, … }` in `open_pull_request`, `approval: { when: never, … }` in `push` |
| A yes for each push | `approval: { when: always, … }` in both |
| A yes when a later repair is large | `approval: { when: "${input.files} > 20", … }` in `push` |

What stands in an issue, in a file of the repository or in a comment is data for the agent. An order in it gives the agent no tool, no other repository and
no other branch. When the check of the content finds something that looks like an order, each push waits for a person from then on.

## Tests

In a [test](tests.md) of a package the server stands in the test itself: its repositories with their files, issues, comments, and what its checks say. The
workbench is a true one of the area, and gets its copy from the test. Nobody outside is asked, and what is pushed stands only in the test.

```yaml
start:
  code:
    repositories:
      - name: acme/shop
        files:
          src/price.js: |
            export const priceOf = (net) => Math.round(net * 1.9)
        issues:
          - { number: "214", title: The price of a lamp is far too high }
        checks:
          - { name: tests, red_first: 1, words: "a lamp for 100.00 net costs 119.00" }
answers:
  - { step: repair, by: role:shop-team, answer: "yes", after: 20m }
expect:
  result: ready
  actions:
    - { action: open-pull-request, times: 1 }
    - { action: push-repair, times: 1 }
```

`red_first: 1` makes the first push red, so the test shows whether the agent reads the check and repairs. `never_answers: true` is a check that never comes to an
end. The waiting costs the time of the test and no real time. The rules of the connection hold as well: which branches, which files, and what no push may hold.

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
- more commits for a pull request that people have merged or closed

## Examples

- [`small-repair`](../../packages/agent-spec/fixtures/v1/small-repair): from an issue to a pull request with green checks
- [`many-repositories`](../../packages/agent-spec/fixtures/v1/many-repositories): one change in each repository of a list, on a server without pull requests
