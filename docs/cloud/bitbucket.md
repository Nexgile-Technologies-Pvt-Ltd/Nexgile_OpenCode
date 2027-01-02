# Connect Bitbucket to Nexgile

This page is for the person who runs your Bitbucket. You make an access token for the repositories you choose and enter it in
Nexgile. It takes about 5 minutes. No person's password is needed.

The token belongs to you. You choose its repositories and what it may do there, and you can take it back at any time without
Nexgile.

This page is for **Bitbucket Cloud**, whose address starts with `https://bitbucket.org/`. For a server that you run yourself, see
[Connect a Bitbucket Data Center server to Nexgile](/guides/connect-bitbucket-server).

## What you need

- An administrator of the repository, the project or the workspace in Bitbucket, who makes the token.
- The plan **Premium** of Bitbucket for a token of a whole workspace or of a project. A token for one repository needs no
  particular plan.
- An Owner or Admin of your organisation in Nexgile.

## Which token

| Token | What Nexgile lists | When to use it |
| --- | --- | --- |
| Of a workspace | Every repository of the workspace, or of one project when you enter the project's address | The simplest for many repositories |
| Of a project | The repositories of this project | For one team |
| Of a repository | This one repository | Without the plan Premium. Make one token and one connection for each repository. |
| Of a person (API token) | What this person can see at the address you enter | Only when nobody can make one of the others |

The first three belong to no person: what Nexgile does shows under the name of the token, and it goes on when somebody leaves.
An API token belongs to a person. What Nexgile does shows under their name, it may do what they may, and it stops when they
leave.

## What the token may do

| Permission in Bitbucket | Its scope | Why it is needed |
| --- | --- | --- |
| Repositories: **Read** | `repository` | To list the repositories and to read files and branches. Nothing works without it. |
| Pull requests: **Read** | `pullrequest` | To read pull requests, and to write the result of a drift check on them: Bitbucket needs no other permission for a build status and a comment |
| Repositories: **Write** | `repository:write` | To push the branch of an export, and what a workspace commits |
| Pull requests: **Write** | `pullrequest:write` | To open, update and merge the pull requests of exports and workspaces |
| Pipelines: **Read** | `pipeline` | To say which step of a pipeline failed, and to read its log. Leave it out when you use no Bitbucket Pipelines. |

Give no more than these. Nexgile never needs **Admin**, **Delete**, **Runners** or the right to write **Pipelines**. An API token
has other names for the same: `read:repository:bitbucket`, `read:pullrequest:bitbucket`, `write:repository:bitbucket`,
`write:pullrequest:bitbucket` and `read:pipeline:bitbucket`. With an API token, choose all five, because there writing does not
include reading.

## Make the token

### For a workspace, a project or a repository

1. Open the page of its access tokens:
   - of a workspace: the cog **Settings** at the top, **Workspace settings**, then **Access tokens** under **Security**,
   - of a project or a repository: **Settings** in the menu beside its name, then **Access tokens** under **Security**.
2. Select **Create access token** and name it `Nexgile`.
3. Under **Expiry**, choose the day it ends. Note this day: Bitbucket does not tell it to Nexgile.
4. Choose the permissions from the table above, and select **Create**.
5. Copy the token. Bitbucket shows it only this once.

Atlassian describes this for
[a workspace](https://support.atlassian.com/bitbucket-cloud/docs/create-a-workspace-access-token/),
[a project](https://support.atlassian.com/bitbucket-cloud/docs/create-a-project-access-token/) and
[a repository](https://support.atlassian.com/bitbucket-cloud/docs/create-a-repository-access-token/).

### For a person

In the settings of your Atlassian account, open **Security**, **Create and manage API tokens**, and select
**Create API token with scopes**. Choose the day it ends, then **Bitbucket**, then the five scopes above. Atlassian describes
it in [Create an API token](https://support.atlassian.com/bitbucket-cloud/docs/create-an-api-token/). An API token without
scopes does not work with Bitbucket, and Bitbucket no longer takes app passwords.

## Connect it in Nexgile

An Owner or Admin opens **Settings**, **Git**, **Connect Bitbucket** and enters

- the **Address**, as the browser shows it: `https://bitbucket.org/contoso` for a workspace,
  `https://bitbucket.org/contoso/workspace/projects/SHOP` for a project, or `https://bitbucket.org/contoso/web` for a repository,
- the **Access token**,
- under **It ends on**, the day you chose for it.

Nexgile tries it at once and says what does not work yet. The address says how much is listed: with a token of the workspace
and the address of a project, only the project's repositories are.

## Let Bitbucket tell Nexgile what happens

Without this step, Nexgile looks every 15 minutes whether somebody pushed to a default branch. With it, Nexgile knows at once,
for every branch, and it can check pull requests against the specs.

In Nexgile, an Owner or Admin opens **Settings**, **Git**, chooses **Webhook** at the connection and then **Make a secret**.
Nexgile shows an address and a secret. The secret is shown only this once. Then add the webhook in Bitbucket, in one of two ways.

### In each repository

It needs an administrator of the repository.

1. Open the repository, then its **Settings** and, under **Workflow**, **Webhooks**, and select **Add webhook**.
2. Enter the title `Nexgile`, and the **URL** and the **Secret** that Nexgile shows.
3. Under **Triggers**, choose from the full list: under **Repository**, **Push**; under **Pull request**, **Created**, **Updated**,
   **Merged** and **Declined**.
4. If you use Nexgile's workspaces, choose **Approved**, **Changes Request created** and **Comment created** as well: a workspace
   that waits for a review then goes on at once. **Comment created** is also what answers `/nexgile fix` at once, if Nexgile reviews
   your pull requests. Commands in comments (`/nexgile` and a task) do not work without it.
5. If tasks wait for what happens in a repository, choose under **Repository** also **Build status created** and
   **Build status updated**, and under **Pull request** those of step 4: they then start at once, and not only with the next look after 15 minutes.
6. Select **Save**, and do the same in each repository that you use in Nexgile.

Atlassian describes the form in [Manage webhooks](https://support.atlassian.com/bitbucket-cloud/docs/manage-webhooks/).

### For all repositories of the workspace at once

Bitbucket has no page for this, only its API. It needs an administrator of the workspace, with an API token of their own that has
the scopes `read:webhook:bitbucket`, `write:webhook:bitbucket`, `read:repository:bitbucket` and `read:pullrequest:bitbucket`. The
token is used for this one command and can be revoked afterwards. Nexgile does not get it.

Write this into a file `webhook.json`, with the URL and the secret that Nexgile shows:

```json
{
  "description": "Nexgile",
  "url": "<the URL>",
  "secret": "<the secret>",
  "active": true,
  "events": [
    "repo:push",
    "pullrequest:created",
    "pullrequest:updated",
    "pullrequest:fulfilled",
    "pullrequest:rejected",
    "pullrequest:approved",
    "pullrequest:changes_request_created",
    "pullrequest:comment_created",
    "repo:commit_status_created",
    "repo:commit_status_updated"
  ]
}
```

Then run this with your address and the name of your workspace. It asks for the password: enter the API token.

```sh
curl --user you@example.com --header "Content-Type: application/json" --data @webhook.json \
  https://api.bitbucket.org/2.0/workspaces/<workspace>/hooks
```

Delete the file afterwards. Events of repositories that the connection does not list are answered and thrown away.

### When you lose the secret

Choose **Webhook** in Nexgile again and make a new one. The old one stops working at once, so enter the new one in every webhook.

## Commits in the name of people

What agents commit is in the name of Nexgile's bot. Where your organisation has chosen under **Settings**, **Git** that the person's name stands on
commits and pull requests, people link their own account at Bitbucket. For that Bitbucket has to know Nexgile as an application. An Owner or Admin of Nexgile sees the
steps under **Sign-in at your other Git servers**, with the address that the application needs. It ends with `/api/v1/git/people/callback`.

1. In Bitbucket, open **Workspace settings**, then **OAuth consumers**, and select **Add consumer**.
2. Name it `Nexgile` and enter the address as **Callback URL**. Choose the permissions **Account**: **Email** and **Read**, and **Pull requests**:
   **Write**, which brings **Repositories**: **Write** with it.
3. Select **Save**, then the name of the consumer in the list. Copy the **Key** and the **Secret**.
4. Enter both in Nexgile and select **Check and save**.
5. Each person opens **Account**, **Git accounts** in Nexgile, and selects **Link** beside your workspace. Their account needs a confirmed address,
   because Bitbucket counts a commit for whom its address belongs to.

Bitbucket describes it in [Use OAuth on Bitbucket Cloud](https://support.atlassian.com/bitbucket-cloud/docs/use-oauth-on-bitbucket-cloud/).

Nexgile keeps the application's secret and each person's access encrypted, and no workspace has them. An access can never do more than the person
may, and it is deleted when they unlink their account. Bitbucket has no way to end it
there sooner: the last one still lives for two hours at most. Bitbucket tells only its administrators which branches are
restricted. So nothing is pushed in a person's name to the main branch, the development branch, or a release branch: a pull request is the way there.

## What works

- Nexgile lists the repositories with their branches, and you can add them to a project in Specs.
- The list is read again every 6 hours, and when somebody presses **Refresh list**. A repository that got another name stays
  the same one in Nexgile. Another main branch counts from the next time the list is read: Bitbucket does not tell it with a
  push.
- Specs go to a repository as a pull request, with one commit on a new branch whose name starts with `nexgile/specs/`. While
  that pull request is open, the next export adds a commit to it. Specs that were changed in the repository come back with
  an import.
- Links from design documents to code are checked against the default branch, with the lines they name. When a file moved, its
  new place is suggested. The path search, the code coverage and the evidence of rules work as well.
- An urgent fix can be recorded with the address of its pull request, and the spec's draft is written after the merge.
- A workspace opens these repositories: the agent and the people in it clone, pull, commit and push. The thread shows its pull
  request with its state, its builds and its reviews. It opens one, and merges it when a person selects **Merge it**. Branch
  restrictions and merge checks count as they do for everybody. Git works over HTTPS there, not over SSH; submodules whose address
  is one for SSH are read as well, when their repository is in this connection too.
- **Your team's template.** The description of a pull request that Nexgile opens follows your team's template: `.bitbucket/pull_request_template.md` in the repository. Bitbucket's API does not give the default description
  of a repository's settings, so put the same text into that file.
- **Later work.** When the thread pushes again and reports, for example after a comment of a colleague, Nexgile adds the summary of that report to the description of the
  pull request. A description that people wrote anew stays as it is.
- **Comments of a review.** What a colleague writes on the pull request of a thread reaches its agent, which repairs what is clear, pushes, and answers each comment
  where it stands. Every answer ends with "Written by Nexgile OpenCode.". Who wrote the comment resolves the conversation; an agent never does.
- **Why a step failed.** The card of a pull request names the failed steps of its newest pipelines, with a link to each, and **Show
  log** opens the lines around the failure. **Fix CI** gives the agent the same lines, and the agent can ask for more of a log.
  Passwords, tokens and keys that Nexgile knows by their form are hidden. Bitbucket deletes old logs, and then Nexgile says so.
  Without the permission the card names it, and the rest works as before. The builds of other programs are named with their address.
- A push refreshes the code search, checks the links to code again and starts the automations that wait for it: at once with the
  [webhook](#let-bitbucket-tell-nexgile-what-happens), and within 15 minutes without it, then only for the default branch.
- **Work items follow their pull requests.** A pull request that names a work item, such as `SHOP-12`, is linked to it, and the item
  moves with it. With the webhook at once, and without it within an hour.
- Drift checks compare a pull request with the specs that it is linked to. The result is a build status with the name **Nexgile
  drift check** on the pull request's newest commit, and one comment. They need the webhook. Pull requests from forks are not
  checked.
- **Automatic review.** Where an Owner or Admin switched it on under **Settings**, **Git**, Nexgile reads each pull request and writes what
  it finds beside the lines, a summary, and the build status **Nexgile review**. What must be fixed is a task. It never approves and
  never merges. With the webhook it begins at once, and without it within 5 minutes. Pull requests from forks are left out, because
  Bitbucket keeps their commits in the fork. This was tried with a made-up Bitbucket, not yet with a real one.

An export never pushes to an existing branch of yours: branch restrictions on `main` stay as they are, and a person merges the
pull request. When a restriction covers the names `nexgile/specs/*`, allow the token there.

A workspace works with the connection's own access token: Bitbucket has no shorter one to give for a single workspace. Whoever may
use the workspace can therefore reach every repository that the token can reach. When a team must not, connect only its
repositories, with a token for its project or for one repository. In a workspace the token is never written to a file, and the
agent does not see it; Git gets it from Nexgile when it asks.

### What each part needs

| Part | The token needs |
| --- | --- |
| Links to code, the path search, coverage, imports, and workspaces that only read | Repositories: **Read** |
| Exports, and workspaces that push and open pull requests | Repositories: **Write** and Pull requests: **Write** |
| Why a step of a pipeline failed | Pipelines: **Read** |
| Tasks that wait for what happens in a repository | Repositories: **Read** and Pull requests: **Read**; for deployments also Pipelines: **Read** |
| Drift checks on pull requests | Pull requests: **Read**, and the webhook |
| The automatic review of pull requests | Repositories: **Read** and Pull requests: **Read** |
| Answers of an agent to the comments of a review | Pull requests: **Read** |
| Commands in comments (`/nexgile` and a task) that change code | Repositories: **Write**, Pull requests: **Write**, and the webhook with **Comment created** |

## What the check does

When a connection is made, when its token is replaced, and once a day, Nexgile reads the list of the repositories with the
token. Nothing is written to find out what the token may do: Bitbucket tells its scopes with each answer. Nexgile says the first
thing that is missing:

| What Nexgile says | What to do |
| --- | --- |
| This is not an address of Bitbucket | Copy the address of the workspace, the project or the repository from your browser |
| Bitbucket refused the token | Compare it, or make a new one: it may have ended or been revoked |
| The token may not read repositories | Make one with the permission Repositories: **Read** |
| The token may not list all repositories here | It was made for one repository: enter the address of this repository |
| Bitbucket has no workspace, or no repository, at this address that the token can see | Compare the address, and the place that the token was made for |
| The token sees no repository here | The workspace or the project is empty, or the token was made for another one |

## How much Nexgile asks

One connection lists 2,000 repositories at most, those that were changed last first. When there are more, Nexgile keeps the
ones it has listed already and says so. To choose which ones are listed, connect a project or single repositories.

Bitbucket allows each token 1,000 calls an hour to its API. Nexgile reads files and branches with Git, which Bitbucket counts
apart from these, and goes slower by itself when Bitbucket says that few calls are left. When the hour is used up, a check or
an export waits and goes on later, and a page says that Bitbucket is busy.

A repository may have any number of files. Nexgile reads the files that a link, a check or an import needs, and never the
history of all files.

## When the token ends

Nexgile knows the day that you entered. The Owners and Admins in Nexgile get a message 14 days and 3 days before, and one when
the token no longer works. To replace it, make a new token in Bitbucket and choose **Replace sign-in** under **Settings**,
**Git** in Nexgile. The old one stays in use until the new one works. Then revoke the old one in Bitbucket.

Give the new token the same reach as the old one. The repositories that it cannot read leave the list, and Nexgile says how
many: their workspaces stop, and specs can no longer read their code. They come back with a token that reads them.

## What Nexgile keeps, and for how long

- **The token.** Encrypted with a key of your organisation. The app never shows it again; the service uses it only to sign in.
  It is deleted when the connection is removed.
- **The address, the scopes of the token and the day it ends**, until the connection is removed.
- **The list of the repositories**: their names, the default branch, whether a repository is private, and when it was last
  changed.
- **The secret of the webhook**, encrypted like the token.
- **Of what a webhook sends**, only the repository's name, the branches, the ids of commits, and the number and state of a pull
  request, until it is processed, at most 7 days.
- **The repositories that a workspace has open**, on its own disk, until the workspace is deleted.
- Backups hold what was deleted for 35 days more.

Everybody in your organisation in Nexgile sees the list of the repositories, also people who cannot open them in Bitbucket.

## How to stop it

Revoke the token in Bitbucket, on the page where it was made. Nexgile and its workspaces can then read nothing more. This does not
need Nexgile. Delete the webhook as well: Bitbucket goes on sending events until you do.

In Nexgile, an Owner or Admin can remove the connection under **Settings**, **Git**. That deletes the token there. Revoke it in
Bitbucket as well: Nexgile shows the page for it.

Connect the same place again, and its repositories are back in the projects and workspaces that used them. To give a
connection another token, press **Replace sign-in** instead: then nothing is interrupted.

## For your firewall and your logs

The Nexgile service, and the workspaces that have a repository of Bitbucket, call two hosts, both with HTTPS on port 443:

| Host | What for |
| --- | --- |
| `api.bitbucket.org` | The list of the repositories, pull requests, commits and build statuses |
| `bitbucket.org` | Git: files and branches |

- With the webhook, Bitbucket calls Nexgile, at the address that Nexgile showed for it, and signs each call with the secret
  (`X-Hub-Signature`). Nothing else in Bitbucket calls Nexgile.
- The requests of the service carry the `User-Agent` `nexgile-platform`. Those of a workspace carry `nexgile-runner`, or `git/` with
  its version when they come from Git.
