# Connect a Git server in your own network to Nexgile

This page is for the person who runs your servers. A colleague asked you to let Nexgile work with a Git server that only your own
network reaches: a GitLab, a Bitbucket Data Center, or another server that has Git over HTTPS. You add the server to the file of the
relay, a small program that runs in your network. It takes about 15 minutes when the relay is there already, and 30 minutes when it is not.

Read [Connect your own network](/guides/connect-relay) first when you have no relay yet. It says what the program is, how it is installed
and how it is paired. This page is only about Git.

## What goes through the relay

- **Workspaces** of your colleagues clone, fetch and push over HTTPS, and open merge requests or pull requests.
- **Specs** reads files, checks links to code and exports a commit on a new branch with a merge request or a pull request for it.
- **The relay calls out.** It asks Nexgile for work and sends the answers back. Your firewall needs no rule for anything that comes in
  from the internet.
- **The credential stays with you.** It is written in the relay's file. The relay adds it to each request to your server, never sends it to
  Nexgile, and refuses an answer that repeats it. A workspace never has it.
- **Your file decides.** Only the repositories that you list can be read, and only those with `"push": true` can be changed. Nexgile
  cannot change that, and neither can somebody who took over an account at Nexgile. For everything else the credential may do, such as
  reading variables, adding people or making tokens, there is no request that the relay would pass on.

The same relay can also let commands in workspaces use a server for packages, an API or a database of your network:
[Let workspaces use systems in your own network](/guides/inner-systems).

## What you need

| What | Which one |
| --- | --- |
| The relay | Version 1.1 or later, paired with your organisation in Nexgile. |
| GitLab | A version that GitLab still maintains, of any tier. |
| Bitbucket Data Center | Version 8.19 or later. |
| Another Git server | One that has Git over HTTPS with a user name and a password or token, such as Gitea, Forgejo or `git http-backend`. |
| HTTPS | The server has an address with `https://`. A certificate of your own certificate authority is fine, see `"certificates"` in the relay's guide. |
| Disk | Room for the largest push, up to 500 MB. What is cloned is never on the disk of the relay. |

## 1. Make a token

### GitLab

Make a **project access token** for each project or a **group access token** for a group, with the role **Developer** and these scopes:

| Scope | Why it is needed |
| --- | --- |
| `api` or `read_api` | To read files, branches and merge requests. Only with `api` can merge requests be opened. |
| `read_repository` | To clone and fetch. |
| `write_repository` | To push. Leave it out when nothing is to be pushed. |

GitLab describes the tokens in its own help, at the address of your GitLab followed by `/help/user/project/settings/project_access_tokens`.

### Bitbucket Data Center

Make an **HTTP access token** of a project or of a repository, with **Repository read**, or with **Repository write** when workspaces push.
The steps are in [Connect a Bitbucket Data Center server](/guides/connect-bitbucket-server#make-the-token). With the token of a person, write
their user name as `"account"`.

### Another Git server

Make a user that may read, or read and write, the repositories, and a token or a password for it. Write its name as `"account"`.

## 2. Write it into the relay's file

Add the server under `"git"`, and its name under `"hosts"`:

```
{
  "server": "https://the-address-your-colleague-told-you",
  "hosts": ["gitlab.contoso.com", "git.contoso.com:8443"],
  "certificates": "company-ca.pem",
  "git": [
    {
      "ref": "gitlab",
      "name": "GitLab of the plant",
      "kind": "gitlab",
      "address": "https://gitlab.contoso.com",
      "token": { "file": "gitlab-token.txt" },
      "repositories": [
        { "path": "controls/conveyor", "push": true },
        { "path": "controls/archive" },
        { "path": "tools/*", "push": true }
      ]
    },
    {
      "ref": "scripts",
      "name": "Scripts",
      "kind": "generic",
      "address": "https://git.contoso.com:8443",
      "account": "nexgile",
      "token": { "file": "git-password.txt" },
      "repositories": [{ "path": "ops/scripts.git" }]
    }
  ]
}
```

| Line | What it says |
| --- | --- |
| `"ref"` | A short word for the server, with small letters, digits and `-`. Do not change it later: Nexgile would take it for another server. |
| `"name"` | What people see in Nexgile. |
| `"kind"` | `gitlab`, `bitbucket` or `generic`. |
| `"address"` | As people open it in the browser, with the path that your server may have, such as `https://git.contoso.com/gitlab`. |
| `"account"` | The user name that belongs to the token, where one is needed (step 1). |
| `"token"` | The token as text, as `{ "file": "name.txt" }` or as `{ "env": "NAME" }`. It is read each time it is needed, so a new one works without a restart. |
| `"repositories"` | What may be reached. `path` is `group/project` for a GitLab, `PROJECT/repository` for a Bitbucket, and the path after the address for another server. |
| `"push"` | `true` when it may be pushed to and merge requests may be made in it, and when Nexgile may comment there, as the automatic review does. Without this line it can only be read. |

`tools/*` stands for all repositories below a group of GitLab, or in a project of Bitbucket, also those that are made later. Another server cannot
say which repositories it has, so each one is named there.

**The address and the names of the repositories go to Nexgile**, unlike the addresses of documents: a workspace clones from the address that your
people know, and links lead there.

## 3. Look at it and start the relay again

```
nexgile-relay check
```

It says for each server whether it answers and takes the token, how many of the repositories in the file it has, and how many of them can be
pushed to. It names each line that it found nothing for, because of a mistake in the name or because the token does not reach it. Then
start the relay again:
`Restart-Service NexgileRelay` on Windows, `systemctl restart nexgile-relay` on Linux, `docker restart nexgile-relay` for the container.

## 4. Connect it in Nexgile

An Owner or Admin opens **Settings**, **Git**, **Connect through a relay**, and chooses the server. Nexgile reads the list of the repositories
through the relay and shows them. From then on they are chosen for a workspace or a project like any others.

**Connect through a relay** is not on the page? Then it is not turned on for your organisation yet. Ask Nexgile for it.

After a change of `"repositories"` and a restart of the relay, the list follows by itself within a few minutes. **Refresh list** does it at once.

## Let the Git server tell what happens

Without this step, Nexgile looks every 15 minutes whether somebody pushed to a default branch. With it, Nexgile knows at once, for every branch,
and it can check merge requests against the specs. Your Git server cannot call Nexgile, so it calls the relay, inside your network. This is the
only thing that makes the relay open a port, and only when its file says so:

```
{
  "webhooks": { "listen": ":8443", "certificate": "relay.crt", "key": "relay.key" },
  "git": [
    {
      "ref": "gitlab",
      "webhook": { "secret": { "file": "webhook-secret.txt" } }
    }
  ]
}
```

These lines are added to the ones from step 2. `certificate` and `key` are PEM files for the name under which your Git server calls the relay.
Think of a long random secret, for instance with `openssl rand -hex 32`. Then add the webhook in your Git server. Its address is
`https://relay.contoso.com:8443/webhooks/gitlab`, with the name of your relay's server, and with the `ref` at the end.

- **GitLab:** in the project or the group, open **Settings**, **Webhooks**. Enter the address and the secret as **Secret token**, and choose **Push
  events**, **Tag push events** and **Merge request events**, and **Comments** if Nexgile reviews your merge requests. GitLab calls no address of the local network until an administrator allows it: **Admin**,
  **Settings**, **Network**, **Outbound requests**.
- **Bitbucket Data Center:** the events are in [the guide for Bitbucket](/guides/connect-bitbucket-server#let-bitbucket-tell-nexgile-what-happens). The
  address and the secret are the ones from here.
- **Another Git server:** nothing is known of its webhooks, so it has none.

The relay checks the secret and passes on which branch, which commits and which merge request it was, and the number of a comment that asks Nexgile for
something. Names of people and the texts of commits and comments are not passed on with it.

## How fast it is

What is cloned goes through as a stream: the relay passes it on while it comes and keeps at most 8 MB of it in memory. Measured on
23 December 2026 with a repository of 1 GB and a real workspace: a clone through the relay took 40 to 45 seconds, and two at the same time took 63 seconds
together. The relay never had more than 170 MB of memory. All of it ran on one machine with four processors and no internet between, so in practice your way
to the internet decides: at 100 Mbit per second out, 1 GB takes about 90 seconds.

- **A push** can have up to 480 MB in one request. Git ends a longer one with `HTTP 413`: push fewer commits at a time. A firewall or a proxy on the way can have
  a lower limit of its own, and Git says the same then.
- **16 requests** of Git go through one relay at the same time. The next ones wait, and after 45 seconds Git says that the relay is busy.
- **Git LFS** is not passed on: files that are kept there stay a pointer in a workspace. SSH is not passed on either.

## When something goes wrong

- **The relay is away, or your network is cut:** the card of the connection and each repository say "The relay has not answered since" with the time. Git
  in a workspace says the same. Nothing has to be repaired: when the relay is back, the next try works.
- **A clone breaks off in the middle:** Git ends with an error that says so, and the next try starts it again. Nothing half is taken for whole.
- **A push breaks off:** whether the server took it is only known there. Git says that it failed. Fetch, and push again when it is missing.
- **The server refuses the token:** the card says so. Write a new one into the file from step 2.
- **What it does** is in the relay's log: the name of the server, how long it took and what failed. There are no names of repositories and no
  tokens in it. What did not work also has the number of the request (`order`). Nexgile's log has the same number, so send it along when you ask for
  help.
- **Run each relay once.** Two programs with the same key and the same file take each other's requests for lost. For two relays, pair each with a
  connection of its own.

## What the check does

The relay looks at each server when it starts and every five minutes, and `nexgile-relay check` does the same. It asks the server who the token
belongs to, reads the list of the repositories of `*`, and looks whether each repository that you named is there. It changes nothing.

## What Nexgile keeps, and for how long

- **The address of the server, the name that you gave it, and the list of the repositories** with their default branches, until the connection is removed.
- **No credential.** The token of the server and your passwords are never sent.
- **A request and its answer**, encrypted, while they are on their way, and for two minutes after that at most.
- **Of what a webhook sends**, only the branches, the ids of commits, and the number and state of a merge request, until it is processed, at most 7 days.
- **The repositories that a workspace has open**, on its own disk, until the workspace is deleted.
- Backups hold what was deleted for 35 days more.

Everybody in your organisation in Nexgile sees the list of the repositories, also people who cannot open them on your server. Whoever may use a
workspace can reach the repositories that it was made with, and no others of your server. It cannot approve a merge request there, neither with a request of its
own nor with a line `/approve` in a comment: for GitLab, [a text gives no orders](gitlab.md#a-text-gives-no-orders).

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One repository:** take it out of the file and start the relay again.
- **One server:** take it out of `"git"`, or revoke its token.
- **Everything:** stop the relay.

In Nexgile, an Owner or Admin can remove the connection under **Settings**, **Git**.

## For your firewall and your logs

- From the relay to your Git server: HTTPS, at the address in the file.
- From your Git server to the relay, only with webhooks: HTTPS, at the port that you chose under `"listen"`.
- From the internet: nothing. From the relay to the internet: HTTPS on port 443 to the address of Nexgile.
- The relay's own requests carry the `User-Agent` that starts with `Nexgile-Relay/`. Those that it passes on carry `git/` with its version when they come
  from Git, and `nexgile-platform` or `nexgile-runner` when they are of the service or of a workspace.
