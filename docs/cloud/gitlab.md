# Connect GitLab to Nexgile

This page is for the person who manages your projects in GitLab. You make an access token for the projects you choose and enter it
in Nexgile. It takes about 5 minutes. No person's password is needed.

The token belongs to you. You choose its projects and what it may do there, and you can take it back at any time without Nexgile.

This page is for `https://gitlab.com` and for a GitLab that you run yourself.

## What you need

- A **Maintainer** or **Owner** of the project in GitLab, or an **Owner** of the group, who makes the token.
- On `gitlab.com`, a **Premium** or **Ultimate** subscription: GitLab has no access tokens of projects and groups without it. A
  trial has one token of a project. A GitLab of your own has them in every tier.
- An Owner or Admin of your organisation in Nexgile.
- Nexgile must reach your own GitLab with HTTPS, at the address that people open in their browser, with a certificate that browsers
  trust without a setting of their own. Nexgile's cloud calls no address that is only in your own network. A GitLab without an
  address on the internet is connected [through a relay](/guides/connect-git-relay), a program that runs in your network. That guide
  then takes the place of this one.

## Which token

| Token | What Nexgile lists | When to use it |
| --- | --- | --- |
| Of a project | This one project | When Nexgile may see only one. Make one token and one connection for each project. |
| Of a group | The projects of the group and of the groups below it | When a team works in many projects |

The token of a person is refused: it opens everything that this person can open, and it ends when they leave.

Whoever may use a workspace can reach every project that the token can reach. When a team must not, connect only its projects.

## What the token may do

Choose the role **Developer**. **Reporter** is enough when Nexgile is only to read. Then choose the scopes:

| Scope | Why it is needed |
| --- | --- |
| `read_repository` | To clone the projects. Nothing works without it. |
| `read_api` | To list the projects and to read files, branches, merge requests, and the jobs of a pipeline with their logs. Not needed with `api`. |
| `write_repository` | So that workspaces push branches |
| The whole `api` | To open merge requests, for exports and from workspaces, and to write the result of a drift check and the comments of an automatic review. GitLab has no smaller scope for it. |

For everything, choose `api`, `read_repository` and `write_repository`. To only read, choose `read_api` and `read_repository`.

## Make the token

1. In GitLab, open the project or the group, then **Settings**, **Access tokens**, and select **Add new token**.
2. Name it `Nexgile`. What Nexgile does in GitLab shows under this name.
3. Choose the day it ends. GitLab allows 365 days at most, unless an administrator of your own GitLab changed that.
4. Choose the role and the scopes from above.
5. Create it, and copy the token. GitLab shows it only this once.

GitLab describes both in [Project access tokens](https://docs.gitlab.com/user/project/settings/project_access_tokens/) and
[Group access tokens](https://docs.gitlab.com/user/group/settings/group_access_tokens/).

## Connect it in Nexgile

An Owner or Admin opens **Settings**, **Git**, **Connect GitLab** and enters

- the **Address**: `https://gitlab.com`, or the address of your own GitLab, with the path that it may have, such as
  `https://git.contoso.com/gitlab`. It has no group and no project in it: the token says which ones are meant,
- the **Access token**.

Nexgile tries it at once and says what does not work yet. GitLab tells Nexgile the day the token ends.

## Let GitLab tell Nexgile what happens

Without this step, Nexgile looks every 15 minutes whether somebody pushed to a default branch. With it, Nexgile knows at once,
for every branch, and it can check merge requests against the specs.

In Nexgile, an Owner or Admin opens **Settings**, **Git**, chooses **Webhook** at the connection and then **Make a secret**.
Nexgile shows an address and a secret token. The secret token is shown only this once. Then a Maintainer of the project adds the
webhook in GitLab:

1. Open the project, then **Settings**, **Webhooks**, and select **Add new webhook**.
2. Enter the **URL** that Nexgile shows.
3. In GitLab 19.0 and later, select **Generate signing token**, copy it, enter it in Nexgile under **With a signing token**, and
   choose **Use it**. GitLab then signs what it sends. In an older GitLab, enter the **Secret token** that Nexgile shows.
4. Under **Trigger**, choose **Push events** for all branches, **Tag push events** and **Merge request events**. If Nexgile reviews your merge
   requests, choose **Comments** as well: `/nexgile fix` under a comment is then answered at once.
   If tasks wait for what happens in a repository, choose **Comments**, **Work item events**, **Pipeline events**,
   **Deployment events** and **Releases events** as well: they then start at once, and not only with the next look after 15 minutes.
5. Leave the SSL verification on, and select **Add webhook**.

Do this in each project that you use in Nexgile. With Premium or Ultimate, an Owner can add one webhook to the whole group. Events
of projects that the connection does not list are answered and thrown away.

GitLab describes the form in [Webhooks](https://docs.gitlab.com/user/project/integrations/webhooks/).

### When you lose the secret

Choose **Webhook** in Nexgile again and make a new one. The old one stops working at once, also a signing token, so enter the new
one in every webhook.

## Commits in the name of people

What agents commit is in the name of Nexgile's bot. Where your organisation has chosen under **Settings**, **Git** that the person's name stands on
commits and merge requests, people link their own account at GitLab. For that GitLab has to know Nexgile as an application. An Owner or Admin of Nexgile sees the
steps under **Sign-in at your other Git servers**, with the address that the application needs. It ends with `/api/v1/git/people/callback`.

1. In GitLab, open the group and then **Settings**, **Applications**. On a server of your own, an administrator can do it for everybody under
   **Admin**, **Applications**.
2. Name it `Nexgile`, enter the address as **Redirect URI**, and choose the scopes `api` and `write_repository`. GitLab has no smaller scope for
   merge requests than `api`. When GitLab asks whether the application is confidential, leave the tick there.
3. Save it, and copy the **Application ID** and the **Secret**. GitLab shows the secret only then.
4. Enter both in Nexgile and select **Check and save**.
5. Each person opens **Account**, **Git accounts** in Nexgile, and selects **Link** beside your GitLab.

GitLab describes it in [Configure GitLab as an OAuth 2.0 authentication identity provider](https://docs.gitlab.com/integration/oauth_provider/).

Nexgile keeps the application's secret and each person's access encrypted, and no workspace has them. An access can never do more than the person
may, and it is deleted when they unlink their account. Nexgile then tells GitLab that it is of no use any more. Nothing is pushed in a
person's name to a protected branch, also when this person could: a merge request is the way there.

## What works

- Nexgile lists the projects with their branches, and you can add them to a project in Specs. The list is read again every 6
  hours, when somebody presses **Refresh list**, and with a webhook after the first push to a project that was renamed or moved.
  A project keeps its links and workspaces under its new name.
- Specs go to a repository as a merge request on a new branch, and specs that were changed there come back with an import.
- Links from design documents to code are checked against the default branch. The path search, the code coverage and the evidence of
  rules work as well.
- A workspace opens these projects: the agent and the people in it clone, pull, commit and push over HTTPS. The thread opens a
  merge request and shows its state.
- **Your team's template.** The description of a merge request that Nexgile opens follows your team's template: the description template of the project's settings, else `.gitlab/merge_request_templates/Default.md`
  in the repository, else a template of the project's groups. GitLab gives the settings only to a token with the role **Maintainer**.
- **Later work.** When the thread pushes again and reports, for example after a comment of a colleague, Nexgile adds the summary of that report to the description of the
  merge request. A description that people wrote anew stays as it is.
- **Comments of a review.** What a colleague writes on the merge request of a thread reaches its agent, which repairs what is clear, pushes, and answers each comment
  where it stands. Every answer ends with "Written by Nexgile OpenCode.". Who wrote the comment resolves the conversation; an agent never does. In an internal or a public project
  only comments count of people with the role **Developer** or higher; the agent does not see what others write. The token needs `api`.
- **Why a job failed.** The card of a merge request names the failed jobs of its newest pipeline, with a link to each, and **Show log**
  opens the lines around the failure. **Fix CI** gives the agent the same lines, and the agent can ask for more of a log. Jobs that
  are allowed to fail are left out; the jobs of a child pipeline count when the job that started it failed. Passwords, tokens and keys
  that Nexgile knows by their form are hidden. The token needs `read_api` or `api`, and the role **Reporter** or higher. Without the
  right, the card names it, and the rest works as before.
- **Work items follow their merge requests.** A merge request that names a work item, such as `SHOP-12`, is linked to it, and the item
  moves with it. With the webhook at once, and without it within an hour.
- Drift checks compare a merge request with the specs that it is linked to. The result is a commit status with the name **Nexgile
  drift check** and one note. They need the webhook.
- **Automatic review.** Where an Owner or Admin switched it on under **Settings**, **Git**, Nexgile reads each merge request and writes what it finds
  beside the lines, a summary, and the commit status **Nexgile review**. It never approves and never merges. The token needs `api` and the role
  **Developer**. With the webhook it begins at once, and without it within 5 minutes. This was tried with a made-up GitLab, not yet with a real one.

## A text gives no orders

GitLab follows a line that begins with `/merge`, `/approve` or `/close` in a comment or a description
([quick actions](https://docs.gitlab.com/user/project/quick_actions/)), with the rights of the token that wrote it. So no such line leaves Nexgile as an order,
whether an agent wrote it, a person, or the code that was read: a sign that nobody sees stands behind the slash, and the line reads the same. This holds for
comments, for the description of a merge request, also when it is written again, and for what a workspace sends through the [relay](/guides/connect-git-relay). Labels,
assignees and the like, which a template for descriptions gives, still work there.

The card of the connection lists what works with its token, and what each other thing needs.

## What the check does

When a connection is made, when its token is replaced, and once a day, Nexgile asks GitLab about the token and reads the list of the
projects. Nothing is written. Nexgile says the first thing that is missing:

| What Nexgile says | What to do |
| --- | --- |
| No GitLab answers at this address | Take the group and the project out of the address, and compare it with your browser's |
| GitLab refused the token | Compare it, or make a new one: it may have ended or been revoked |
| The token lacks a scope | Make a new one with the scopes from above: they cannot be changed later |
| This is the token of a person | Make one in the settings of the project or the group |
| The project or group of this token is connected already | Choose **Replace sign-in** at the connection that is there |
| The token sees no project | The group is empty, or the role is lower than **Reporter** |
| This address leads into a private network | Connect the server [through a relay](/guides/connect-git-relay) |
| The server did not answer | Nexgile cannot reach the server: look at the firewall and at the server's certificate |

One connection lists 2,000 projects at most, those with the newest activity first. When a group has more, Nexgile says so: use the
token of a smaller group, or of single projects. A GitLab project that a Specs project or a workspace uses stays in the list,
however quiet it is.

## When the token ends

Nexgile knows the day from GitLab. The Owners and Admins in Nexgile get a message 14 days and 3 days before, and one when the token
no longer works. To replace it, make a new token in the same project or group, and choose **Replace sign-in** under **Settings**,
**Git** in Nexgile. The old one stays in use until the new one works. Then revoke the old one in GitLab.

## What Nexgile keeps, and for how long

- **The token.** Encrypted with a key of your organisation. The app never shows it again; the service uses it only to sign in.
  It is deleted when the connection is removed.
- **The address, the scopes and the day the token ends**, until the connection is removed.
- **The list of the projects**: their names, the default branch, and whether a project is private.
- **Of the webhook**, the signing token, encrypted like the token, or a checksum of the secret token.
- **The repositories that a workspace has open**, on its own disk, until the workspace is deleted.
- Backups hold what was deleted for 35 days more.

Everybody in your organisation in Nexgile sees the list of the projects, also people who cannot open them in GitLab.

## How to stop it

Revoke the token in GitLab, on the page where it was made. Nexgile and its workspaces can then read nothing more. This does not
need Nexgile. Delete the webhook as well: GitLab goes on sending events until you do.

In Nexgile, an Owner or Admin can remove the connection under **Settings**, **Git**. That deletes the token there. Revoke it in
GitLab as well.

Connect the same place again, and its repositories are back in the projects and workspaces that used them. To give a
connection another token, press **Replace sign-in** instead: then nothing is interrupted.

## For your firewall and your logs

- The Nexgile service, and the workspaces that have a project of your GitLab, call it with HTTPS at the address you entered: `/api/v4/`
  for the list of the projects, merge requests and files, and the address of each project for Git.
- With the webhook, GitLab calls Nexgile, at the address that Nexgile showed for it. Your server must be able to reach this address
  with HTTPS. Nothing else in GitLab calls Nexgile.
- The requests of the service carry the `User-Agent` `nexgile-platform`. Those of a workspace carry `nexgile-runner`, or `git/` with
  its version when they come from Git.
