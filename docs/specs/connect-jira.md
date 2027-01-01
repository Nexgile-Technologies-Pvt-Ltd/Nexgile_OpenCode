# Connect Jira to Nexgile Specs

This page is for the person who runs your Jira. A colleague asked you to let Nexgile Specs read the tickets of some of your
projects. You make one account that may only read the projects you choose, and send your colleague its token. It takes about
10 minutes. You do not need an account at Nexgile.

The account belongs to you. You choose its projects, and you can take the token back at any time.

Do the steps for **Jira Cloud** when your address ends in `.atlassian.net`, and the ones for **Jira Data Center** when you
run Jira yourself.

## What the account may do

In every chosen project the account gets one permission, and in no other project any:

| Permission | Where you give it | Why it is needed |
| --- | --- | --- |
| `Browse projects` | Jira Cloud, in each project you choose | It lets the account see this project and read its tickets. It cannot change, add or delete anything. |
| `Browse Projects` | Jira Data Center, in each project you choose | The same for a Jira that you run yourself. |

### What the token of Jira Cloud may do

A token of Jira Cloud also says which kinds of calls it is good for. These are all that Nexgile needs, and each only reads:

| Permission | Where you give it | Why it is needed |
| --- | --- | --- |
| `read:jira-work` | Jira Cloud, as a scope of the token | Reads the projects, their tickets, and the names of ticket types, statuses and fields. |
| `read:jira-user` | Jira Cloud, as a scope of the token | Reads the names of people, so that a mention in a ticket reads as a name. |

Nexgile asks for nothing else. Please do not add scopes that start with `write:` or `manage:`. When the account can do more
than read, Nexgile shows a warning that names what is too much. When changes are to go to Jira later, that needs
[a second account](#a-second-account-that-may-write), and this one stays as it is.

## Jira Cloud

You need to be an administrator of your organisation at Atlassian.

1. Open [Atlassian Administration](https://admin.atlassian.com), then **Directory**, **Service accounts**, and select
   **Create a service account**. Name it `Nexgile Specs` and give it the role to use Jira. A service account belongs to no
   person, so it keeps working when somebody leaves.
2. In Jira, open each project you choose: **Project settings**, **Access** or **People**, **Add people**. Add the service
   account with a role that may only look at tickets. In a project that your team manages, this role is called **Viewer**.
   In the other projects, choose a role that has **Browse projects** in the project's permission scheme and nothing that
   changes tickets.
3. Go back to the service account and select **Create credentials**, **API token**. Give it a name and the day it ends, at
   most one year ahead.
4. Choose the two scopes of the table above. They cannot be changed later: a token with other scopes is a new token.
5. Select **Create** and copy the token. Atlassian shows it once.

Atlassian describes this in
[Manage API tokens for service accounts](https://support.atlassian.com/user-management/docs/manage-api-tokens-for-service-accounts/).

A project whose permission scheme gives **Browse projects** to everybody who can sign in is seen by this account too. To
read only some projects, your colleague can also name them in Nexgile. Nexgile then reads no other.

## Jira Data Center

You need to be a Jira administrator. Personal access tokens exist from version 8.14 on.

1. Make a user `nexgile-specs` that may use Jira. Put it in no group that opens more than you want.
2. In each project you choose, open **Project settings**, **Users and roles**, and add this user to a role that has
   **Browse Projects** in the project's permission scheme and nothing that changes tickets.
3. Sign in as this user. Select the picture at the top right, then **Profile**, **Personal Access Tokens**,
   **Create token**. Give it a name and the number of days until it ends.
4. Copy the token. Jira shows it once.

A token of Data Center has no scopes: it may do whatever its user may. That is why the user must only read.

When Nexgile is to reach your Jira over the internet, it needs HTTPS and a certificate that browsers trust. When only your own
network reaches it, Nexgile cannot call its address, and refuses it. Then run [a relay in your network](/guides/connect-relay#a-jira-in-your-network):
a small program that calls out and passes on only what you allow. The token stays with it, and you send your colleague none.

Atlassian describes the tokens in
[Using personal access tokens](https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html).

## A webhook, when your colleague asks for one

Nexgile asks your Jira every few minutes what changed. With a webhook, Jira tells it at once. It is not needed: nothing is lost
without it. Your colleague sends you an address and a secret, the way your company sends passwords. You need to be a Jira
administrator.

1. In Jira, open **Settings** (in Data Center: **Administration**), **System**, and under **Advanced** **WebHooks**. Select
   **Create a WebHook**.
2. Enter a name such as `Nexgile Specs`, the **URL**, and the **Secret**.
3. Under the events for issues, enter the **JQL** filter that your colleague sent, such as `project = "SHOP"`, and choose
   **created**, **updated** and **deleted**. Do the same under the events for comments, when your colleague wants comments to
   be read (as it is at the start). Choose no other events, and leave **Exclude body** off.
4. Save it. Change a ticket: your colleague's page then says that a message came.

Jira sends the ticket, or the comment, with each message. Nexgile takes only the ticket's number from it, and then reads the ticket with the account as
always. A message whose signature is not made with the secret is refused. When your Jira Data Center has no field for a
secret, its webhooks cannot be used: Atlassian describes the field from version 11 on. To stop it, delete the webhook in Jira.

**Letting Nexgile make it, in Jira Cloud.** For that the account needs the global permission **Administer Jira**, and its token
the scope `manage:jira-configuration`. Both are much more than reading needs, and Nexgile warns about them. We suggest to make
the webhook by hand.

## Send your colleague three things

1. The address of your Jira, such as `https://contoso.atlassian.net` or `https://jira.contoso.com`.
2. The token and the day it ends. Send it the way your company sends passwords, not in an email or a chat.
3. The keys of the projects you opened, such as `SHOP`. The key is the part of a ticket's name before its number.

Your colleague enters them in Nexgile under **Settings, Connections**. Nexgile tries them at once and says what does not
work, for example that it has no access to one of the projects.

## A second account that may write

Only when your colleague asks for one. With it, a change that is made in Nexgile gets to the ticket: its status, the assignee,
the title, the description, the priority, the due date or the labels, as your colleague chose. The first account stays as it is
and goes on reading.

Make it like the first one, with these differences:

1. **A name that says what it is**, such as `Nexgile Specs (writes)`. Everybody in Jira sees the changes under this name.
2. **Its rights**, only in the projects that your colleague names, and in each through a role whose permission scheme gives:

   | Right | What for |
   | --- | --- |
   | **Browse projects** | Without it Jira does not show the account the project |
   | **Edit issues** | Title, description, priority and labels |
   | **Transition issues** | The status |
   | **Assign issues** | The assignee |
   | **Schedule issues** | The due date |
   | **Add comments** | It says in a comment when it puts a field right that somebody changed in Jira |
   | **Create issues** | Only when tickets are to be made of work items |

   It needs no right to delete, and it must not administer the project. When an agent works in the tickets (Settings,
   **Automations**) give the role **Edit own comments** too: its comment changes while it works.
3. **The token of Jira Cloud** gets two scopes: `read:jira-work` and `write:jira-work`. For an agent
   in the tickets it gets `read:jira-user` too, by which Nexgile learns which account tickets are assigned to. A token of
   Data Center has no scopes.

Your workflow counts for this account too: a step that it does not allow is not done, and your colleague reads why. If a rule
sends a mail for each change, consider leaving out this account.

Nexgile asks Jira for these rights before it stores the token, and names each one that is missing. It sends at most one
change at a time for a project and waits as long as Jira tells it. **To stop it**, revoke this token or take the account out of
the project; reading goes on. Your colleague can also press **Stop** at any time.

## What the check does

When a connection is made, and each time somebody presses **Check now**, Nexgile

- signs in with the token and reads the name of its own account,
- reads the name of each chosen project, or asks whether there is any when none was named,
- with Jira Cloud, makes one small call for each scope, so that it can name one that is missing, and asks to make a ticket
  without a project, which Jira never does, to find out from the answer whether the token could write. No ticket is made.
  You may see this request in your logs,
- with Jira Data Center, asks Jira which permissions the account has in each chosen project, or in any project when none was
  named. An account that may also change tickets is said to your colleague before the token is stored.

## What Nexgile keeps, and for how long

- **The token.** Encrypted with a key of your organisation. The app never shows it again, also not to your colleague;
  the service uses it only to sign in. It is deleted when the connection is removed.
- **The address, and the names and keys of the chosen projects**, until the connection is removed.
- **Copies of the tickets of the projects that your colleagues choose**: the title, the description, the type, the status,
  the priority, labels, components, versions, dates, links to other tickets, the names of the person who reported it and of
  the one it is assigned to, the changes of its status, and the fields of your own that your colleagues pick. Logged work
  is not copied.
- **Comments of these tickets**: the text, the name of who wrote it and the dates. Comments that Jira shows only to a group, a
  role or a service team are **not copied**, unless an administrator of your colleague's organisation in Nexgile turns that on;
  the page there says then that everybody in the project reads them. Nexgile keeps how many there are. To be sure, give the
  account no part in those groups: what it cannot see, nobody can turn on. Your colleagues can also turn all comments off.
- **Attached files**: the name, the type, the size, who attached it and when. The file itself is fetched only when one of your
  colleagues, or the agent for them, needs it, and is then one of their knowledge files.
- The copies stay until somebody deletes them or removes the connection with its copies.
- Backups hold what was deleted for 35 days more.

A ticket in whose text something looks like a password or a key is copied without its text, and such a comment is not copied.

**Who can read the copies:** everybody who may read the Nexgile project they were copied to. Who may open a ticket in Jira is
not taken over, and neither are its security levels. So choose only projects whose tickets all of these people may read,
and give the account no security level that is meant for few.

- **The second token**, when your colleague gave one that may write, in the same way. It is used only to change tickets, and is
  deleted when your colleague deletes it or removes the connection.

Nexgile writes to your Jira only with this second token, and only after your colleague pressed **Start**. Without it Nexgile
changes nothing there.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One project:** take the account out of the project.
- **All projects:** revoke the token, or switch the account off. With Jira Cloud a revoked token can still work for up to 10
  minutes.

In Nexgile, an Owner or Admin can pause the connection or remove it. When they remove it, Nexgile asks whether the copies
stay or are deleted too.

## For your firewall and your logs

- With Jira Cloud, Nexgile calls your `.atlassian.net` address and `api.atlassian.com`. With Data Center it calls only your
  own address. All calls use HTTPS.
- With a webhook, your Jira calls the address of Nexgile that your colleague sent you, with HTTPS.
- It reads a project once completely, 100 tickets or fewer in a call, one call after the other, and later only what changed:
  every hour, or every 5 minutes while your colleagues keep work items and tickets in step. When your Jira answers that it is
  asked too often, Nexgile waits as long as it is told.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
