# Connect a Bitbucket Data Center server to Nexgile

This page is for the person who runs your Bitbucket server. You make an HTTP access token for the repositories you choose and
enter it in Nexgile. It takes about 5 minutes. No person's password is needed.

The token belongs to you. You choose its repositories and what it may do there, and you can take it back at any time without
Nexgile.

This page is for **Bitbucket Data Center**, which you run on a server of your own. For repositories at `https://bitbucket.org/`,
see [Connect Bitbucket to Nexgile](/guides/connect-bitbucket).

## What you need

- Bitbucket Data Center **8.19 or later**. Nexgile says so when the server is older.
- An administrator of the project or of the repository in Bitbucket, who makes the token.
- An Owner or Admin of your organisation in Nexgile.
- Nexgile must reach the server with HTTPS, at the address that people open in their browser, with a certificate that browsers
  trust without a setting of their own. Nexgile's cloud calls no address that is only in your own network. A server without an
  address on the internet is connected [through a relay](/guides/connect-git-relay), a program that runs in your network. That guide
  then takes the place of this one.

## Which token

| Token | What Nexgile lists | When to use it |
| --- | --- | --- |
| Of a project | The repositories of this project | The best choice for a team |
| Of a repository | This one repository | When Nexgile may see only one. Make one token and one connection for each repository. |
| Of a person | What this person can see at the address you enter: the whole server, a project or a repository | When one connection is to have several projects, or when your server checks who made a commit |

The first two belong to no person: what Nexgile does shows under the name of the token, and it goes on when somebody leaves. The
token of a person does what they may do, shows under their name, and stops when they leave. Make an account of its own for it.

## What the token may do

| Permission in Bitbucket | Why it is needed |
| --- | --- |
| **Repository read** | To list the repositories and to read files, branches and pull requests. Nothing works without it. |
| **Repository write** | To push the branch of an export and what a workspace commits, to open pull requests, and to write the result of a drift check |

**Repository write** includes reading. For the project permission, choose the lowest that the form offers. Nexgile never needs
**Repository admin** or **Project admin**.

A token cannot merge a pull request in Bitbucket Data Center. So a person merges the pull requests of exports and of workspaces
in Bitbucket.

## Make the token

### For a project or a repository

1. In Bitbucket, open the project or the repository, then its **settings**, then **HTTP access tokens**.
2. Select **Create token** and name it `Nexgile`.
3. Choose the permission from the table above.
4. Choose the day it ends. Note this day: Bitbucket does not tell it to Nexgile, and it cannot be changed later.
5. Create it, and copy the token. Bitbucket shows it only this once.

### For a person

Sign in as this person, select the profile picture, **Manage account**, **HTTP access tokens** and **Create token**, and go on as
above.

Atlassian describes both in
[HTTP access tokens](https://confluence.atlassian.com/bitbucketserver/http-access-tokens-939515499.html).

## Connect it in Nexgile

An Owner or Admin opens **Settings**, **Git**, **Connect Bitbucket** and enters

- the **Address**, as the browser shows it: `https://bitbucket.contoso.com/projects/SHOP` for a project,
  `https://bitbucket.contoso.com/projects/SHOP/repos/web` for a repository, or `https://bitbucket.contoso.com` for the whole server.
  When your server has a path of its own, such as `https://git.contoso.com/bitbucket`, it is part of the address,
- the **Access token**,
- under **It ends on**, the day you chose for it.

Nexgile tries it at once and says what does not work yet. The address says how much is listed: with the token of a person and the
address of a project, only the project's repositories are.

## Let Bitbucket tell Nexgile what happens

Without this step, Nexgile looks every 15 minutes whether somebody pushed to a default branch. With it, Nexgile knows at once,
for every branch, and it can check pull requests against the specs.

In Nexgile, an Owner or Admin opens **Settings**, **Git**, chooses **Webhook** at the connection and then **Make a secret**.
Nexgile shows an address and a secret. The secret is shown only this once. Then an administrator of the project adds the webhook in
Bitbucket:

1. Open the project, then its **settings**, then **Webhooks**, and select **Create webhook**. A webhook of the project counts for
   all its repositories. For a single repository, do the same in the settings of the repository.
2. Enter the title `Nexgile`, and the **URL** and the **Secret** that Nexgile shows. It needs no other sign-in.
3. Choose the events: under **Repository**, **Push**; under **Pull request**, **Opened**, **Source branch updated**, **Modified**,
   **Merged** and **Declined**.
4. If you use Nexgile's workspaces, choose **Approved**, **Changes requested** and **Comment added** as well: a workspace that waits
   for a review then goes on at once, and tasks that wait for one or for a comment start at once. **Comment added** is also what answers `/nexgile fix` at once, if Nexgile reviews your pull
   requests.
5. Leave it **Active** and select **Create**. The button **Test connection** is not needed.

With a connection of the whole server, add the webhook with the same URL and secret to each project that you use in Nexgile. Events
of repositories that the connection does not list are answered and thrown away.

Atlassian describes the form in
[Manage webhooks](https://confluence.atlassian.com/bitbucketserver/manage-webhooks-938025878.html).

### When you lose the secret

Choose **Webhook** in Nexgile again and make a new one. The old one stops working at once, so enter the new one in every webhook.

## Commits in the name of people

What agents commit is in the name of Nexgile's bot. Where your organisation has chosen under **Settings**, **Git** that the person's name stands on
commits and pull requests, people link their own account at Bitbucket. For that Bitbucket has to know Nexgile as an application. An Owner or Admin of Nexgile sees the
steps under **Sign-in at your other Git servers**, with the address that the application needs. It ends with `/api/v1/git/people/callback`.

1. An administrator of the server opens **Administration**, **Applications**, **Application links**, and selects **Create link**.
2. Choose **External application** and **Incoming**. Enter the address as **Redirect URL**, and choose the permission **Repositories**: **Write**.
3. Save it, and copy the **Client ID** and the **Client secret**.
4. Enter both in Nexgile and select **Check and save**.
5. Each person opens **Account**, **Git accounts** in Nexgile, and selects **Link** beside your server. The server's own address must be one that
   their browser reaches.

Bitbucket describes it in
[Configure an incoming link](https://confluence.atlassian.com/bitbucketserver0811/configure-an-incoming-link-1252006014.html).

Nexgile keeps the application's secret and each person's access encrypted, and no workspace has them. An access can never do more than the person
may, and it is deleted when they unlink their account. Bitbucket has no way to end it
there sooner: the last one still lives for two hours at most. Bitbucket tells only its administrators which branches are
restricted. So nothing is pushed in a person's name to the main branch, the development branch, or a release branch: a pull request is the way there.

## What works

Everything that works with Bitbucket Cloud, except merging from Nexgile:

- Nexgile lists the repositories with their branches, and you can add them to a project in Specs. When there are many, the default
  branches of the first 30 show at once, and the others within a few minutes.
- The list is read again every 6 hours, and when somebody presses **Refresh list**. A repository that got another name stays the
  same one in Nexgile. Another default branch counts from the next time the list is read: Bitbucket does not tell it with a push.
- Specs go to a repository as a pull request, with one commit on a new branch whose name starts with `nexgile/specs/`. Specs that
  were changed in the repository come back with an import.
- Links from design documents to code are checked against the default branch. The path search, the code coverage and the evidence of
  rules work as well.
- An urgent fix can be recorded with the address of its pull request, and the spec's draft is written after the merge.
- A workspace opens these repositories: the agent and the people in it clone, pull, commit and push over HTTPS. The thread opens a
  pull request and shows its state, its builds and its reviews. Merge it in Bitbucket.
- **Your team's template.** The description of a pull request that Nexgile opens follows your team's template: `.bitbucket/pull_request_template.md` in the repository. The templates of Bitbucket's own settings are not
  read, so put the same text into that file.
- When a build failed, the pull request's card names it and links to it. The log stays in the program that ran the build, such as
  Jenkins: Bitbucket keeps only the build's name, state and address, so Nexgile cannot show the lines that failed.
- **Work items follow their pull requests.** A pull request that names a work item, such as `SHOP-12`, is linked to it, and the item
  moves with it. With the webhook at once, and without it within an hour.
- Drift checks compare a pull request with the specs that it is linked to. The result is a build status with the name **Nexgile
  drift check** on the pull request's newest commit, and one comment. They need the webhook. Pull requests from forks are not
  checked.
- **Automatic review.** Where an Owner or Admin switched it on under **Settings**, **Git**, Nexgile reads each pull request and writes what
  it finds beside the lines, a summary, and the build status **Nexgile review**. What must be fixed is a task. It never approves and
  never merges. With the webhook it begins at once, and without it within 5 minutes. This was tried with a made-up Bitbucket, not yet
  with a real one.

An export never pushes to an existing branch of yours: branch permissions on `main` stay as they are, and a person merges the pull
request. When a branch permission or a hook covers the names `nexgile/specs/*`, allow the token there.

Commits of an export and of a workspace have the name and the email address of the person whose token it is. The token of a project
or a repository is nobody's: the author of an export is then `Nexgile`, with the address `specs@nexgile.invalid`. When your server
only takes commits of the person who pushes them (the hook **Verify Committer**), use the token of a person.

A workspace works with the connection's own access token. Whoever may use the workspace can therefore reach every repository that the
token can reach. When a team must not, connect only its repositories, with a token for its project or for one repository. In a
workspace the token is never written to a file, and the agent does not see it; Git gets it from Nexgile when it asks.

### What each part needs

| Part | The token needs |
| --- | --- |
| Links to code, the path search, coverage, imports, and workspaces that only read | **Repository read** |
| Exports, and workspaces that push and open pull requests | **Repository write** |
| Drift checks on pull requests | **Repository write**, and the webhook |
| The automatic review of pull requests | **Repository read** |
| Tasks that wait for what happens in a repository | **Repository read** |

## What the check does

When a connection is made, when its token is replaced, and once a day, Nexgile reads the server's version and the list of the
repositories with the token. Nothing is written. Nexgile says the first thing that is missing:

| What Nexgile says | What to do |
| --- | --- |
| This is not an address of Bitbucket | Copy the address of the server, the project or the repository from your browser |
| No Bitbucket Data Center server answers at this address | Compare the address with your browser's, with the path that your server may have |
| The server runs an older version of Bitbucket Data Center | Update it to 8.19 or later |
| Bitbucket refused the token | Compare it, or make a new one: it may have ended or been revoked |
| The server has no project, or Bitbucket has no repository, at this address that the token can see | Compare the address, and the place that the token was made for |
| The token sees no repository here | The project is empty, or the token was made for another one |
| This address leads into a private network | Connect the server [through a relay](/guides/connect-git-relay) |
| Nexgile can't reach this server | Look at the address, the firewall and the server's certificate. A server that only your own network reaches is connected [through a relay](/guides/connect-git-relay) |

## How much Nexgile asks

One connection lists 2,000 repositories at most. When there are more, Nexgile keeps the ones it has listed already and says so. To
choose which ones are listed, connect a project or single repositories.

When **rate limiting** is on in Bitbucket, each account has a number of requests at once and gets new ones each second. Nexgile then
waits when the server says so, and a check or an export goes on later. An administrator can give the account of a person's token more
under **Administration**, **Rate limiting**, as Atlassian describes in
[Improving instance stability with rate limiting](https://confluence.atlassian.com/bitbucketserver104/improving-instance-stability-with-rate-limiting-1822592080.html).

Nexgile reads the files that a link, a check or an import needs, and never the history of all files.

## When the token ends

Nexgile knows the day that you entered. The Owners and Admins in Nexgile get a message 14 days and 3 days before, and one when
the token no longer works. To replace it, make a new token in Bitbucket and choose **Replace sign-in** under **Settings**,
**Git** in Nexgile. The old one stays in use until the new one works. Then revoke the old one in Bitbucket.

## What Nexgile keeps, and for how long

- **The token.** Encrypted with a key of your organisation. The app never shows it again; the service uses it only to sign in.
  It is deleted when the connection is removed.
- **The address and the day the token ends**, until the connection is removed.
- **The list of the repositories**: their names, the default branch and whether a repository is private.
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
Bitbucket as well.

Connect the same place again, and its repositories are back in the projects and workspaces that used them. To give a
connection another token, press **Replace sign-in** instead: then nothing is interrupted.

## For your firewall and your logs

- The Nexgile service, and the workspaces that have a repository of your server, call your server with HTTPS at the address you
  entered: `/rest/` for the list of the repositories, pull requests, commits and builds, and `/scm/` for files and branches with Git.
- With the webhook, Bitbucket calls Nexgile, at the address that Nexgile showed for it, and signs each call with the secret
  (`X-Hub-Signature`). Your server must be able to reach this address with HTTPS. Nothing else in Bitbucket calls Nexgile.
- The requests of the service carry the `User-Agent` `nexgile-platform`. Those of a workspace carry `nexgile-runner`, or `git/` with
  its version when they come from Git.
