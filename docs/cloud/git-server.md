# Connect another Git server to Nexgile

This page is for the person who runs a Git server that is not GitHub, GitLab, Bitbucket or Azure DevOps: Gitea, Forgejo, or any
other server that has Git over HTTPS with a user name and a token. It takes about 5 minutes.

For the others there is a better way: [GitLab](/guides/connect-gitlab), [Bitbucket](/guides/connect-bitbucket),
[Bitbucket Data Center](/guides/connect-bitbucket-server) and [Azure DevOps](/guides/connect-azure-devops) list their repositories
themselves, and more of Nexgile works with them.

## What works, and what does not

- A workspace opens the repositories: the agent and the people in it clone, pull, commit and push over HTTPS.
- Specs cannot read this code: links to code are not checked, and there are no exports, imports or drift checks. Every such server
  has another interface for it, or none. Nexgile then says so.
- Nexgile does not notice pushes, and it opens no pull request: open it on your server.

## What you need

- A user on your server for Nexgile, and a token or a password of this user. Give the user only the repositories that Nexgile may
  see: to read them, and to write to them when workspaces are to push.
- An Owner or Admin of your organisation in Nexgile.
- Nexgile must reach the server with HTTPS, with a certificate that browsers trust without a setting of their own. Nexgile's cloud
  calls no address that is only in your own network. Such a server is connected [through a relay](/guides/connect-git-relay). That
  guide then takes the place of this one.

## Connect it in Nexgile

An Owner or Admin opens **Settings**, **Git**, **Connect another Git server** and enters

- the **Repositories**: the HTTPS address that each one is cloned from, one on a line, such as
  `https://git.contoso.com/tools/label.git`. All of them are on the same server, and there are 50 at most. More can be added
  afterwards,
- the **User name** of the user from above,
- the **Token or password**.

Nexgile asks for the branches of each repository at once. When one cannot be read, nothing is connected and Nexgile names it.
Nexgile also asks whether the user may push to each one. Those that it may only read say **Read only** in the list.

## Add and take out repositories

Such a server cannot tell Nexgile which repositories it has. An Owner or Admin adds more with **Add repositories** at the
connection, and takes one out with **Take out** in its row. Workspaces that have a repository lose it when it is taken out. On your
server nothing changes.

## What the check does

When a connection is made, when repositories are added, when its token is replaced, and once a day, Nexgile asks for the branches of
each repository as `git clone` does. Nothing is written. Nexgile says what is missing:

| What Nexgile says | What to do |
| --- | --- |
| The server refused the user name or the token | Compare both, and check that the user may read the repository |
| The server has no repository at this address | Compare the address. Some servers say this also when the user may not see it |
| No Git repository answers at this address | Copy the HTTPS address from the page of the repository, where it says how to clone it |
| The address is connected already | Choose **Replace sign-in** at the connection that is there, or leave the repository out |
| This address leads into a private network | Connect the server [through a relay](/guides/connect-git-relay) |
| The server sends Nexgile on to another address | Enter the address at which your browser arrives |
| The server did not answer | Nexgile cannot reach the server: look at the firewall and at the server's certificate |

## When the token changes

Nexgile does not know when it ends, because Git does not tell it. Once a day Nexgile tries it, and the Owners and Admins in Nexgile
get a message when it no longer works. To replace it, choose **Replace sign-in** under **Settings**, **Git**. The old one stays in
use until the new one can read every repository of the connection.

## What Nexgile keeps, and for how long

- **The user name and the token.** Encrypted with a key of your organisation, the token is never shown again; the service uses it only
  to sign in. Both are deleted when the connection is removed.
- **The list of the repositories**: their addresses, and the default branch.
- **The repositories that a workspace has open**, on its own disk, until the workspace is deleted.
- Backups hold what was deleted for 35 days more.

Everybody in your organisation in Nexgile sees the list of the repositories.

## How to stop it

Take the token back on your server, or turn the user off. Nexgile and its workspaces can then read nothing more. This does not need
Nexgile. An Owner or Admin can remove the connection in Nexgile under **Settings**, **Git**. That deletes the token there.

## For your firewall and your logs

- The Nexgile service, and the workspaces that have a repository of your server, call it with HTTPS at the address of each repository.
  Nothing on your server calls Nexgile.
- The requests of the service carry the `User-Agent` `nexgile-platform`. Those of a workspace carry `git/` with its version.
