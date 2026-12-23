# Connect Bitbucket to Nexgile

This page is for the person who runs your Bitbucket. You make an access token for the repositories you choose and enter it in
Nexgile. It takes about 5 minutes. No person's password is needed.

The token belongs to you. You choose its repositories and what it may do there, and you can take it back at any time without
Nexgile.

It works with **Bitbucket Cloud**, whose address starts with `https://bitbucket.org/`. A Bitbucket server that you run yourself
(Bitbucket Data Center) cannot be connected yet.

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
| Pull requests: **Read** | `pullrequest` | To read a pull request that an urgent fix or a spec names |
| Repositories: **Write** | `repository:write` | To push the branch of an export |
| Pull requests: **Write** | `pullrequest:write` | To open and update the pull request of an export |

Give no more than these. Nexgile never needs **Admin**, **Delete**, **Pipelines** or **Runners**. An API token has other names
for the same: `read:repository:bitbucket`, `read:pullrequest:bitbucket`, `write:repository:bitbucket` and
`write:pullrequest:bitbucket`. With an API token, choose all four, because there writing does not include reading.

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
**Create API token with scopes**. Choose the day it ends, then **Bitbucket**, then the four scopes above. Atlassian describes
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

## What works

- Nexgile lists the repositories with their branches, and you can add them to a project in Specs.
- The list is read again every 6 hours, and when somebody presses **Refresh list**. A repository that got another name stays
  the same one in Nexgile.
- Specs go to a repository as a pull request, with one commit on a new branch whose name starts with `nexgile/specs/`. While
  that pull request is open, the next export adds a commit to it. Specs that were changed in the repository come back with
  an import.
- Links from design documents to code are checked against the default branch, with the lines they name. When a file moved, its
  new place is suggested. The path search, the code coverage and the evidence of rules work as well.

An export never pushes to an existing branch of yours: branch restrictions on `main` stay as they are, and a person merges the
pull request. When a restriction covers the names `nexgile/specs/*`, allow the token there.

## What the check does

When a connection is made, when its token is replaced, and once a day, Nexgile reads the list of the repositories with the
token. Nothing is written to find out what the token may do: Bitbucket tells its scopes with each answer. Nexgile says the first
thing that is missing:

| What Nexgile says | What to do |
| --- | --- |
| This is not an address at bitbucket.org | Copy the address of the workspace, the project or the repository from your browser |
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

## What Nexgile keeps, and for how long

- **The token.** Encrypted with a key of your organisation. The app never shows it again; the service uses it only to sign in.
  It is deleted when the connection is removed.
- **The address, the scopes of the token and the day it ends**, until the connection is removed.
- **The list of the repositories**: their names, the default branch, whether a repository is private, and when it was last
  changed.
- Backups hold what was deleted for 35 days more.

Everybody in your organisation in Nexgile sees the list of the repositories, also people who cannot open them in Bitbucket.

## How to stop it

Revoke the token in Bitbucket, on the page where it was made. Nexgile can then read nothing more. This does not need Nexgile.

In Nexgile, an Owner or Admin can remove the connection under **Settings**, **Git**. That deletes the token there. Revoke it in
Bitbucket as well: Nexgile shows the page for it.

## For your firewall and your logs

The Nexgile service calls two hosts, both with HTTPS on port 443:

| Host | What for |
| --- | --- |
| `api.bitbucket.org` | The list of the repositories, pull requests and commits |
| `bitbucket.org` | Files and branches, with Git |

- Nothing in Bitbucket calls Nexgile.
- The requests carry the `User-Agent` `nexgile-platform`.
