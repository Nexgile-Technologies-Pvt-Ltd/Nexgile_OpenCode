# Connect the meetings of Microsoft Teams to Nexgile Specs

This page is for the person who looks after Microsoft Entra in your company. A colleague asked you to let the transcripts of Teams meetings come to
Nexgile Specs by themselves. You make one app registration in your own tenant, agree to its permissions, and let programs read transcripts in the settings of
Teams. It takes about 20 minutes. You do not need an account at Nexgile.

The app belongs to you, and you can take it away at any time.

**Before you agree:** the app itself can read nothing. Each person signs in with their own Microsoft account and chooses which of their meetings come to a
project. Nexgile then reads as this person, and only what this person can open in Teams anyway.

## What the app may do

All of them are permissions of Microsoft Graph, and **delegated**: they hold for the person who signed in, and only while that person's sign-in holds. None is one for an application.

| Permission | Consent of an administrator | Why it is needed |
| --- | --- | --- |
| `Calendars.ReadBasic` | Not needed | It finds the person's meetings: name, time, series and who was invited. What stands in an entry, and what is attached to it, cannot be read with it. |
| `OnlineMeetings.Read` | Not needed | It finds the Teams meeting that belongs to an entry of the calendar. |
| `OnlineMeetingTranscript.Read.All` | Needed | It reads the transcript of a meeting that the person was invited to or made. Microsoft has no smaller permission for this. In spite of its name, it gives nobody the transcripts of other people's meetings. |
| `offline_access` | Not needed | It keeps the person signed in, because a meeting ends when nobody is looking at Nexgile. |

The recording, the chat, files and the address book are not read, and nothing is written in Teams. When the app has a permission of its own for the whole
tenant, Nexgile shows a warning that names it.

## Before you start

- You need to be allowed to register applications in Microsoft Entra, and to give consent for the tenant (**Cloud Application Administrator** or above). For step 3
  you, or a colleague, need the role **Teams Administrator**.
- Your colleague sends you the **redirect address**. They find it in Nexgile under **Settings, Connections**, when they connect something new and choose
  **Meetings in Microsoft Teams**. It ends in `/api/v1/oauth/system-callback`.
- People can turn on a transcript in their meetings. In the Teams admin center this is **Meetings**, **Meeting policies**, the policy, **Transcription**.
  It is on unless somebody changed it.
- Your tenant is one of Microsoft's worldwide cloud. Nexgile cannot be connected to the clouds for governments, or to the one in China.

## Step 1: make the app registration

1. Open the [Microsoft Entra admin center](https://entra.microsoft.com) and go to **Entra ID**, **App registrations**, **New registration**.
2. Give it a name that says what it is for, such as `Nexgile Specs, meetings`. People see it when they sign in. Please make a new one, also when Nexgile has
   an app for SharePoint or for threads of Teams already.
3. Under **Supported account types**, choose the one for a single tenant, yours.
4. Select **Register**. On the page **Overview**, copy the **Application (client) ID** and the **Directory (tenant) ID**.
5. Open **Authentication**, add the platform **Web**, and enter the redirect address of your colleague. Leave the boxes for tokens of the implicit flow empty.
6. Open **Certificates & secrets**, **Client secrets**, **New client secret**. Copy the **Value** and not the **Secret ID**. It is shown only now. Note the day it ends.

## Step 2: add the permissions

1. Open **API permissions**, **Add a permission**, **Microsoft Graph**, **Delegated permissions**, and choose the four of the table above.
2. Select **Grant admin consent** for your tenant. Without it, each person sees a page that asks for an administrator, and cannot go on.

A new app often has `User.Read`. Nexgile does not use it, so you can remove it.

**To let only some people do this,** open the app under **Enterprise apps**, set **Assignment required** to **Yes** under **Properties**, and add the people
under **Users and groups**.

## Step 3: let programs read transcripts

Since the end of July 2026 Teams gives no transcript to any program until an administrator of Teams allows it, whatever its permissions are.
Both settings are off in the beginning.

1. Open the [Teams admin center](https://admin.teams.microsoft.com) and go to **Meetings**, **Meeting settings**, **Transcript API access**.
2. Turn on **Microsoft Graph access**.
3. Select **Configure**, and turn on **Include speaker attribution**. Without it a transcript comes without names: nobody can see who said what. Each
   meeting then waits for its person, because nobody can tell whether somebody from outside spoke.

In PowerShell for Teams the same is:

```powershell
Set-CsTeamsMeetingConfiguration -EnableGraphTranscriptAccess $true -EnableAttributedTranscripts $true -Identity Global
```

A change needs a while until it counts. The settings hold for every program of your tenant that has a permission for transcripts. Nexgile asks again by
itself for the meetings of the last 14 days, so nobody has to do anything afterwards.

## Step 4: send your colleague what they enter

| What | Where it comes from |
| --- | --- |
| **Tenant** | The directory (tenant) ID of step 1 |
| **Application ID** | The application (client) ID of step 1 |
| **Secret** | Its value, of step 1 |
| **It ends on** | Step 1 |

Send the secret the way your company sends passwords, not in an email or a chat. Nexgile signs in with it at once, and says what is wrong.

## What your colleague may come back with

| Nexgile says | What to do |
| --- | --- |
| Microsoft knows no tenant with this ID or name. | Compare the directory (tenant) ID of step 1. |
| This tenant has no app with this ID, or the app is turned off. | Compare the application (client) ID, and look under **Enterprise apps** whether people can sign in to the app. |
| The sign-in was refused. | Send the **Value** of the secret and not its ID, or make a new one. |
| Microsoft shows an error about the redirect address when somebody signs in (`AADSTS50011`). | Compare the address of step 1 with the one in Nexgile, letter by letter. |
| Microsoft asks people for the approval of an administrator. | Grant the consent of step 2. |
| Your company does not let programs read transcripts there. | **Microsoft Graph access** of step 3 is off. |
| The names of the speakers are missing, and every meeting waits for its person. | **Include speaker attribution** of step 3 is off. |
| You may not read its transcript there. | Whoever made the meeting chose under **Meeting options** who may open its transcript. |
| This account has no calendar there. | The person signed in with an account without a mailbox in Exchange Online. |

## What the check does

When the connection is made, and each time somebody presses **Check now**, Nexgile signs in to Microsoft as the app and looks at the answer. It says
whether the app has a permission for the whole tenant that it does not need. No calendar and no meeting is read. Whether the consent of step 2 was given
shows when the first person signs in.

## What Nexgile keeps, and for how long

- **The secret.** Encrypted with a key of your organisation. Nexgile never shows it again, also not to your colleague. It is deleted when the
  connection is removed.
- **Each person's sign-in.** Encrypted in the same way. It is deleted when they disconnect, when they leave, and when the connection is removed.
- **Of each meeting that somebody chose:** its transcript as a file, with the names of the speakers as Teams wrote them, and who said that everybody in the
  meeting knows of it. For 25 days it is looked at again: when it is deleted in Teams, the file goes, too.
- **Of all other meetings:** nothing.
- Backups hold what was deleted for 35 days more.

**Who can read the copies:** the people who can read the project that somebody chose the meeting for, whether they were in the meeting or not. A person can also
choose meetings for themselves only, and then nobody else can. Whoever chooses says first that everybody in the meeting knows this, and once
more when somebody from outside your company was there.

The file says that it is a conversation. The AI agent in Nexgile treats it as one: it names its date, and where a document says something
else it goes by the document.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One person:** under **Enterprise apps**, the app, **Users and groups**, or by ending this person's sessions.
- **Everything at once:** delete the secret or the app registration. A sign-in that Microsoft gave out before that can still work for about an hour.
- **All programs:** turn off **Microsoft Graph access** of step 3.

In Nexgile, an Owner or Admin can pause the connection or remove it. When they remove it, Nexgile asks whether the files stay or are deleted too.

## For your firewall and your logs

- Nexgile calls `login.microsoftonline.com` and `graph.microsoft.com`, always over HTTPS, every 5 minutes for each person who is signed in and chose
  meetings.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
