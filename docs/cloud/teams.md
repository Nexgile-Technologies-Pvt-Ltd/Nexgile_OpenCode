# Connect Microsoft Teams to Cowork

People mention the bot below a message in Teams, and it repairs what the message describes, asks when something is not clear, and brings
a pull request. This page is for the person who connects Teams. It takes about 30 minutes of work, and then some hours until everybody
finds the app. You do it once.

| You need | For |
| --- | --- |
| To be an Owner or Admin in Nexgile | The form, and the file of the app |
| An Azure subscription in which you may create resources, and to be allowed to register apps in Microsoft Entra | The bot. It belongs to you alone, and works in your tenant alone |
| An administrator of Teams | Uploads the file of the app |
| An owner of each team | Adds the app to the team, and agrees that it reads there |

**Before you agree:** the bot reads only the messages in which somebody names it, what is written above and below them in the same thread,
and what people write to it alone. It works with the rights that each person has in Nexgile, and it never merges.

**How far this was tried:** everything ran against a made-up Teams that checks what the real one checks: signatures, rights, cards, the file
of the app, limits and refusals. The steps at Microsoft follow its documents of 31 December 2026. Microsoft renames buttons now and then. This
works with the worldwide cloud of Microsoft 365, not with its clouds for governments or the one in China.

## What the app may do

| Right at Microsoft | Why it is needed | Who agrees |
| --- | --- | --- |
| `ChannelMessage.Read.Group` | Reads the messages above a task in the same thread of a channel, and what is written below it without the name of the bot. In a channel that a task listens to also new messages, for the words of that task. It keeps nothing of others. | An owner of the team, for that team alone, when they add the app |
| `Files.Read.All` | Reads documents that belong to a message of a channel. **You need not give it**: without it the bot says that it cannot open them, and pictures in the text still work. It covers the files of the whole company, because Microsoft has no smaller right that would work without a list of places. | An administrator, in Microsoft Entra |
| `File.ReadWriteSelected.User` | Reads files that somebody sends to the bot in their own chat. Teams takes this right from 15 January 2027 on, so a file that you download from that day on asks for it. | Each person, when they add the app |

Once a team agreed to the first right, Teams sends the bot every message of its channels. What belongs to no task is thrown away: it is
neither kept nor written to a log. A task that listens to a channel (on its page, under **When …**) looks for its words in each message there,
and keeps only those that start it, as text of its run.

A team that does not agree can use the bot too. It then hears only messages that name it, and reads only the message below which somebody
named it, not the whole thread.

## Step 1: make the bot at Microsoft

1. In Nexgile, open **Settings, Chat programs, Connect a program**, and choose **Microsoft Teams**. Leave the form open: it shows the
   address that the bot needs, the **Messaging endpoint**.
2. In the [Azure portal](https://portal.azure.com/), choose **Create a resource**, search for `bot`, and create an **Azure Bot**. As the type of
   app choose **Single Tenant**, and let it make a new Microsoft App ID. A managed identity does not work here, because Nexgile signs in
   with a secret or a certificate.
3. Open the new resource. Under **Settings, Configuration**, enter the address from the form as the **Messaging endpoint**, and save.
4. Under **Channels**, choose **Microsoft Teams**, agree to the terms, and press **Apply**.

## Step 2: give it a secret or a certificate

Both work today. A certificate is the better one: from 1 March 2027 on, Microsoft gives a bot the files of its own chats only when it signs
in with a certificate ([its rules](https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/bots-filesv4)). In channels nothing changes.

- **A client secret.** On the page **Configuration** of the bot, press **Manage** beside the Microsoft App ID. Under **Certificates &
  secrets** choose **New client secret**, and copy what stands under **Value** at once: Microsoft shows it only now. The **Secret ID** beside it is
  another thing.
- **A certificate.** One that you make yourself is enough:

```sh
openssl req -x509 -newkey rsa:2048 -sha256 -days 365 -nodes -subj "/CN=nexgile-bot" -keyout bot.key -out bot.crt
cat bot.crt bot.key > bot.pem
```

Upload `bot.crt` under **Certificates**, and never the key. The whole text of `bot.pem` goes into the form in Nexgile. Delete all three files
afterwards.

Both end one day. Write that day into a calendar. When it has come, the page says so, and you press **Connect again**.

## Step 3: connect it

Enter in the form the **Microsoft App ID** and the **App Tenant ID** from the page **Configuration**, and the secret or the certificate. Then press
**Connect**. Instead of the number of the tenant you can give its domain, such as `contoso.onmicrosoft.com`. The page then shows it as the
name. Nexgile asks Microsoft at once whether the login works. It is kept encrypted with your organisation's own key, and nobody sees it again.

## Step 4: put the app into Teams

The card of Teams now shows **Download the app file**. It is a ZIP file with the name of the bot, its picture and its rights, and there is no secret in it.

1. In the [Teams admin center](https://admin.teams.microsoft.com/policies/manage-apps), open **Teams apps, Manage apps**, and choose **Upload new
   app** (sometimes it stands under **Actions**). Give it the file.
2. Microsoft says that it can take a few hours until everybody finds the app in Teams, under **Apps, Built for your org**.
3. An owner of a team opens the app there, chooses **Add to a team** and a channel, reads what it asks for, and agrees.

A private or a shared channel asks for one more step: when the app is in the team, add it to this channel too, from the channel itself. A shared channel
takes it only in the team to which the channel belongs.

Whoever wants to try it at once, and may upload apps, does it in Teams itself: **Apps, Manage your apps, Upload an app**.

Within a minute of its first message the channel stands under **Settings, Chat programs** in Nexgile. There you choose its repository, who may start work, and whether it shows
reports, code and cost. Each person connects their own account once, with a link that the bot sends them.

**When Teams does not let people use apps of their own company**, an administrator looks at three places in the admin center: **Org-wide app
settings** under **Manage apps** (custom apps), the **permission policy** that says who may use which app, and the **setup policy** with "Upload custom apps" for the way in Teams
itself.

## How to give it work

- Write `@Nexgile` and the task below a message. Or open the menu of a message (**…**, then **More actions**), and choose **Work on this**.
- In your own chat with the bot no mention is needed. `help` says what it understands.
- The answers, the buttons and the commands are the same as in Slack.

## What is different from Slack

| What | In Teams | Why |
| --- | --- | --- |
| **What the bot hears without its name** | Only in a team whose owner agreed. Elsewhere, and in every group chat, each message has to name it | Teams sends no other messages |
| **What it reads above a task** | The whole thread in a team whose owner agreed. Elsewhere, only the message that it was named below | The same |
| **A group chat** | Is one conversation: one task after the other. Write `new` to begin another one | A group chat has no threads |
| **Documents in a channel or a group** | Only with the right `Files.Read.All` | They lie in SharePoint, not in Teams |
| **Files in your own chat with the bot** | From March 2027 on only when the bot signs in with a certificate | Microsoft's rule |
| **People of another company** | Can be told apart only in a shared channel. Guests of your tenant are always known as guests. Both cannot start work | Teams says no more about them |
| **What waits for you** | Write `status` to the bot in your own chat with it | There is no page of its own for the bot, as Slack has one |
| **Buttons** | Have no colours: the one that approves stands first, the one that denies last | Teams draws all of them alike in a dark and a light window |
| **Messages of other bots** | Do not arrive | Teams sends none |
| **A task that listens to a channel** | Hears words in a team whose owner agreed. It hears no emoji, and nothing in a private channel | Teams tells a bot only of the emoji on the bot's own messages |
| **Which other apps read a team** | Is not known. [An answer about your data](chat-programs.md#ask-for-a-number) can be read by an app whose team agreed that it reads along | Teams does not list apps among the members |
| **A message that came twice** | Can happen in a chat, and in a team that did not agree, when a connection broke in the very moment of sending. An answer to it counts once | The bot cannot look there whether its message arrived |

## What is kept

| What | How long |
| --- | --- |
| The login of the bot, encrypted with your organisation's key | Until you remove it |
| The number of your tenant and its domain, and the names of the teams and channels in which the bot is | Until you remove it |
| Accounts that wrote to the bot, by number and name, and whose they are | Until you remove it. A link ends with the membership too |
| What somebody wrote to the bot | Until its thread has it, at most 2 days. It then belongs to the thread in Cowork |
| What the bot wrote | At most 30 days here. In Teams it stays as your company keeps it |

Nothing that is written in Teams goes into a log or into the audit log. Connecting, changing, linking and approving do, without the words.

**A shared channel, in which people of another company are**, shows only how a thread stands and its link, whatever you choose for it, and only people of
your own organisation can start work there.

## The way in, and the way out

Microsoft sends each message to the address that the form shows, below `/api/v1/webhooks/chat/`. Each one proves with a signature that it comes from Microsoft, and is for
this bot and this tenant. Without it, it is refused. There is no way for Teams without an address that Microsoft reaches: where nothing may come in from the
internet, this bot cannot work.

Who runs Nexgile in their own network lets it out to these hosts, all on port 443:

| Host | For |
| --- | --- |
| `login.microsoftonline.com` | The sign-in of the bot |
| `login.botframework.com` | The keys with which the messages are signed |
| `smba.trafficmanager.net` | What the bot says |
| `graph.microsoft.com` | What stands above a task, and documents of channels |
| `*.sharepoint.com` | The documents themselves. Only the two hosts of your company are needed |

## End it

- **For a while:** press **Pause** on its card. What works goes on. Nothing new begins.
- **For one team:** an owner takes the app out, under **Manage team, Apps**. Nexgile notices it at once and keeps the settings of the channels.
- **For good, here:** press **Remove**. The login, the channels and the links go at once. Threads that work go on in the app.
- **At Microsoft:** delete the app in the Teams admin center, then the Azure Bot in the Azure portal, and its app under **App registrations** in Microsoft Entra.

## When something is wrong

| What you see | What to do |
| --- | --- |
| "Microsoft does not take this secret or certificate" | It is the **Secret ID** or belongs to another app, or the certificate was not uploaded yet. After a new one, Microsoft can take some minutes |
| "Microsoft knows no app with this Microsoft App ID in this tenant" | Copy both numbers from the page **Configuration** of the bot once more |
| **Login not taken** | The secret or the certificate has ended, or somebody took it away. Make a new one as in step 2, and press **Connect again** |
| **A consent is missing** | The page names the teams. An owner of each takes the app out of the team, adds it again and agrees. Teams asks only at that moment. Then press **Check again** |
| "An administrator of Teams has blocked the app" | They allow it again under **Manage apps** in the Teams admin center |
| Teams refuses the file of the app | An app with this number is there already. Open it in the admin center, and use **Upload file** there |
| The bot does not answer at all | The **Messaging endpoint** is another one than **Address** on its card, the channel **Microsoft Teams** was not added to the bot, or Microsoft does not reach your Nexgile |
| The bot is silent in a channel | Was the app added to this team? In a private or shared channel, to the channel too? Is it paused? Press **What went wrong last** on its card |
| "I cannot open the files of a channel or a group" | See `Files.Read.All` [above](#what-the-app-may-do) |
| "I cannot open files yet: Microsoft gives them only to a bot with a certificate" | Give the bot a certificate as in step 2: press **New login**, and choose **With a certificate** |

**After 15 January 2027, download the file of the app once more** and give it to the same app with **Upload file**. From that day on Teams takes the right with which the bot
reads files in people's own chats. Before that day it refuses a file that asks for it.
