# Connect GitHub Issues to Nexgile Specs

This page is for the person who looks after your GitHub. A colleague asked you to let Nexgile Specs read the issues of some of
your repositories. You make a token that may only read issues, for the repositories you choose, and send it to your colleague.
It takes about 10 minutes. You do not need an account at Nexgile.

It belongs to you. You choose its repositories, and you can take it back at any time.

It works with **GitHub.com**, with a GitHub of your company's own in the cloud, whose address ends in `.ghe.com`, and with
**GitHub Enterprise Server**, when it can be reached from the internet with HTTPS. In Nexgile an issue is called a **ticket**.

Your code is connected in another place and with other rights: with the Nexgile app for GitHub, under **Settings, Git**. This
token sees no code.

## What it may do

| Permission | Where you give it | Why it is needed |
| --- | --- | --- |
| `Metadata: Read-only` | GitHub gives it to every token by itself | Finds the repositories and their names. |
| `Issues: Read-only` | **Permissions**, **Repositories** of the token | Reads the issues with their comments, and the names of types, statuses and fields. |
| `Repository access` | **Only select repositories** of the token | The token reads the issues of these repositories and of no other private one. |

Nexgile asks for nothing else. When the token can do more than read, Nexgile shows a warning that names what is too much. When
changes are to go to GitHub later, that needs [a second one](#a-second-one-that-may-write), and this one stays as it is.

## Make the token

A token belongs to a person, and it stops when the person leaves. So use an account of its own, and make it a member of your
organisation. It needs to read the repositories, and no more.

1. Sign in to GitHub as this account. Open **Settings**, **Developer settings**, **Personal access tokens**,
   **Fine-grained tokens**, and select **Generate new token**.
2. Name it `Nexgile Specs`, and choose the day it ends. The connection stops on that day, and Nexgile tells your colleague 30
   days before, when they enter the day.
3. Under **Resource owner**, choose your organisation. When it is not in the list, the organisation does not allow such tokens
   yet: one of its owners allows them in the organisation's **Settings**, **Personal access tokens**.
4. Under **Repository access**, choose **Only select repositories**, and select them.
5. Under **Permissions**, add **Issues** for the repositories, with the access **Read-only**. Leave everything else as it is.
6. Select **Generate token**, and copy it: GitHub shows it once.
7. Your organisation may want to approve each token. Until one of its owners did, the token sees nothing that is private. They
   find it in the organisation's **Settings**, **Personal access tokens**, **Pending requests**.

GitHub describes this in
[Managing your personal access tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens).

**An older token** (classic) works too, but none of its scopes only reads issues: for private repositories it needs `repo`, which
reads and changes the code as well. Nexgile then says that this is too much. When your organisation uses single sign-on, let the
older token in with **Configure SSO** beside it.

## A webhook, when your colleague asks for one

Nexgile asks GitHub every few minutes what changed. With a webhook, GitHub tells it at once. It is not needed: nothing is lost
without it. Your colleague sends you an address and a secret, the way your company sends passwords. You need the role Admin in
the repository.

1. In the repository, open **Settings**, **Webhooks**, and select **Add webhook**.
2. Enter the **Payload URL**, and as **Content type** choose `application/json`.
3. Enter the **Secret**.
4. Choose **Let me select individual events**: **Issues**, **Issue comments** and **Sub issues**. Take **Pushes** away.
5. Select **Add webhook**.
6. Change an issue: your colleague's page then says that a message came.

GitHub sends the whole issue with a message. Nexgile takes only its number, and then reads the issue as always. A message that is
not signed with the secret is refused.

## Send your colleague three things

1. The address of your organisation, such as `https://github.com/contoso`.
2. The token and the day it ends. Send it the way your company sends passwords, not in an email or a chat.
3. The names of the repositories you chose.

Your colleague enters them in Nexgile under **Settings, Connections**. Nexgile tries them at once and says what does not work,
for example that it has no access to one of the repositories.

## A second one that may write

Only when your colleague asks for one. With it, a change that is made in Nexgile gets to the issue: its status, who it is assigned
to, the title, the description, the priority, a date or the labels, as your colleague chose, and new issues are made. The first
one stays as it is and goes on reading.

Make it like the first one, with these differences:

1. **Another account**, with a name that says what it is. Everybody in GitHub sees the changes under its name.
2. **Its rights**, only for the repositories that your colleague names:

   | Right | What for |
   | --- | --- |
   | `Issues: Read and write` | The permission of the token, instead of **Read-only**: it changes and makes issues, and says in a comment when it puts a field right that somebody changed there |
   | **Triage** | The least role of the account in the repository. With less, GitHub leaves out labels, people and types without a word |

   It needs no right on code, and it must not administer the repository.

It sends at most one change at a time for a repository. **To stop it**, delete its token, or take it out of the repository;
reading goes on. Your colleague can also press **Stop** at any time.

## What the check does

When a connection is made, and each time somebody presses **Check now**, Nexgile

- signs in and reads the list of the repositories that the token sees,
- reads the name of each chosen repository and counts its issues,
- reads which scopes an older token has,
- asks GitHub for a new issue without a title, which GitHub always refuses, to find out from the answer whether the token could
  write. No issue is made.

## What Nexgile keeps, and for how long

- **The token.** Encrypted with a key of your organisation. The app never shows it again, also not to your colleague; the service
  uses it only to sign in. It is deleted when the connection is removed.
- **The address of the organisation and the names of the chosen repositories**, until the connection is removed.
- **Copies of the issues of the repositories that your colleagues choose**: the title, the description, the type, the status,
  labels, the milestone, dates, links to other issues, the names of the person who made it and of the one it is assigned to, the
  changes of its state, and the fields that your colleagues pick. Pull requests are not copied.
- **Comments of these issues**: the text, the name of who wrote it and the dates. Your colleagues can turn them off.
- The copies stay until somebody deletes them or removes the connection with its copies.
- Backups hold what was deleted for 35 days more.

An issue in whose text something looks like a password or a key is copied without its text, and such a comment is not copied.

**Who can read the copies:** everybody who may read the Nexgile project they were copied to. Who may open the repository in
GitHub is not taken over. So choose only repositories whose issues all of these people may read.

- **The second one**, when your colleague gave one that may write, in the same way. It is used only to change issues, and is
  deleted when your colleague deletes it or removes the connection.

Nexgile writes to your GitHub only with this second one, and only after your colleague pressed **Start**. Without it Nexgile
changes no issue.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One repository:** take it out of the token's repositories.
- **All repositories:** delete the token. An owner of the organisation can revoke it too, in the organisation's **Settings**,
  **Personal access tokens**, **Active tokens**.

In Nexgile, an Owner or Admin can pause the connection or remove it. When they remove it, Nexgile asks whether the copies stay
or are deleted too.

## For your firewall and your logs

- Nexgile calls `api.github.com`, or the same name of your company's own GitHub in the cloud. With GitHub Enterprise Server it
  calls only your own address, below `/api/`. All calls use HTTPS.
- With a webhook, GitHub calls the address of Nexgile that your colleague sent you, with HTTPS.
- It reads a repository once completely, 50 issues or fewer in a call, one call after the other, and later only what changed:
  every hour, or every 5 minutes while your colleagues keep work items and tickets in step. When GitHub answers that it is asked
  too often, Nexgile waits as long as it is told.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
