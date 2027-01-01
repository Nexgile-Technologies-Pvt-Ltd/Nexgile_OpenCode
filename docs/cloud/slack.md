# Connect Slack to Cowork

People mention the bot below a message in Slack, and it repairs what the message describes, asks when something is not clear, and
brings a pull request. This page is for the person who connects Slack. It takes about 10 minutes, and you do it once. You need to be
allowed to install apps in your workspace of Slack, and to be an Owner or Admin in Nexgile.

**How far this was tried:** everything ran against a made-up Slack that answers and refuses as the documents of Slack say. A real workspace has not
been tried yet.

You make one app in your own workspace, from a file that Nexgile writes for you. The app belongs to you alone, and you can take it
away at any time.

**Before you agree:** the bot reads only the messages in which somebody names it, what is written below them, and what people write to
it alone. It never reads the rest of a channel. It works with the rights that each person has in Nexgile, and it never merges.

## What the app may do

Slack shows this list too when you install the app. Each right has its reason, and the app asks for no other one.

| Right in Slack | Why it is needed |
| --- | --- |
| `app_mentions:read` | Hears a message that names the bot. |
| `channels:history` | Reads the messages above a task in the same thread of a public channel, and what is written below it. In a channel that a task listens to also new messages, for the words of that task. It keeps nothing of others. |
| `groups:history` | The same in private channels to which somebody invited the bot. |
| `im:history` | Hears what people write to the bot in its own chat with them. |
| `channels:read` | Knows the names of the public channels in which the bot is, for the settings, and whether another company reads them. For a [question for a number](chat-programs.md#ask-for-a-number) also who is in the channel: this is asked each time, and not kept. |
| `groups:read` | The same for private channels to which somebody invited the bot. Only administrators see these names here. |
| `chat:write` | Writes the answers, and changes them while the work goes on. |
| `commands` | The command `/nexgile`, and "Work on this" in the menu of a message. |
| `files:read` | Reads pictures and files that belong to a task. |
| `im:write` | Writes to somebody alone, such as the link with which they connect their account. |
| `reactions:read` | Sees the emoji with which somebody marks a message, in a channel that a task listens to. |
| `users:read` | Knows the names of people, and who is a guest or belongs to another company. |

Slack sends the bot every message of a channel to which you invited it, because it has no smaller right for that. What belongs to no
task is thrown away: it is neither kept nor written to a log. A task that listens to a channel (on its page, under **When …**) looks for its words in
each message there, and keeps only those that start it, as text of its run.

An app that you made before these tasks came lacks the right `reactions:read` and the event `reaction_added`. Everything else works without
them; the page says what is missing, and [what to do](#when-something-is-wrong) is one minute at Slack.

## Step 1: make the app

1. In Nexgile, open **Settings, Chat programs, Connect a program**, and choose **Slack**.
2. Leave **Slack sends its events here** chosen. For a company that lets nothing in from outside, read
   [the other way](#when-nothing-may-come-in-from-outside) first.
3. Press **Make the app in Slack**. Slack opens with the file filled in. If it asks you to sign in first and forgets the file, press
   **Download the file**, choose **From a manifest** at Slack and paste it there.
4. Choose your workspace, compare the list with the table above, and press **Create**.

Slack checks at once whether it reaches your Nexgile. "Your request URL didn't respond" means that it does not: see
[When something is wrong](#when-something-is-wrong).

## Step 2: connect it

1. In the app at Slack, open **Basic Information**. Under **App Credentials** stand three values.
2. Copy **Client ID**, **Client Secret** and **Signing Secret** into the form in Nexgile. They are kept encrypted with your
   organisation's own key, and nobody sees them again.
3. Press **Install in Slack**. Slack asks whether the app may come in. Choose **Allow**, and you are back in Nexgile.

This has to happen within ten minutes and with the same account. If your workspace asks for an approval of apps, a Workspace Owner
gives it first. Then press **Install in Slack** once more.

## Step 3: invite it

Write `/invite @nexgile` in a channel. A minute later at most the channel stands under **Settings, Chat programs**. There you choose
its repository, who may start work, and whether it shows reports, code and cost.

Then tell people that they can write to the bot. Each person connects their own account once, with a link that the bot sends them.

## When nothing may come in from outside

Slack can work without an address of yours: the platform opens a line to Slack itself (Slack calls this Socket Mode), and everything
goes over it. Nothing has to be opened in your firewall. Going out, it needs `slack.com`, `*.slack.com` and `files.slack.com` on port 443.

1. In the form, choose **This platform opens the line itself**, and make the app as in step 1.
2. In the app at Slack, press **Install to Workspace** under **Install App**. Copy the **Bot User OAuth Token**. It begins with `xoxb-`.
3. Under **Basic Information, App-Level Tokens**, press **Generate Token and Scopes**, add `connections:write`, and copy the token. It
   begins with `xapp-`.
4. Enter both in the form, and press **Connect**.

The first way is the better one where both are possible: with the second one a message can take longer when a line has just ended.

## What is kept

| What | How long |
| --- | --- |
| The login of the app, encrypted with your organisation's key | Until you remove it |
| The number and name of your workspace, and of the channels in which the bot is | Until you remove it |
| Accounts that wrote to the bot, by number and name, and whose they are | Until you remove it. A link ends with the membership too |
| What somebody wrote to the bot | Until its thread has it, at most 2 days. It then belongs to the thread in Cowork |
| What the bot wrote | At most 30 days here. In Slack it stays as your workspace keeps it |

Nothing that is written in Slack goes into a log or into the audit log. Connecting, changing, linking and approving do, without the words.

**A channel that another company reads too** (Slack Connect) shows only how a thread stands and its link, whatever you choose for it,
and only people of your own organisation can start work there.

## Several workspaces, and Enterprise Grid

Each workspace is connected by itself, with an app of its own. With Enterprise Grid, choose **one workspace** when Slack asks where to
install the app. An installation for the whole company is refused, because its login would work in places that nobody chose here.

## End it

- **For a while:** press **Pause** on its card. What works goes on. Nothing new begins.
- **For good, here:** press **Remove**. The login, the channels and the links go at once. Threads that work go on in the app.
- **At Slack:** open the app, **Basic Information, Delete App**, or remove it from the workspace. Nexgile notices this by itself within
  minutes, says so on the page, and keeps the channels and the links, so that you can connect it again.

## When something is wrong

| What you see | What to do |
| --- | --- |
| "Your request URL didn't respond" at Slack | Slack does not reach your Nexgile over the internet. Open the way for `/api/v1/webhooks/chat/` below its address, or choose the other way. Then press **Retry** under **Event Subscriptions** |
| **The app lacks a right in Slack** | The page names each one. In the app at Slack, add it under **OAuth & Permissions, Bot Token Scopes**, for `reactions:read` also `reaction_added` under **Event Subscriptions, Subscribe to bot events**, press **Reinstall**, then **Check again** in Nexgile |
| **Login not taken** | Somebody removed the app, or its token was taken back. Press **Connect again** |
| "Socket Mode is switched off" | In the app at Slack, open **Socket Mode** and switch it on |
| "This app has token rotation switched on" | Slack cannot switch this off again. Delete the app and make a new one from the file |
| "This workspace is connected already" | One app for each workspace is enough. Find its card on the page |
| The bot is silent in a channel | Is it invited? Is it paused? Press **What went wrong last** on its card |
