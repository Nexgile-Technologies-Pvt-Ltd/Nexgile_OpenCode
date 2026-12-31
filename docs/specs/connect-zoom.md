# Connect Zoom to Nexgile Specs

This page is for the person who looks after Zoom in your company. A colleague asked you to let the transcripts of Zoom meetings come to Nexgile Specs
by themselves. You make one app in your own Zoom account. It takes about 15 minutes. You do not need an account at Nexgile.

The app belongs to you, and you can take it away at any time.

**Before you agree:** the app itself can read nothing. Each person signs in with their own Zoom account and chooses which of their meetings come to a project.
Nexgile then reads as this person: the meetings that they were the host of and recorded in the cloud, and no others.

## What the app may do

Zoom calls these permissions **scopes**.

| Permission | Why it is needed |
| --- | --- |
| `cloud_recording:read:list_user_recordings` | It lists the person's own recordings in the cloud, with the transcript of each. Zoom has no scope for transcripts alone. Nexgile takes the transcript and not the recording. |
| `meeting:read:list_past_participants` | It reads who was in such a meeting, so that Nexgile can ask first when somebody from outside was there. |

The names of both end differently when an app is managed by an administrator. Please make one that is managed by its users, as below: an app of the
other kind could read the meetings of everybody.

## Before you start

- Your Zoom account has a plan with cloud recording: Pro, Business, Education or Enterprise.
- Cloud recordings get a transcript. In the Zoom web portal this is **Recording** in the settings of the account, or of a person: **Cloud recording**, and below it
  **Create audio transcript**.
- You need to be allowed to make apps: the role **Zoom for developers**, which an administrator of the account gives.
- Your colleague sends you the **redirect address**. They find it in Nexgile under **Settings, Connections**, when they connect something new and choose
  **Meetings in Zoom**. It ends in `/api/v1/oauth/system-callback`.

## Step 1: make the app

1. Sign in to the [Zoom App Marketplace](https://marketplace.zoom.us) with an account of your company. Select **Developer**, and on the page **Created apps**
   **Develop**, **Build an app**.
2. Choose **General app** and select **Create**. Give it a name that says what it is for, such as `Nexgile Specs`. People see it when they sign in.
3. Under **Select how the app is managed**, choose **User-managed**.
4. Under **OAuth information**, enter the redirect address of your colleague as **OAuth redirect URL**, and the same address in the **OAuth allow lists**.
5. Under **App credentials**, copy the **Client ID** and the **Client secret** for development.

## Step 2: add the scopes

Open **Scopes**, select **Add scopes**, and choose the two of the table above. Choose no others: Nexgile gets whatever the app has, because Zoom lets
nobody ask for less.

## Step 3: let your people use it

Do not publish the app. An app that is not published works for the people of your own Zoom account, and for nobody else. When Zoom says to somebody
that the app has to be approved, approve it in the web portal, under the apps of your account.

## Step 4: send your colleague what they enter

| What | Where it comes from |
| --- | --- |
| **Client ID** | Step 1 |
| **Client secret** | Step 1 |

Send the secret the way your company sends passwords, not in an email or a chat.

## What your colleague may come back with

| Nexgile says | What to do |
| --- | --- |
| The sign-in was refused. | Compare the client ID and the secret. Both are the ones for development. |
| Zoom shows an error about the redirect address when somebody signs in (4,700). | Compare the address in both fields of step 1 with the one in Nexgile, letter by letter. |
| Some rights are missing. | Add the scopes of step 2. Each person then signs in once more. |
| There was no transcript. | The meeting was not recorded in the cloud, or the setting **Create audio transcript** is off. |
| This account has no recordings in the cloud. | The person has a free account, or belongs to another Zoom account now. |
| Somebody from outside may have been in it, at every meeting. | Zoom says who was in a meeting only with a plan of Pro or above, and leaves out meetings with one person. |

## What the check does

When the connection is made, and each time somebody presses **Check now**, Nexgile asks Zoom whether it knows this client ID with this secret. No
meeting is read. Whether the permissions are right shows when the first person signs in.

## What Nexgile keeps, and for how long

- **The secret.** Encrypted with a key of your organisation. Nexgile never shows it again, also not to your colleague. It is deleted when the
  connection is removed.
- **Each person's sign-in.** Encrypted in the same way. It is deleted when they disconnect, when they leave, and when the connection is removed. Nexgile tells Zoom
  then that it is over.
- **Of each meeting that somebody chose:** its transcript as a file, with the names of the speakers as Zoom wrote them, and who said that everybody in the
  meeting knows of it. For 25 days it is looked at again: when it is deleted in Zoom, the file goes, too.
- **Of all other meetings:** nothing.
- Backups hold what was deleted for 35 days more.

**Who can read the copies:** the people who can read the project that somebody chose the meeting for, whether they were in the meeting or not. A person can also
choose meetings for themselves only, and then nobody else can. Whoever chooses says first that everybody in the meeting knows this, and once
more when somebody from outside your company was there.

The file says that it is a conversation. The AI agent in Nexgile treats it as one: it names its date, and where a document says something
else it goes by the document.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One person:** they remove the app in the Zoom App Marketplace, among their added apps.
- **Everything at once:** make a new client secret, or delete the app. A sign-in that Zoom gave out before that can still work for about an hour.

In Nexgile, an Owner or Admin can pause the connection or remove it. When they remove it, Nexgile asks whether the files stay or are deleted too.

## For your firewall and your logs

- Nexgile calls `zoom.us` and `api.zoom.us`, and takes the transcript from the address below `zoom.us` that Zoom names, always over HTTPS, every 5 minutes for each
  person who is signed in and chose meetings.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
