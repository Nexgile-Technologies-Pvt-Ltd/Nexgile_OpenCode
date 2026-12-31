# Connect Linear to Nexgile Specs

This page is for an admin of your Linear workspace. A colleague asked you to let Nexgile Specs read the issues of some of your
teams. You make an app in your own workspace that may only read, and send its two values to your colleague. It takes about 5
minutes. You do not need an account at Nexgile.

The app belongs to your workspace and to nobody else. You choose its teams, and you can take it back at any time.

It works with **linear.app** and every plan of it. In Nexgile an issue is called a **ticket**.

## What it may do

| Permission | Where you give it | Why it is needed |
| --- | --- | --- |
| `read` | Nexgile asks for this scope, and for no other, each time the app signs in | Reads the teams, their issues with comments, and the names of statuses, labels and people. |
| `Team access` | The page of the app in Linear | The app reads the issues of these teams and of no other. At first these are all public teams. A private team is seen only when you add the app to it. |

Nexgile asks for nothing else. When changes are to go to Linear later, or an agent is to work in the tickets, your colleague asks
you [for more](#when-changes-go-to-linear).

## Make the app

1. In Linear, open **Settings**, **Administration**, **API**, and make a new **OAuth application**. You need the role Admin.
2. Name it `Nexgile`. Everybody in your workspace sees this name on what the app does later. A picture helps people to know it.
3. Linear also asks for the developer and for a callback URL. Enter your company, and the address of your Nexgile: nobody is ever
   sent there, because the app signs in by itself.
4. Turn on **Client credentials tokens**. Without it the app cannot sign in by itself, and Nexgile says so.
5. Do not make the app public, so that no other workspace can use it.
6. Save it, and copy the **Client ID** and the **Client secret**.
7. The app sees every public team of the workspace. To change that, open the app under **Settings**, **Applications**, after it was
   connected, and choose its teams.

Linear describes this in [OAuth 2.0 authentication](https://linear.app/developers/oauth-2-0-authentication).

**A person's API key** works too, where you do not want an app. The person makes it under **Settings**, **Account**, **Security &
access**, with the permission **Read** only, and can limit it to some teams. It stops when the person leaves, and an agent in the
tickets would write under the person's name. So Nexgile recommends the app.

## A webhook, when your colleague asks for one

Nexgile asks Linear every few minutes what changed. With a webhook, Linear tells it at once. For tickets that only are read it is
not needed: nothing is lost without it. An agent that is asked in a ticket needs it. Your colleague sends you an address.

1. In Linear, open **Settings**, **Administration**, **API**, and select **New webhook**.
2. Enter the **URL**.
3. Choose the **team** that your colleague names, and the events **Issues** and **Comments**.
4. Save it. Its page shows a **signing secret**. Send this to your colleague the way your company sends passwords.
5. Your colleague enters it in Nexgile. From then on every message is checked with it. Change an issue: your colleague's page then
   says that a message came.

Linear sends the whole issue with a message. Nexgile takes only its number, and then reads the issue as always. A message that is
not signed with the secret is refused, and so is one that is older than a minute.

Linear lets only a person with the role Admin make webhooks, never an app. When the connection uses the API key of an admin with the
permissions **Read** and **Admin**, Nexgile can make the webhook itself.

## Send your colleague three things

1. The **Client ID** and the **Client secret**. Send them the way your company sends passwords, not in an email or a chat.
2. The keys of the teams, such as `ENG`.
3. Whether the app sees them already.

Your colleague enters them in Nexgile under **Settings, Connections**. Nexgile tries them at once and says what does not work, for
example that it has no access to one of the teams. The address of your workspace is not needed: the app belongs to one.

## When changes go to Linear

Only when your colleague asks for it. With it, a change that is made in Nexgile gets to the issue: its status, who it is assigned
to, the title, the description, the priority, the due date or the labels, as your colleague chose, and new issues are made. An
agent can also take issues that somebody delegates to it, and answer there.

**The same app can do it.** You change nothing in Linear, and your colleague enters its Client ID and Client secret once more, under
**Start**. From then on Nexgile asks for these rights:

| Right | What for |
| --- | --- |
| `write` | The scope that changes and makes issues, and writes comments. For an API key it is the permission **Write** |
| `Team access` | The app or the person sees the team |

For an agent in the tickets it also asks for `app:assignable` and `app:mentionable`: people can then delegate an issue to the app
and mention it. An API key cannot have these two.

You can also make a second app, when reading and writing are to have different names in Linear.

It sends at most one change at a time for a team. **To stop it**, your colleague presses **Stop**; or make a new client secret for
the app, which also stops the reading until your colleague has the new one.

## What the check does

When a connection is made, and each time somebody presses **Check now**, Nexgile

- signs in and reads which workspace the app or the key belongs to,
- reads the name of each chosen team, or the list of the teams when none was named,
- with an API key, asks Linear for a new issue in a team that does not exist, which Linear always refuses, to find out from the
  answer whether the key could write. No issue is made.

## What Nexgile keeps, and for how long

- **The client secret or the API key.** Encrypted with a key of your organisation. The app never shows it again, also not to your
  colleague; the service uses it only to sign in. It is deleted when the connection is removed. The same is true of the signing
  secret of a webhook.
- **The address of your workspace, the Client ID and the keys of the chosen teams**, until the connection is removed.
- **Copies of the issues of the teams that your colleagues choose**: the title, the description, the status, labels, the cycle, the
  project, the estimate, dates, links to other issues, the names of the person who made it and of the one it is assigned to, and the
  changes of its status. Files and attachments are not copied.
- **Comments of these issues**: the text, the name of who wrote it and the dates. Your colleagues can turn them off.
- The copies stay until somebody deletes them or removes the connection with its copies.
- Backups hold what was deleted for 35 days more.

An issue in whose text something looks like a password or a key is copied without its text, and such a comment is not copied.

**Who can read the copies:** everybody who may read the Nexgile project they were copied to. Who may open the team in Linear is not
taken over. So choose only teams whose issues all of these people may read, and think twice about a private one.

Nexgile writes to your Linear only after your colleague pressed **Start**. Without it Nexgile changes no issue.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One team:** take the team away from the app on its page in Linear.
- **All teams:** remove the app from the workspace, turn off **Client credentials tokens**, or delete the API key.

In Nexgile, an Owner or Admin can pause the connection or remove it. When they remove it, Nexgile asks whether the copies stay
or are deleted too.

## For your firewall and your logs

- Nexgile calls `api.linear.app` with HTTPS, and nothing else at Linear.
- With a webhook, Linear calls the address of Nexgile that your colleague sent you, with HTTPS.
- It reads a team once completely, one call after the other, and later only what changed: every hour, or every 5 minutes while your
  colleagues keep work items and tickets in step. When Linear answers that it is asked too often, Nexgile waits as long as it is told.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
