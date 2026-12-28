# Connect Microsoft Teams to Nexgile Specs

This page is for the person who looks after Microsoft Teams in your company. A colleague asked you to let people save a thread from a
channel in Nexgile Specs, because decisions are often made there. You make one bot in your own tenant, upload a small app that is
ready, and add it to the teams you choose. It takes about 30 minutes. You do not need an account at Nexgile.

The bot and the app belong to you. You choose the teams they are in, and you can take them away at any time.

**Before you agree:** the app reads nothing by itself. A person chooses **Save to Specs** in the menu of a message in a channel, and
picks a project. Only the thread of this message is read then, and only in a team that has the app. This app never reads chats and meetings. For the
transcripts of meetings that people choose there is another app, with a guide of its own, **Connect the meetings of Microsoft Teams**.

## What the app may do

| Permission | Where you give it | Why it is needed |
| --- | --- | --- |
| `ChannelMessage.Read.Group` | In each team, when its owner adds the app | It reads a thread in a channel, after somebody sent it in, and again with each sync. |
| `ChannelMember.Read.Group` | In each team, when its owner adds the app | It reads who is in the channel, with names and email addresses. So Nexgile finds the same people, shows names as initials, and lets nobody else open the copy. |
| `ChannelSettings.Read.Group` | In each team, when its owner adds the app | It reads the name of the channel, which stands in the copy. |
| `Apps` | In Teams, in the list of apps of each team, and of each private or shared channel | The app reads only where it was added. |

Microsoft calls these permissions **resource-specific consent**. They hold only for the team that gave them, so you give the app
nothing for your whole tenant, and there is no permission to add in Microsoft Entra. When the app has one there all the same, Nexgile
shows a warning that names it. The app writes no messages and cannot change anything.

## Before you start

- To make the app registration you need to be allowed to register applications in Microsoft Entra.
- To make the bot you need an Azure subscription in the same tenant, and the right to add a resource to it. The bot is only an entry
  in a list there: no program runs in your subscription.
- To upload the app you need to be a Teams Administrator.
- Your colleague sends you two things. They find both in Nexgile under **Settings, Connections**, when they connect something new and
  choose **Microsoft Teams**: the **messaging endpoint of the bot**, which you need in step 2, and **the app**, a file that you need in
  step 4. The app has the ID of step 1 in it, so they can download it only after you told them that ID.
- Your tenant is one of Microsoft's worldwide cloud. Nexgile cannot be connected to the clouds for governments, or to the one in
  China.

## Step 1: make the app registration

1. Open the [Microsoft Entra admin center](https://entra.microsoft.com) and go to **Entra ID**, **App registrations**,
   **New registration**.
2. Give it a name that says what it is for, such as `Nexgile Specs for Teams`. Please make a new one, also when Nexgile has an app for
   SharePoint already.
3. Under **Supported account types**, choose the one for a single tenant, yours. Leave the redirect address empty.
4. Select **Register**. On the page **Overview**, copy the **Application (client) ID** and the **Directory (tenant) ID**.
5. Open **Certificates & secrets**. The app proves who it is with one of these:
   **a certificate**, of which you upload the public part (`.cer` or `.pem`), with an RSA key, or **a client secret**, of which you copy
   the **Value** and not the **Secret ID**. A certificate is safer, because its private key is never sent to Microsoft.
6. Note the day it ends. Nexgile shows this day to your colleague, and the connection stops on it.

A new app often has `User.Read` under **API permissions**. Nexgile does not use it, so you can remove it.

## Step 2: make the bot

1. Open the [Azure portal](https://portal.azure.com), select **Create a resource**, search for `bot`, and choose **Azure Bot**.
2. Under **Microsoft App ID**, choose the type **Single Tenant** and **Use existing app registration**, and enter the two IDs of
   step 1.
3. Create it and open it.
4. Under **Configuration**, enter the **Messaging endpoint** that your colleague sent you. It ends in `/api/v1/webhooks/teams`.
5. Under **Channels**, choose **Microsoft Teams**, agree to the terms, and choose the commercial cloud. Leave calling off.

## Step 3: send your colleague what they enter

| What | Where it comes from |
| --- | --- |
| **Tenant** | The directory (tenant) ID of step 1 |
| **Application ID** | The application (client) ID of step 1 |
| **The secret, or the certificate with its private key** | Step 1. The key is text without a password. |
| **The day it ends** | Step 1 |

Send the secret or the key the way your company sends passwords, not in an email or a chat. Your colleague enters all of it in
Nexgile under **Settings, Connections**, and Nexgile signs in with it at once. From the same page they download the app and send
it to you.

## Step 4: upload the app

1. Open the [Teams admin center](https://admin.teams.microsoft.com) and go to **Teams apps**, **Manage apps**.
2. Select **Upload new app**, or **Actions** and then **Upload new app**, and choose the file `nexgile-specs-teams.zip`.
3. Open the app in the list. It must be allowed for the people who will use it, as your company does it for other apps.

It can take a few hours until people find the app in Teams.

The file is a zip with two pictures and one text, `manifest.json`. You can open it and compare. Only the ID of step 1 and the
address of your Nexgile are other ones:

```
{
  "$schema": "https://developer.microsoft.com/json-schemas/teams/v1.25/MicrosoftTeams.schema.json",
  "manifestVersion": "1.25",
  "version": "1.0.0",
  "id": "7c1d5f0e-1234-4a5b-8c6d-0123456789ab",
  "developer": {
    "name": "Nexgile",
    "websiteUrl": "https://specs.contoso.com",
    "privacyUrl": "https://specs.contoso.com/legal/privacy",
    "termsOfUseUrl": "https://specs.contoso.com/legal/terms"
  },
  "name": {
    "short": "Nexgile Specs",
    "full": "Nexgile Specs"
  },
  "description": {
    "short": "Saves a thread as a file in a Specs project, when somebody asks for it.",
    "full": "Choose Save to Specs on a message in a channel and pick a project. The whole thread becomes a file there, with a link back. Nothing is read before somebody asks for it, and nothing is written in Teams."
  },
  "icons": {
    "color": "color.png",
    "outline": "outline.png"
  },
  "accentColor": "#FFFFFF",
  "bots": [
    {
      "botId": "7c1d5f0e-1234-4a5b-8c6d-0123456789ab",
      "scopes": [
        "team"
      ]
    }
  ],
  "composeExtensions": [
    {
      "botId": "7c1d5f0e-1234-4a5b-8c6d-0123456789ab",
      "commands": [
        {
          "id": "saveToSpecs",
          "type": "action",
          "title": "Save to Specs",
          "description": "Save this thread in a Specs project",
          "context": [
            "message"
          ],
          "fetchTask": true
        }
      ]
    }
  ],
  "supportsChannelFeatures": "tier1",
  "webApplicationInfo": {
    "id": "7c1d5f0e-1234-4a5b-8c6d-0123456789ab"
  },
  "authorization": {
    "permissions": {
      "resourceSpecific": [
        {
          "name": "ChannelMessage.Read.Group",
          "type": "Application"
        },
        {
          "name": "ChannelMember.Read.Group",
          "type": "Application"
        },
        {
          "name": "ChannelSettings.Read.Group",
          "type": "Application"
        }
      ]
    }
  }
}
```

When Teams does not take the app, or its owner cannot add it to a team, look whether your tenant lets the owners of teams agree to
such permissions. This is so unless somebody changed it
([Microsoft's page on it](https://learn.microsoft.com/en-us/microsoftteams/preapproval-rsc-permissions)).

## Step 5: add the app to teams

**In each team you choose,** an owner of the team opens **Apps** in Teams, finds **Nexgile Specs** among the apps built for your
company, adds it to the team, and agrees to the three permissions. They hold for all standard channels of the team.

**In a private or a shared channel** the app has to be added once more: open **More options** beside the name of the channel, then
**Manage channel**, the tab **Apps**, and add it there.

In a channel without the app, **Save to Specs** says so and saves nothing.

## What people do then

1. In a channel, open **More options** of a message and choose **Save to Specs**. If it is not in the list at once, look under
   **More actions**.
2. Pick a project. Only those where this person may add files are listed, and the next time the last one is chosen already.
3. The whole thread, the first message and its replies, becomes one file in the project within about a minute.

The person needs an account in Nexgile with the same email address as in Teams. A person of another company in a shared channel cannot
save anything.

## What your colleague may come back with

| Nexgile says | What to do |
| --- | --- |
| Microsoft knows no tenant with this ID or name. | Compare the directory (tenant) ID of step 1. |
| This tenant has no app with this ID, or the app is turned off. | Compare the application (client) ID, and look in Microsoft Entra under **Enterprise apps** whether people can sign in to the app. |
| The sign-in was refused. | Send the **Value** of the secret and not its ID, or make a new one. |
| What it signs in with has ended. | Make a new secret or certificate in step 1. Your colleague enters it under **Replace sign-in**. |

When people see an error of Teams after they chose **Save to Specs**, compare the messaging endpoint of the bot first, and then the ID
in the app with the one of the bot. Nexgile answers nothing that Microsoft did not sign for your bot, and writes to the audit log of
your organisation that such a message came.

## What the check does

When a connection is made, and each time somebody presses **Check now**, Nexgile signs in to Microsoft as the app and looks at the
answer. It says which tenant the app is of, and whether the app has a permission for the whole tenant that it does not need. No team, no
channel, no message and no person is read. Whether a team gave its permissions shows when somebody saves a thread there.

## What Nexgile keeps, and for how long

- **The secret, or the certificate and its key.** Encrypted with a key of your organisation. The app never shows them again, also
  not to your colleague. They are deleted when the connection is removed.
- **The IDs of your tenant and of the app.**
- **Of each saved thread:** one file with its messages in order. It has the name of the channel, the time of each message, and a link
  back. People are named by their initials, also where a message mentions them. Files and pictures in a message are named and not
  copied. Of a thread with more than 1,000 messages the first 1,000 are copied.
- **Who saved the thread, and when.**
- **Who can read it:** the email addresses of the people in the channel, only to compare them with those in Nexgile.

Nexgile reads each saved thread again about once an hour. **A message that is changed or deleted in Teams is changed or gone in the
copy then,** and no earlier version of the file is kept. The copy goes completely when:

- every message of the thread is deleted in Teams,
- the channel or the team is deleted, or the app is taken out of it, or
- somebody deletes the file in Nexgile. It does not come back unless somebody saves the thread again.

Words that somebody quoted from the thread in a requirement stay in the requirement. Backups hold what was deleted for 35 days
more.

**Who can read the copies:** people who can read the project in Nexgile and who are in the channel. Of a standard channel these are the
people of the team, also when the team is a public one. People of another company in a shared channel cannot read a copy. When somebody
leaves the team or the channel, they cannot open its threads in Nexgile any more, within about an hour.

The file says that it is a conversation. The AI agent in Nexgile treats it as one: it names its date, and where a document says
something else it goes by the document.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One team or channel:** remove the app from it. The copies of its threads go with the next sync.
- **The whole app:** block or delete it in the Teams admin center. Then nobody can save a thread.
- **Everything at once:** delete the secret or the certificate from the app registration, or delete the registration. A sign-in that
  Microsoft gave out before that can still work for about an hour. The copies stay until your colleague removes the connection.

In Nexgile, an Owner or Admin can pause the connection or remove it. When they remove it, Nexgile asks whether the copies stay or
are deleted too. While it is paused, nothing is read, and **Save to Specs** tells people so.

## For your firewall and your logs

- Nexgile calls `login.microsoftonline.com`, `graph.microsoft.com`, `login.botframework.com` and `smba.trafficmanager.net`, always over
  HTTPS. The third has the keys that Microsoft signs with, and the fourth tells which team a channel belongs to.
- Microsoft calls Nexgile at the messaging endpoint of the bot. Nexgile answers only what Microsoft signed for your bot, and not when
  the signature is out of date.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
