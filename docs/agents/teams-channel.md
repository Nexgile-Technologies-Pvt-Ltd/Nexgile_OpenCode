# Agents in Microsoft Teams

This page takes the administrator of a company from nothing to a bot in Microsoft Teams that answers with the agents of an area. What such a bot does and does not do is the same in every chat program, and stands in [channels.md](channels.md).

> **How far this was tried.** Everything here ran against a made-up Teams that checks what the real one checks: the signature of each event, the published checkers of Microsoft for cards and for the app file, its limits and its refusals. It has **not** run in a real tenant yet ([#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960)). The steps at Microsoft follow its documents of 28 December 2026. Microsoft renames buttons now and then. With a bot that is there for tests, [`bun run connection:prove teams-bot`](check-a-connection.md#a-bot-in-slack-microsoft-teams-or-telegram) goes through all of it in a few minutes.

## What you need

| Who or what | For |
| --- | --- |
| An Azure subscription, in which you may create resources | The registration of the bot. Teams itself asks nothing for the messages of a bot; look at [today's prices](https://azure.microsoft.com/pricing/details/bot-services/) |
| Somebody who may register apps in Microsoft Entra | Its number, its secret and its certificate |
| A Teams administrator | Installing the app for the company |
| An administrator of the area in the Console, or whoever writes the settings file | Its agents here |
| An address of the Runtime with `https` and a public certificate, which Microsoft reaches from the internet | The messages of your people |

**The address from outside.** Microsoft sends each message to one address:

```text
https://<address of the Runtime>/api/v1/channels/teams/<area>
```

Where the Runtime stands inside your network, let the gateway of the company pass on `POST` to this path alone, and nothing else. Each event proves with a signature that it comes from Microsoft, and is refused without it. A list of addresses that may knock does not work: Microsoft [names none](https://learn.microsoft.com/en-us/azure/bot-service/bot-service-resources-faq-security?view=azure-bot-service-4.0). Where nothing may come in from the internet at all, this bot cannot work. People still hear of what waits for them by [email](approvals.md).

**The way out.** The Runtime calls these hosts, over the [proxy](runtime.md) if you have one:

| Host | For |
| --- | --- |
| `login.microsoftonline.com` | The sign-in of the bot |
| `login.botframework.com` | The keys with which the events are signed |
| `smba.trafficmanager.net` | What the bot says |
| `<your company>.sharepoint.com`, `<your company>-my.sharepoint.com` | Files that people send to the bot, and get from it |

## 1. Register the bot

1. In the [Azure portal](https://portal.azure.com/), choose **Create a resource**, search for `bot`, and create an **Azure Bot**.
2. As the type of app choose **Single Tenant**, and let it make a new Microsoft App ID. A managed identity does not work here, because the Runtime signs in with a secret or a certificate. Microsoft makes no new bots for several tenants any more.
3. Open the new resource. Under **Settings**, **Configuration**, write the address from above as the **Messaging endpoint**, and save.
4. Copy **Microsoft App ID** and **App Tenant ID** from the same page.
5. Under **Channels**, choose **Microsoft Teams**, agree to the terms, and press **Apply**.

## 2. Give it a secret, and a certificate for files

1. On the page **Configuration**, press **Manage** beside the Microsoft App ID. It leads to **Certificates & secrets** of the app.
2. **New client secret.** Copy what stands under **Value** at once: Microsoft shows it only now. The **Secret ID** beside it is another thing, and the Runtime says so when somebody gives that one.
3. **A certificate**, when the bot should take and give files. From 1 March 2027 on, Microsoft gives files only to a bot that signs in with a certificate ([its rules](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/bots-filesv4)). One that you make yourself is enough:

```sh
openssl req -x509 -newkey rsa:2048 -sha256 -days 365 -nodes -subj "/CN=finance-agents" -keyout bot.key -out bot.crt
cat bot.crt bot.key > bot.pem
```

Upload `bot.crt` under **Certificates**, and never the key. `bot.pem` goes to the Runtime. Delete all three files afterwards.

With a certificate the bot needs no client secret at all, and we recommend it: a certificate says itself when it ends, so the operators of the area [read it 14 days before](change-secrets.md#what-ends-by-itself). A client secret does not. When the bot has one, keep it as a [secret of the area with a name of its own](named-secrets.md), which has a day, and choose it on the page with **Use a secret of the area**. When it stands in the settings file, write its day [there](change-secrets.md#a-day-for-a-secret-of-the-settings-file).

## 3. Give it its agents here

**In the Console**, an administrator of the area opens the page **Channels** and presses **Add a channel**. The box shows the address for step 1, and asks for the Microsoft App ID, the tenant, the name, the secret and the agents. It holds within five seconds. The certificate goes under **Certificate of the bot**, **Give it**: the whole text of `bot.pem`, or the file.

**Or in the settings file.** What stands there, no page changes:

```yaml
areas:
  finance:
    features: [chat, channels]
    channels:
      teams:
        appId: 0f1e2d3c-4b5a-4978-8695-a4b3c2d1e0f9     # Microsoft App ID
        tenant: 7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d    # App Tenant ID, or acme.onmicrosoft.com
        name: Finance agents
        agents: [finance.helpdesk, refunds.refund-agent]
        inChannels: false
        secret: { file: /run/secrets/teams-bot }
        certificate: { file: /run/secrets/teams-bot.pem }
```

| Field | What it says |
| --- | --- |
| `appId`, `tenant` | Which bot it is. Events for another bot, and from another tenant, are refused |
| `name` | What people see in Teams, up to 30 letters |
| `agents`, `inChannels`, `approvals`, `alsoForGood`, `questions` | [As in every channel](channels.md#set-one-up) |
| `knowsPeople` | `true`: whoever is signed in to Teams needs no link ([below](#people-need-no-link)) |
| `company`, `colour` | Whose app it is, up to 32 letters, and the colour of its picture, such as `"#00857a"`. Both stand in the app file. Without them, it has the name of the area and the colour of the Console |
| `secret`, `certificate` | [Where they lie](secrets.md). Without a place, an administrator gives them to the Runtime, which stores them encrypted |

The page **Channels** of the Console then says **Works**, or what Microsoft Entra did not take.

## 4. Install the app in Teams

1. Get the app file from the Runtime. It is a ZIP file with the name of the bot, its pictures and its address, and there is no secret in it. An administrator of the area presses **Download the app file** on the page **Channels**, under **Settings**. A program gets it from `GET /api/v1/areas/<area>/channels/teams/app-file`.
2. In the [Teams admin center](https://admin.teams.microsoft.com/policies/manage-apps), under **Teams apps**, **Manage apps**, choose **Upload new app** and the file. Microsoft says that it can take a few hours until everybody finds it, under **Built for your org**.
3. To try it at once, somebody who may upload apps does the same in Teams itself: **Apps**, **Manage your apps**, **Upload an app**.
4. Whoever adds the app in their own chats reads who answers there and what to do first. The bot says it once for each person, and says nothing when Teams installs the app by itself or puts it into a group.
5. Write to the bot. It asks you once to [show who you are](channels.md#for-the-people-who-ask).

When you change the name, the company, the colour or `knowsPeople`, get the file anew and upload it to the same app with **Upload file**. The agents, the secret, `inChannels` and what people may answer there need no new file.

> **After 15 January 2027, get the file once more.** From that day on Teams takes the permission `File.ReadWriteSelected.User`, and a bot without it gets no files from March 2027 on. Before that day, Teams refuses a file that asks for it. So the Runtime puts it into the files that it makes from that day on.

## People need no link

Without this step, everybody links their account once. With it, Teams says who somebody is. It works when people sign in to the Console at the same Microsoft Entra, and `signIn.issuer` names your tenant with its number, such as `https://login.microsoftonline.com/<tenant id>/v2.0`.

1. In Microsoft Entra, open the app of the bot under **App registrations**. Under **Manifest**, set `requestedAccessTokenVersion` to `2`.
2. Under **Expose an API**, set the **Application ID URI** to `api://botid-<Microsoft App ID>`.
3. **Add a scope** with the name `access_as_user`, for **Admins and users**.
4. Under **Authorized client applications**, add both programs of Teams for this scope: `1fec8e78-bce4-4aaf-ab1b-5451cc387264` (desktop and mobile) and `5e3ce6c0-2b1f-4285-8d4b-75ee78787346` (web).
5. Switch on **People need no link**, or set `knowsPeople: true`. Get the app file anew, and upload it.

Teams does this in chats, and [not in channels](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/authentication/bot-sso-overview). Whoever asks first in a channel writes to the bot alone once. Whoever has no account in the Runtime yet, or for whom it does not work, gets the button for the link as before.

## What is different in Teams

| What | How it is |
| --- | --- |
| In a group and in a channel | The bot hears only messages that name it: `@Finance agents what is open?` It answers in the same thread |
| An answer that grows | It is one message that is changed, so Teams can show beside it that it was changed. Teams has another way to let a text grow, which this bot does not use: such a text can never be taken back, and ends after ten minutes. Here, a check of the content or a person can stop an answer at any time |
| Files | In a chat with the bot alone. Teams asks you first whether you want a file from the bot, and puts it into your OneDrive. In a group and in a channel, a sentence leads to it in the Console |
| A long answer | It comes in several messages |
| Tables, lists and code | Are shown as such, and [as they were meant](written-files.md#a-text-that-somebody-writes-freely) when the agent has not kept the rules of Markdown. A picture in an answer becomes a link, so nothing is loaded from a stranger's address |
| Every answer | Has the mark **AI generated** of Teams, and the name of the agent |
| A card for an [approval or a question](channels.md#approvals-and-questions) | It comes in the chat of the person with the bot. The fields stand on the card itself, above the buttons |
| A card that was sent twice | Teams cannot say whether it has a message. When a program of the Runtime stops in the very moment in which it sends a card, the person can get it twice. The answer counts once, and an old button only says who has answered |

## When it does not work

| You see | Look at |
| --- | --- |
| **The login of the bot is refused** | The secret has ended, or is the **Secret ID**: press **New secret** beside it. Or the app belongs to another tenant than the one that stands here |
| **The secret of the bot is missing** | Nobody has given it yet, or the bot has become another one. An administrator gives it under **Settings** |
| Nothing at all happens when somebody writes | **Not tried yet** in the column **Last message** means that nothing reached the Runtime: the messaging endpoint, the gateway, or **Microsoft Teams** under **Channels** is not right. A count of refused messages under the state means that they come and do not fit: the App ID here is another one |
| The bot answers in a chat and not in a channel | `inChannels` is `false`, or nobody added the app to the team |
| "I could not open what you have sent" | There is no certificate, or it has ended. The [problems](console.md#problems) of the area name it |
| "You have no role in this area any more" | The person has no role in this area |
| Teams refuses the app file | Another app with this number is there already: open it and use **Upload file**. Microsoft's [own check](https://dev.teams.microsoft.com/tools/store-validation) says more |
