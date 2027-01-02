# A person's access at a Git server

This page says what Nexgile keeps of a person's account at a Git server for commits and pull requests in their name (PRQ-6, #2320), who can use it,
and how it ends. It is for whoever reviews the code of it or answers a customer's question. The guide for the people who use it is in
[github-app.md](../cloud/github-app.md#whose-name-stands-on-commits). Their own key for signing commits is no access, and is described in [signed commits](../cloud/signed-commits.md#your-own-key).

## What an organisation chooses decides what is kept

An Owner or Admin chooses under Settings, Git whose name stands on what agents commit. Nobody else can, and the choice is in the audit log
(`git.settings_changed`).

| The choice | What is kept of a person |
| --- | --- |
| Our bot (the default) | Nothing |
| Our bot, the person beside it | Name, login and address, as the Git server shows them. The access that proved them is given back at once |
| The person | The same, and their access, encrypted |

Where the feature is switched off (`cloud.person_commits`) every organisation is as with our bot, whatever it chose before.

## Where the access is, and who can use it

- **In one column**, `person_git_accounts.tokens_encrypted`, encrypted with the organisation's key (AES-256-GCM, bound to the row). It is re-encrypted
  when that key is changed, and gone for good with the key.
- **In no answer.** The pages show name, login, address and whether the access works. The export of a person's data has the same, and the export of an
  organisation has none of it. No log line and no audit event has an access, a login or an address.
- **For one person and one organisation.** Somebody in two organisations that put their people's names on commits allows it twice, and ends it one by one.
- **Never more than both may.** The access is the person's own, so the Git server lets it do nothing that they may not. And it is used only for
  repositories that the organisation connected, and only for the few things below.
- **Short.** One request renews it while others wait, because a renewal works once.

| Git server | How a person signs in | What the access may do there | It ends after | Its renewal after |
| --- | --- | --- | --- | --- |
| GitHub | our App, with nothing to set up | what the App and the person both may | 8 hours | 6 months |
| GitLab, gitlab.com or a server of the customer | an [application](https://docs.gitlab.com/integration/oauth_provider/) | `api` and `write_repository`: GitLab has none smaller for merge requests | 2 hours | the next one |
| Azure DevOps Services | an application in [Microsoft Entra ID](https://learn.microsoft.com/en-us/azure/devops/integrate/get-started/authentication/entra-oauth) | `vso.code_write` | about an hour | 90 days without use |
| Bitbucket Cloud | an [OAuth consumer](https://support.atlassian.com/bitbucket-cloud/docs/use-oauth-on-bitbucket-cloud/) of the workspace | what the consumer has: `account`, `email`, `pullrequest:write` | 2 hours | 3 months without use |
| Bitbucket Data Center | an incoming [application link](https://confluence.atlassian.com/bitbucketserver0811/bitbucket-oauth-2-0-provider-api-1252006018.html) | `REPO_WRITE` | 2 hours | 3 months without use |

A renewal that ends within 14 days is asked for by a daily job, so that somebody who was away for months finds their account as they left it. It is a job of
each organisation by itself (`git.person_accounts.look_after`): an organisation whose own key is away, or whose server says nothing, holds up no other
one. One server of an organisation is asked for two minutes at most, for four people at a time; who is left has 13 more days.

## The applications at the other servers

At GitHub our App brings its sign-in. At each other server an Owner or Admin registers an application once and enters its id and secret under
Settings, Git (`GET`, `PUT` and `DELETE /api/v1/orgs/:orgId/git/sign-ins`, table `git_person_apps`).

- **The secret goes in and never comes out.** It is encrypted with the organisation's key, as an access is, and in no answer, log line or audit event.
- **It is tried before it is kept.** The platform asks the server about a code that nobody has. A server that knows the application refuses the code, and
  one that does not refuses the application. Twenty saves in an hour are the most for an organisation.
- **Another application unlinks everybody there**, because an access works only with the one that asked for it. A new secret of the same application changes
  nothing for them. Removing the application, or the last connection to that server, unlinks everybody too.
- **`git.sign_in_saved` and `git.sign_in_removed`** in the audit log say who did it, at which kind of server and host, and how many accounts were unlinked.
- **A server that only a relay of the customer reaches** has no sign-in from here: a browser cannot come back from there, and our requests go
  through the relay with the connection's own access. Our bot commits there, and nobody where the person's name is required.

## How a session uses it

A session never has the access. What runs in it could keep it, write it into a file or send it on, so it stays in the platform, and the session
asks the platform instead (`apps/platform-api/src/modules/git/person/`):

| What the session does | How it goes |
| --- | --- |
| Pushes commits | `git push` goes to `/api/v1/git-person/<repository>.git` of the platform with an access of ours, which opens that one repository for that one person for ten minutes. The platform adds the person's access and passes the push on as it comes |
| Opens a pull request | The runner sends title, text and branches, and the platform opens it |
| Fetches from GitHub | With the organisation's own access, as before |
| Fetches from another server | `git fetch` goes to `/api/v1/git-person/read/<repository>.git` of the platform, with an access of ours that only reads. The platform adds the connection's access, which could write |
| Anything else at the Git server | In the name of our bot, or not at all. Nothing approves, merges, comments or changes a setting as a person |

- **The main branch needs the right "Merge"** ([roles](../cloud/roles.md)). A push that names `main`, `master` or the default branch of the repository comes to the
  platform with the person's name on it, and is refused before the server hears of it when this person may not merge here. Who tried it stands in the audit log
  (`git.person_push`, `denied`, `right_missing`). With the right, the rules of the repository at its server decide, as for every push.
- **A push is a push and nothing else.** With an [option of a push](https://docs.gitlab.com/topics/git/commit/#push-options) GitLab opens a merge request, has it merged
  by itself as soon as its checks pass, or lets a secret through that it would have stopped. Such a push is refused before the server hears of it, and stands in the
  audit log (`denied`, `push_option`). The platform passes on the three that only leave out checks: `ci.skip`, `ci.no_pipeline` and `integrations.skip_ci`.
  The same holds for what our bot pushes where people do only what they may at the Git host ([repository rights](../cloud/repository-rights.md)).
- **Every request is checked again:** that the feature is on and the choice is still "the person", that this person is in the workspace (its owner, or
  connected in the last 24 hours, or asked for the cloud run that runs in it), that the repository is in it, and that the account is linked. During a long
  push that is looked at every 15 seconds, and the push is broken off when it is not so any more.
- **Never in another name.** Where the person's access does not do, nothing is done, and the answer says what helps: link the account (again), or be
  given the right to write at the Git server. It does not fall back to the bot.
- **The smaller of both rights.** The Git server decides what the person may push to. A person can often pass by the rules of a branch, though, and
  an agent shall not. A pull request is the way there. So nothing is pushed in a person's name to a branch
  - of GitHub that is [protected](https://docs.github.com/en/rest/branches/branches), or that has [rules](https://docs.github.com/en/rest/repos/rules)
    which this person can pass by,
  - of GitLab that is [protected](https://docs.gitlab.com/user/project/repository/branches/protected/), or a new one whose name fits such a rule,
  - of Azure DevOps with a [policy](https://learn.microsoft.com/en-us/rest/api/azure/devops/git/policy-configurations/get) that blocks,
  - of Bitbucket that is the main branch, the development or production branch of its branching model, or a release branch. Bitbucket tells only
    administrators which branches are restricted, and these are the ones that usually are.
- **Files in Git LFS** go through the platform too. They go up with the organisation's own access, once it is sure that the person may push. A Git server's answer about such a file can hold
  the access that it was asked with, so the person's is not used for it. The commit that names the file is pushed as the person.
- **Limits:** 2 GB for a push, [as at GitHub](https://docs.github.com/en/get-started/using-git/troubleshooting-the-2-gb-push-limit), 50 branches and tags in one,
  and 120 requests a minute for a person. A push signed with `git push --signed` is not passed on.

## In the workspace

The cloud runner decides for each session, each turn and each Git server whose name counts (`apps/cloud-runner/src/person-git/`), and prepares it
before the agent's first command. While the feature is off, or the organisation has our bot, none of this is made and every command has what it had before.

| Who works | Whose name |
| --- | --- |
| One known person wrote what the turn answers | The person's |
| A schedule, an event or a service token began it | Our bot's, always |
| Two people wrote into the same turn | Our bot's; nobody's where the person's is required |
| The person has no account linked, or is not in the workspace now | The same |
| The access of the person ended, or their organisation wants its own sign-in first | Nobody's, until the account is linked again |

- **A folder for each session** in the memory of the container (`/tmp/.nexgile-git/<name>`) has the session's Git settings and two sockets: one for the
  access that Git asks for, one for `gh`. The sandbox of the session shows this folder alone, read-only, and not the socket that all shared before.
  When the first folder is made, that socket is made anew, so a command that began earlier has nothing more of it. The runner's own
  Git (the clones, the refreshes) has a second socket beside it, `git-credentials.sock.own`, which no command's sandbox shows and
  which stays: a clone that is under way goes on.
- **`git commit`** gets the person's name and address as settings of the command, which count more than those of the checkout. A hook refuses a commit
  that would have our bot's name where only the person's may stand.
- **`git push`** goes to the platform's address (`pushInsteadOf`), and the access for it is asked for at that moment. **`git fetch`** goes to the Git server as
  before, with an access of our App that only reads. At another server the platform passes it on.
- **`gh`** gets no access at all, only the address of its socket. The runner sends on what it asks with an access of our App that cannot write to a
  repository. It asks the platform to open a pull request, and refuses every other way to open one. A merge has our App's own access, under the same
  approval as before.
- **At the other servers** the connection's access can write, so a session does not get it either. `git remote get-url origin` shows the
  platform's address there, and a request to the server's own address is refused with the one to use. **Create PR** is the way to a pull request.
- **The terminal** of a session is of the person who opened it, until somebody else types into it. **Create PR** and the Changes panel act for the person
  who pressed the button.
- **After a turn** its person counts for two minutes more, for what the turn started. A session that rests does nothing in anybody's name.
- **The choice of the organisation holds in every session at once**, as soon as the runner heard it. It asks when a message, a shell or **Create PR** begins, so what was just saved holds for
  them; in a turn that runs already it holds within 30 seconds. While the platform does not
  answer, the choice that it said last holds, also after a restart of the runner (`person-git-choice.json` in its config folder, which names nobody). Where the
  person's name is required, nothing is committed for somebody about whom the platform could not be asked.
- **What waits for an account** says so to the agent, and the chat shows the person a card that leads to their Git accounts. The runner looks every 15 seconds
  whether the account is there, for an hour, and the chat then goes on by itself. When the Git server itself refuses a push, Git hears it from the platform;
  the runner looks at the account three seconds after a push began and when its turn ends, so the card is there then as well.
- **A workspace that was already running when the platform got this feature** has the runner of before, which knows nothing of it. Its commits stay our
  bot's, also where the person's name is required, until the workspace starts again. So switch the feature on for an organisation once its workspaces
  have started anew.
- **When the answer about a new pull request is lost**, nobody knows whether it was opened. The agent hears that, and to look for one of the branch first.

### A schedule, an event and a service token

No person is in front of these, so their commits and pull requests are our bot's, also where the person's name is required:

- **A run of an automation or of a project's schedule** works for nobody from its first turn. **Run now** starts the same run as the schedule would, so it
  is our bot's too. Once somebody writes into the chat, the turns that answer them work for them.
- **Something outside of the app** that a person sent themselves, such as a message from a chat program where their account is known, works for them. What came
  with a service token is read with the rights of the person whom the token works for, and still no commit gets their name.
- **Words from outside in a chat that somebody works in** are not that person's. A turn that has both works for several people.
- **A helper of an agent** works for whom its agent works.

### The card of a pull request

The card of a thread's pull request says whose name it has: "In the name of Eddie Editor", or of our bot with the reason or with the person beside it. The runner knows it from opening it, so it says nothing of a pull request that somebody opened at the Git server.

Each message begins with what the organisation chose by then. While a turn runs an answer about names is used for 30 seconds, so there a new choice counts at the latest half a minute later. Whether something may be
pushed or opened is asked each time.

Where nobody can sign in at a server yet, it is as for a person without a linked account: our bot does the work there with the connection's own access,
or nobody where the person's name is required.

## How it begins

1. The person presses **Link** under Account, Git accounts. The address they are sent to has a random state of 32 bytes, of which only the SHA-256 is
   kept, with the person, for 15 minutes. PKCE (S256) ties the code that comes back to it. Bitbucket Cloud has no PKCE; the code is of use only with the
   application's secret, which never leaves the platform.
2. They sign in at the Git server and allow it. The way back works once, and only for the person who began.
3. The code is exchanged, and the server says whose access it is. An account that somebody else in the organisation linked is refused, and so is one
   that may do nothing there or has no confirmed address.

## How it ends

| What happens | What is deleted | When |
| --- | --- | --- |
| The person unlinks the account | the row | at once |
| They leave the organisation, or are removed from it or disabled | the row, with the membership | in the same transaction |
| The organisation chooses our bot | every row, and the list of the last commits | in the same transaction |
| It chooses our bot with the person beside it | every access; the names stay | in the same transaction |
| The organisation is deleted | every row | with its deletion job |
| Another application is entered for the server, or it is removed, or the last connection to the server is | every row at that server | in the same transaction |
| The Git server does not take the access any more | the access; the person is asked to link again | at the next use |

Each use reads the row again, so nothing that was deleted is used once more. The Git server is told as well, so that the access is of no use to anybody
who has a copy. When it does not answer, the access is deleted here all the same, and ends there by itself. Azure DevOps and Bitbucket have no way to end
a single access: it is deleted here, and ends there within an hour or two.

If the service stops in the moment after a server renewed an access and before the new one is stored, the old one works no more and nobody has the
new one. The person is then asked to link their account again.

## The last commits, with the name on each

Under the choice, Owners and Admins see the last commits of their agents: the chat, the commit with a link to the Git server, whose name stands on it, and for
our bot why it is ours (`GET /api/v1/orgs/:orgId/git/commits`, table `agent_commits`). It shows whether the choice does what they wanted.

- **The runner tells of a commit** (`session.committed`, `apps/cloud-runner/src/person-git/commits.ts`) when it is on a remote branch: after the turn that made
  it, or after a later push. It reads the places where HEAD of the chat's checkout was during the turn, and takes the commits whose author is a person that the turn
  worked for, or our bot. One that was made under another name in the workspace is not in the list. Until a commit is pushed it waits in the runner's config folder,
  for a week at most, and a restart leaves it there.
- **A workspace can speak for itself only.** The repository has to be one of the workspace, and a person is named only while they may open it. What runs in a
  workspace could still push a commit that names somebody else, as with every Git client: the Git server's own list of who pushed (or
  opened the pull request) is the proof, and this list is an overview.
- **What a chat is called** is shown to whoever may open its workspace. Others read "A chat in" and the workspace's name.
- **It is kept** for 90 days, and the newest 1,000 of an organisation. With our bot nothing is kept: the list goes with the choice. The export of a person's data has the
  commits that name them.

## What is written down

`user.git_account_linked`, `user.git_account_unlinked` (with the reason) and `user.git_account_ended`, each with the kind of server and nothing else of the
account. `git.person_push` and `git.person_pull_request` say who did it from which workspace in which repository, with the number of branches or of the pull
request, and never a name, a title or an access. `git.bot_push` says the same of a push in our bot's name where the organisation lets people do only what they may
at the Git server, with the people whose right was asked; a refused one is there too. An organisation finds them all in its own audit log.
