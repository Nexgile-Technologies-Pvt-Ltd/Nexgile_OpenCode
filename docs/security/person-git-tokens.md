# A person's access at a Git server

This page says what Nexgile keeps of a person's account at a Git server for commits and pull requests in their name (PRQ-6, #2320), who can use it,
and how it ends. It is for whoever reviews the code of it or answers a customer's question. The guide for the people who use it is in
[github-app.md](../cloud/github-app.md#whose-name-stands-on-commits).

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
- **Never more than both may.** At GitHub it is an access of our App for the person, so it reaches only what the App and the person both reach.
- **Short.** GitHub ends it after 8 hours, and its renewal after 6 months. One request renews it while others wait, because a renewal works once.

## How a session uses it

A session never has the access. What runs in it could keep it, write it into a file or send it on, so it stays in the platform, and the session
asks the platform instead (`apps/platform-api/src/modules/git/person/`):

| What the session does | How it goes |
| --- | --- |
| Pushes commits | `git push` goes to `/api/v1/git-person/<repository>.git` of the platform with an access of ours, which opens that one repository for that one person for ten minutes. The platform adds the person's access and passes the push on as it comes |
| Opens a pull request | The runner sends title, text and branches, and the platform opens it |
| Fetches | With the organisation's own access, as before |
| Anything else at the Git server | In the name of our bot, or not at all. Nothing approves, merges, comments or changes a setting as a person |

- **Every request is checked again:** that the feature is on and the choice is still "the person", that this person is in the workspace (its owner, or
  connected in the last 24 hours, or asked for the cloud run that runs in it), that the repository is in it, and that the account is linked. During a long
  push that is looked at every 15 seconds, and the push is broken off when it is not so any more.
- **Never in another name.** Where the person's access does not do, nothing is done, and the answer says what helps: link the account (again), or be
  given the right to write at the Git server. It does not fall back to the bot.
- **The smaller of both rights.** The Git server decides what the person may push to. A person can often pass by the rules of a branch, though, and
  an agent shall not: nothing is pushed in a person's name to a branch that is
  [protected](https://docs.github.com/en/rest/branches/branches), or that has [rules](https://docs.github.com/en/rest/repos/rules) which this person can pass by. A
  pull request is the way there.
- **Files in Git LFS** go up with the organisation's own access, once it is sure that the person may push. A Git server's answer about such a file can hold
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

- **A folder for each session** beside the runner's credential socket (`/run/nexgile/git/<name>`) has the session's Git settings and two sockets: one for the
  access that Git asks for, one for `gh`. The sandbox of the session shows this folder alone, read-only, and not the socket that all shared before.
  When the first folder is made, that socket is made anew, so a command that began earlier has nothing more of it.
- **`git commit`** gets the person's name and address as settings of the command, which count more than those of the checkout. A hook refuses a commit
  that would have our bot's name where only the person's may stand.
- **`git push`** goes to the platform's address (`pushInsteadOf`), and the access for it is asked for at that moment. **`git fetch`** goes to the Git server as
  before, with an access of our App that only reads.
- **`gh`** gets no access at all, only the address of its socket. The runner sends on what it asks with an access of our App that cannot write to a
  repository. It asks the platform to open a pull request, and refuses every other way to open one. A merge has our App's own access, under the same
  approval as before.
- **The terminal** of a session is of the person who opened it, until somebody else types into it. **Create PR** and the Changes panel act for the person
  who pressed the button.
- **After a turn** its person counts for two minutes more, for what the turn started. A session that rests does nothing in anybody's name.
- **What waits for an account** says so to the agent, and the chat shows the person a card that leads to their Git accounts. The runner looks every 15 seconds
  whether the account is there, for an hour, and the chat then goes on by itself.

An answer about names is used for 30 seconds, so a new choice of the organisation counts at the latest half a minute later. Whether something may be
pushed or opened is asked each time.

GitHub is the only server where people can sign in so far. At the others our bot does the work with the connection's own access, as before.

## How it begins

1. The person presses **Link** under Account, Git accounts. The address they are sent to has a random state of 32 bytes, of which only the SHA-256 is
   kept, with the person, for 15 minutes. PKCE (S256) ties the code that comes back to it.
2. They sign in at the Git server and allow it. The way back works once, and only for the person who began.
3. The code is exchanged, and the server says whose access it is. An account that somebody else in the organisation linked is refused.

## How it ends

| What happens | What is deleted | When |
| --- | --- | --- |
| The person unlinks the account | the row | at once |
| They leave the organisation, or are removed from it or disabled | the row, with the membership | in the same transaction |
| The organisation chooses our bot | every row | in the same transaction |
| It chooses our bot with the person beside it | every access; the names stay | in the same transaction |
| The organisation is deleted | every row | with its deletion job |
| The Git server does not take the access any more | the access; the person is asked to link again | at the next use |

Each use reads the row again, so nothing that was deleted is used once more. The Git server is told as well, so that the access is of no use to anybody
who has a copy. When it does not answer, the access is deleted here all the same, and ends there by itself.

If the service stops in the moment after a server renewed an access and before the new one is stored, the old one works no more and nobody has the
new one. The person is then asked to link their account again.

## What is written down

`user.git_account_linked`, `user.git_account_unlinked` (with the reason) and `user.git_account_ended`, each with the kind of server and nothing else of the
account. `git.person_push` and `git.person_pull_request` say who did it from which workspace in which repository, with the number of branches or of the pull
request, and never a name, a title or an access. An organisation finds them all in its own audit log.
