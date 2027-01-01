# Connect Google Meet to Nexgile Specs

This page is for the person who looks after Google Workspace in your company. A colleague asked you to let the transcripts of Google Meet come to Nexgile
Specs by themselves. You make one sign-in client in a Google Cloud project of your organisation. It takes about 15 minutes. You do not need an account at
Nexgile.

The client belongs to you, and you can take it away at any time.

**Before you agree:** the client itself can read nothing. Each person signs in with their own Google account and chooses which of their meetings come to a
project. Nexgile then reads as this person, and only their own meetings.

## What it may do

Google calls these permissions **scopes**.

| Permission | Why it is needed |
| --- | --- |
| `https://www.googleapis.com/auth/meetings.space.readonly` | It reads the meetings that this person was in: when, who was there, and the transcript with its lines. |
| `https://www.googleapis.com/auth/calendar.events.owned.readonly` | It reads the entries of the calendars that this person owns, for the name of a meeting, its series and who was invited. |

Google Drive is not read, although Google puts a document with the transcript there. Nothing is written.

## Before you start

- Your edition of Google Workspace has transcripts: Business Standard or Plus, Enterprise Starter, Standard or Plus, Education Plus, or the Teaching
  and Learning Upgrade.
- You need a project in Google Cloud that belongs to your organisation, and the right to change it.
- Your colleague sends you the **redirect address**. They find it in Nexgile under **Settings, Connections**, when they connect something new and choose
  **Meetings in Google Meet**. It ends in `/api/v1/oauth/system-callback`.

## Step 1: turn on the two APIs

Open the [Google Cloud console](https://console.cloud.google.com), choose the project, and under **APIs & Services**, **Library** turn on **Google Meet REST API**
and **Google Calendar API**.

## Step 2: say who may sign in

1. Go to **Google Auth platform**, **Branding**, and select **Get started** when it was not used yet.
2. Enter a name that says what it is for, such as `Nexgile Specs`, and an address for questions. People see both when they sign in.
3. Under **Audience**, choose **Internal**. Then only people of your organisation can sign in, and Google asks for no review of the client.

## Step 3: make the client

1. Go to **Google Auth platform**, **Clients**, and select **Create client**.
2. Choose the type **Web application**, and give it a name.
3. Under **Authorized redirect URIs**, select **Add URI** and enter the redirect address of your colleague. Leave the origins for JavaScript empty.
4. Select **Create**, and copy the **Client ID** and the **Client secret**.

When your organisation lets people sign in to approved apps only, approve this client in the Admin console, under **Security**, in the controls for
APIs and apps, with its client ID.

## Step 4: send your colleague what they enter

| What | Where it comes from |
| --- | --- |
| **Client ID** | Step 3. It ends in `.apps.googleusercontent.com`. |
| **Client secret** | Step 3 |

Send the secret the way your company sends passwords, not in an email or a chat.

## What your colleague may come back with

| Nexgile says | What to do |
| --- | --- |
| The sign-in was refused. | Compare the client ID and the secret of step 3. |
| Google shows `redirect_uri_mismatch` when somebody signs in. | Compare the address of step 3 with the one in Nexgile, letter by letter. A change takes some minutes at Google. |
| Google says that access is blocked by the administrator. | Approve the client in the Admin console, as after step 3. |
| Some rights are missing. | The person left a box empty on Google's page. They sign in again and leave both ticked. |
| A part of Google Meet that is needed is turned off for Nexgile. | Turn on the two APIs of step 1. It takes some minutes until it counts. |
| A rule of your company there keeps Nexgile out. | Approve the client in the Admin console, as after step 3. |
| This account has no calendar there. | Google Calendar is turned off for this person in the Admin console. |

## What the check does

When the connection is made, and each time somebody presses **Check now**, Nexgile asks Google whether it knows this client ID with this secret. No
meeting is read. Whether the permissions are right shows when the first person signs in.

## What Nexgile keeps, and for how long

- **The secret.** Encrypted with a key of your organisation. Nexgile never shows it again, also not to your colleague. It is deleted when the
  connection is removed.
- **Each person's sign-in.** Encrypted in the same way. It is deleted when they disconnect, when they leave, and when the connection is removed. Nexgile tells
  Google then that it is over.
- **Of each meeting that somebody chose:** its transcript as a file, with the names of the speakers as Google wrote them, and who said that everybody in the
  meeting knows of it. For 25 days it is looked at again: when it is deleted at Google, the file goes, too. Google itself deletes these lines 30 days after the meeting, and then
  the file stays.
- **Of all other meetings:** nothing.
- Backups hold what was deleted for 35 days more.

**Who can read the copies:** the people who can read the project that somebody chose the meeting for, whether they were in the meeting or not. A person can also
choose meetings for themselves only, and then nobody else can. Whoever chooses says first that everybody in the meeting knows this, and once
more when somebody from outside your company was there.

The file says that it is a conversation. The AI agent in Nexgile treats it as one: it names its date, and where a document says something
else it goes by the document.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One person:** they remove Nexgile in their Google account, among the apps with access to it.
- **Everything at once:** delete the client, or its secret. A sign-in that Google gave out before that can still work for about an hour.
- **In the Admin console:** block the client in the controls for APIs and apps.

In Nexgile, an Owner or Admin can pause the connection or remove it. When they remove it, Nexgile asks whether the files stay or are deleted too.

## For your firewall and your logs

- Nexgile calls `oauth2.googleapis.com`, `www.googleapis.com` and `meet.googleapis.com`, always over HTTPS, every 5 minutes for each person who is signed in and
  chose meetings.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
