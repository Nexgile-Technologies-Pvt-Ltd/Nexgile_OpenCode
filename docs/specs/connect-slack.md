# Connect Slack to Nexgile Specs

This page is for the person who looks after Slack in your company. A colleague asked you to let people save a thread from Slack
in Nexgile Specs, because decisions are often made there. You make one app in your own workspace from a text that is ready, and
send your colleague a token and a secret. It takes about 10 minutes. You do not need an account at Nexgile.

The app belongs to your workspace. You choose the channels it is in, and you can take it away at any time.

**Before you agree:** the app reads nothing by itself. A person chooses **Save to Specs** in the menu of a message, and picks a
project. Only the thread of this message is read then, and only in a channel that has the app. Direct messages and group
messages are never read.

## What the app may do

| Permission | Where you give it | Why it is needed |
| --- | --- | --- |
| `commands` | In the text of step 1 | It shows **Save to Specs** in the menu of a message. |
| `channels:history` | In the text of step 1 | It reads a thread in a public channel, after somebody sent it in, and again with each sync. |
| `groups:history` | In the text of step 1 | The same in a private channel. |
| `users:read` | In the text of step 1 | It reads the names of the people who wrote, which become initials in the copy, and who is a guest. |
| `users:read.email` | In the text of step 1 | It reads the email address of the person who saves a thread, and of the people in the channel, so that Nexgile finds the same people. |
| `Agents & apps` | In Slack, in the details of each channel you choose | The app reads only in channels that it was added to, public ones too. |

Two more tell Nexgile who can open the thread in Slack, so that nobody else can open its copy:

| Right for permissions | Where you give it | Why it is needed |
| --- | --- | --- |
| `channels:read` | In the text of step 1 | It reads whether a channel is public, and who is in it. |
| `groups:read` | In the text of step 1 | It reads who is in a private channel. |

Nexgile asks for nothing else. The app writes no messages and cannot change anything. When its token can do more, Nexgile
shows a warning that names what is too much.

## Before you start

- You need to be allowed to install apps in your workspace. If your workspace asks for approval of apps, a Workspace Owner
  gives it.
- Your colleague sends you **the text for the app**. They find it in Nexgile under **Settings, Connections**, when they connect
  something new and choose **Slack**. It has the address of your Nexgile in it, so please do not take it from this page.
- Make the app yourself, in the workspace where people will use it. Slack lets an app that somebody else gives out read only one
  thread a minute, and an app of your own read some 50.

## Step 1: make the app

1. Open [Slack's list of your apps](https://api.slack.com/apps?new_app=1) and choose to make an app **from a manifest**.
2. Choose your workspace.
3. Paste the text that your colleague sent you in place of the example, on the tab for JSON.
4. Compare the summary with the tables above, and create the app.

The text looks like this. Only the address behind `request_url` is another one:

```
{
  "display_information": {
    "name": "Nexgile Specs",
    "description": "Saves a thread as a file in a Specs project, when somebody asks for it."
  },
  "features": {
    "bot_user": {
      "display_name": "Nexgile Specs",
      "always_online": false
    },
    "shortcuts": [
      {
        "name": "Save to Specs",
        "type": "message",
        "callback_id": "save_to_specs",
        "description": "Save this thread in a Specs project"
      }
    ]
  },
  "oauth_config": {
    "scopes": {
      "bot": [
        "commands",
        "channels:history",
        "groups:history",
        "users:read",
        "users:read.email",
        "channels:read",
        "groups:read"
      ]
    }
  },
  "settings": {
    "interactivity": {
      "is_enabled": true,
      "request_url": "https://specs.contoso.com/api/v1/webhooks/slack"
    },
    "org_deploy_enabled": false,
    "socket_mode_enabled": false,
    "token_rotation_enabled": false
  }
}
```

Leave token rotation off. With it the token would end after 12 hours, and Slack does not let you turn it off again.

## Step 2: install it

In the settings of the app, open **Install App** and install it to your workspace. Slack shows once more what the app may do.

## Step 3: send your colleague the token and the secret

| What | Where it is in the settings of the app |
| --- | --- |
| **Bot User OAuth Token** | Under **Install App**. It starts with `xoxb-`. |
| **Signing Secret** | Under **Basic Information**. It has 32 letters and digits. |

Send both the way your company sends passwords, not in an email or a chat. Please do not send a token that starts with `xoxp-`.
It is the token of one person, and Nexgile refuses it.

Your colleague enters both in Nexgile under **Settings, Connections**, and Nexgile tries the token at once.

## Step 4: add the app to channels

The app can read a thread only in a channel that has it. In each channel you choose, select the name of the channel at the top,
open the tab **Agents & apps**, and add the app. Writing `/invite` with the name of the app in the channel does the same. People
in a channel can do this themselves.

In a channel without the app, **Save to Specs** says so and saves nothing.

## What people do then

1. In the menu of a message, choose **Save to Specs**. If it is not in the list at once, look among the shortcuts of the
   message.
2. Pick a project. Only those where this person may add files are listed, and the next time the last one is chosen already.
3. The whole thread becomes one file in the project within about a minute.

The person needs an account in Nexgile with the same email address as in Slack, and so does a guest of your workspace. A person of
another company in a shared channel cannot save anything.

## What your colleague may come back with

| Nexgile says | What to do |
| --- | --- |
| Slack refused this token. | The app was removed or its token was replaced. Copy the token in step 3 again. |
| This is no token of an app's bot. | Send the token that starts with `xoxb-`. |
| A right is missing: … | Open **App Manifest** in the settings of the app, paste the newest text from Nexgile, save it, and install the app again. |
| This token belongs to another Slack workspace. | Each workspace has a connection of its own. |
| A rule of your Slack workspace keeps the app out. | Allow the app in the administration of your workspace. |

When people see an error of Slack after they chose **Save to Specs**, the signing secret is the first thing to compare. Nexgile
answers nothing that is not signed with it, and writes to the audit log of your organisation that such a message came.

## What the check does

When a connection is made, and each time somebody presses **Check now**, Nexgile asks Slack one question: of which workspace and
which app the token is. The answer also names the rights of the token. No channel, no message and no person is read.

## What Nexgile keeps, and for how long

- **The token and the signing secret.** Encrypted with a key of your organisation. The app never shows them again, also not to
  your colleague. They are deleted when the connection is removed.
- **The name and the address of your workspace.**
- **Of each saved thread:** one file with its messages in order. It has the name of the channel, the time of each message, and a
  link back. People are named by their initials, also where a message mentions them. Files in a message are named and not
  copied. Of a thread with more than 1,000 messages the first 1,000 are copied.
- **Who saved the thread, and when.**
- **Who can read it:** the email addresses of the people in the channel, only to compare them with those in Nexgile.

Nexgile reads each saved thread again about once an hour. **A message that is changed or deleted in Slack is changed or gone in
the copy then,** and no earlier version of the file is kept. The copy goes completely when:

- the thread is deleted in Slack,
- the app is taken out of the channel, or
- somebody deletes the file in Nexgile. It does not come back unless somebody saves the thread again.

Words that somebody quoted from the thread in a requirement stay in the requirement. Backups hold what was deleted for 35 days
more.

**Who can read the copies:** people who can read the project in Nexgile and who are in the channel. Of a public channel these
are all members of your workspace, and guests only when they are in the channel themselves. People of another company in a
shared channel cannot read a copy. When somebody leaves a private channel, they cannot open its threads in Nexgile any more, within about an hour. If
the two rights for permissions are missing, nobody can open the copies, and Nexgile says so.

The file says that it is a conversation. The AI agent in Nexgile treats it as one: it names its date, and where a document says
something else it goes by the document.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One channel:** remove the app from it. The copies of its threads go with the next sync.
- **The whole app:** delete it, or remove it from the workspace, in the settings of the app. Nothing is read after that. The
  copies stay until your colleague removes the connection.

In Nexgile, an Owner or Admin can pause the connection or remove it. When they remove it, Nexgile asks whether the copies stay
or are deleted too. While it is paused, nothing is read, and **Save to Specs** tells people so.

To replace the token or the signing secret, make a new one in the settings of the app. Your colleague enters both under
**Replace sign-in**.

## For your firewall and your logs

- Nexgile calls `slack.com`, always over HTTPS. It needs no other address of Slack.
- Slack calls Nexgile at the address behind `request_url`. Nexgile answers only what is signed with the signing secret of your
  app and not older than five minutes.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
