# Connect GitLab Issues to Nexgile Specs

This page is for the person who looks after your GitLab. A colleague asked you to let Nexgile Specs read the issues of some of
your projects. You make a token that may only read, for the projects you choose, and send it to your colleague. It takes about 10
minutes. You do not need an account at Nexgile.

It belongs to you. You choose its projects, and you can take it back at any time.

It works with **GitLab.com** and with a **GitLab of your own**, when it can be reached from the internet with HTTPS. In Nexgile
an issue, a task, an incident and an epic of GitLab are all called a **ticket**.

Your repositories are connected in another place and with other rights: see [Connect GitLab to Nexgile](/guides/connect-gitlab).

## What it may do

| Permission | Where you give it | Why it is needed |
| --- | --- | --- |
| `read_api` | The scope of the token | Reads the projects, their issues with comments, and the names of types, statuses and fields. |
| `Reporter` | The role of the token, or of its account, in the project or in the group above it | It sees the issues of the project, confidential ones too. |

Nexgile asks for nothing else. The scope `read_api` also reads repositories, because GitLab has no smaller one: Nexgile does not
ask for them. When the token can do more than read, Nexgile shows a warning that names what is too much. When changes are to go to
GitLab later, that needs [a second one](#a-second-one-that-may-write), and this one stays as it is.

## Make the token

**For a whole group**, which we suggest. It belongs to no person, so it keeps working when somebody leaves. Only an Owner of the
group can make one, and on GitLab.com the group needs Premium or Ultimate.

1. Open the group, then **Settings**, **Access tokens**, and select **Add new token**.
2. Name it `Nexgile Specs`, and choose the day it ends. GitLab allows at most one year, unless your administrator set another
   time. The connection stops on that day, and Nexgile tells your colleague 30 days before, when they enter the day.
3. Choose the role **Reporter** and the scope **read_api**, and nothing else.
4. Select **Create group access token**, and copy it: GitLab shows it once.

It reads the issues of every project in the group, and its epics.

**For one project**, do the same under **Settings**, **Access tokens** of the project. It sees no epics of the group above it, so
your colleague does not see which epic an issue belongs to.

**With an account of its own**, where neither is possible. Make the account a member of the projects, or of their group, with the
role **Reporter**. Sign in as this account, and make a personal access token with the scope **read_api**.

GitLab describes this in
[Group access tokens](https://docs.gitlab.com/user/group/settings/group_access_tokens/).

## Confidential issues

With the role Reporter the token sees confidential issues, and copies them like the others. When some people in Nexgile may not
read them, give it the role **Guest** in the project: then it sees no confidential issue, and Nexgile does not know that there are
any. Internal notes are not copied, unless your colleague chooses them.

## A webhook, when your colleague asks for one

Nexgile asks your GitLab every few minutes what changed. With a webhook, GitLab tells it at once. It is not needed: nothing is lost
without it. Your colleague sends you an address and a secret, the way your company sends passwords. You need the role Maintainer in
the project.

1. In the project, open **Settings**, **Webhooks**, and select **Add new webhook**.
2. Enter the **URL**, and the secret under **Secret token**.
3. Under **Trigger**, choose **Work item events**, **Confidential work items events**, **Comments** and
   **Confidential comments**. In an older GitLab the first two are called **Issues events** and **Confidential issues events**. Take
   **Push events** away.
4. Leave **Enable SSL verification** on, and select **Add webhook**.
5. Change an issue: your colleague's page then says that a message came.

GitLab sends the whole issue with a message. Nexgile takes only its number, and then reads the issue as always. A message without
the secret is refused. An epic belongs to the group and not to the project, so a change of an epic comes a few minutes later.

## Send your colleague three things

1. The address of your GitLab, such as `https://gitlab.com`.
2. The token and the day it ends. Send it the way your company sends passwords, not in an email or a chat.
3. The paths of the projects, such as `contoso/shop`.

Your colleague enters them in Nexgile under **Settings, Connections**. Nexgile tries them at once and says what does not work,
for example that it has no access to one of the projects.

## A second one that may write

Only when your colleague asks for one. With it, a change that is made in Nexgile gets to the issue: its status, who it is assigned
to, the title, the description, the priority, the due date or the labels, as your colleague chose, and new issues are made. The
first one stays as it is and goes on reading.

Make it like the first one, with these differences:

1. **A name that says what it is**, such as `Nexgile Specs (writes)`. Everybody in GitLab sees the changes under this name.
2. **Its rights**, only in the projects that your colleague names:

   | Right | What for |
   | --- | --- |
   | `api` | The scope of the token, instead of **read_api**: it changes and makes issues, and says in a comment when it puts a field right that somebody changed there |
   | **Reporter** | The least role in the project. When epics are made too, it needs this role in the group |

   With the role Reporter it cannot change code, although the scope would allow it.

It sends at most one change at a time for a project. **To stop it**, revoke its token; reading goes on. Your colleague can also press
**Stop** at any time.

## What the check does

When a connection is made, and each time somebody presses **Check now**, Nexgile

- signs in and reads which scopes the token has,
- reads the name of each chosen project and counts its issues, or reads the list of the projects when none was named.

Nothing is changed for this.

## What Nexgile keeps, and for how long

- **The token.** Encrypted with a key of your organisation. The app never shows it again, also not to your colleague; the service
  uses it only to sign in. It is deleted when the connection is removed.
- **The address of your GitLab and the paths of the chosen projects**, until the connection is removed.
- **Copies of the issues of the projects that your colleagues choose, and of the epics above them**: the title, the description,
  the type, the status, labels, the milestone, the iteration, the weight, dates, links to other issues, the names of the person
  who made it and of the one it is assigned to, and the fields that your colleagues pick. Logged time is not copied.
- **Comments of these issues**: the text, the name of who wrote it and the dates. Your colleagues can turn them off.
- The copies stay until somebody deletes them or removes the connection with its copies.
- Backups hold what was deleted for 35 days more.

An issue in whose text something looks like a password or a key is copied without its text, and such a comment is not copied.

**Who can read the copies:** everybody who may read the Nexgile project they were copied to. Who may open the project in GitLab is
not taken over. So choose only projects whose issues all of these people may read, or
[keep confidential ones out](#confidential-issues).

- **The second one**, when your colleague gave one that may write, in the same way. It is used only to change issues, and is
  deleted when your colleague deletes it or removes the connection.

Nexgile writes to your GitLab only with this second one, and only after your colleague pressed **Start**. Without it Nexgile
changes no issue.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One project:** take the account out of the project, or revoke the token of this project.
- **All projects:** revoke the token, or remove the account.

In Nexgile, an Owner or Admin can pause the connection or remove it. When they remove it, Nexgile asks whether the copies stay
or are deleted too.

## For your firewall and your logs

- Nexgile calls `gitlab.com`, or only the address of your own GitLab, below `/api/`. All calls use HTTPS.
- With a webhook, GitLab calls the address of Nexgile that your colleague sent you, with HTTPS.
- It reads a project once completely, 50 issues or fewer in a call, one call after the other, and later only what changed: every
  hour, or every 5 minutes while your colleagues keep work items and tickets in step. When GitLab answers that it is asked too
  often, Nexgile waits as long as it is told.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
