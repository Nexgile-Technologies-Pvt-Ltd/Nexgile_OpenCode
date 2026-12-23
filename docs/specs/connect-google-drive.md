# Connect Google Drive to Nexgile Specs

This page is for the person who runs your Google Workspace. A colleague asked you to let Nexgile Specs read files in some of
your shared drives. You make one service account in your own Google Cloud, add it to the drives you choose, and send your
colleague one file. It takes about 15 minutes. You do not need an account at Nexgile.

The service account belongs to you. You choose its drives, and you can switch it off at any time.

## What the account may do

| Permission | Where you give it | Why it is needed |
| --- | --- | --- |
| `https://www.googleapis.com/auth/drive.readonly` | Nowhere: Nexgile asks for it when the account signs in | It lets the account read files with the Google Drive API. On its own it opens no drive at all, and with it nothing can be changed. |
| `Viewer` | In each shared drive you choose, as the account's role there | It lets the account see the folders and read the files of this drive. It cannot change, add or delete anything. |

Nexgile asks for nothing else. Please do not turn on domain-wide delegation for the account: it would let the account act as
every person of your company. Please do not give it a stronger role than **Viewer** in a drive either. When it has more than
it needs, Nexgile shows a warning that names the drives.

## Before you start

- In Google Cloud you need a project, and the right to turn on an API, to make a service account and to make a key for it.
- In each shared drive you need the role **Manager** to add a member.
- Ask your colleague for the names of the shared drives. Only shared drives can be connected. The files in somebody's own
  **My Drive** are never read.

## Step 1: turn on the Google Drive API

1. Open the [Google Cloud console](https://console.cloud.google.com) and choose a project, or make a new one, such as
   `nexgile-specs`.
2. Go to **APIs & Services**, **Library**, search for **Google Drive API** and select **Enable**.

## Step 2: make the service account

1. Go to **IAM & Admin**, **Service Accounts**, **Create service account**.
2. Give it a name that says what it is for, such as `nexgile-specs-reader`.
3. Skip the two steps that follow. The account needs no role in Google Cloud, and nobody else needs access to it.
4. Copy its email address. It ends in `.iam.gserviceaccount.com`.

## Step 3: make a key

1. Open the service account, then **Keys**, **Add key**, **Create new key**.
2. Choose **JSON**. Your browser saves the file. Google gives it once and keeps no copy of the private part.

**When Google says that keys are turned off:** in organisations that were made since May 2024 a rule forbids new keys at first
(`iam.disableServiceAccountKeyCreation`). An administrator of the organisation's policies can make an exception for this
project or this account and take it back after the key is made: the key goes on working. Google describes it in
[Restrict service account usage](https://docs.cloud.google.com/organization-policy/restrict-service-accounts).

A key has no end unless a rule of your organisation gives it one. If yours does, note the day.

## Step 4: add the account to the shared drives

Do this once for each shared drive.

1. Open the shared drive in Google Drive and select **Manage members**.
2. Enter the email address of the service account and choose the role **Viewer**.
3. A service account reads no email, so take the tick for the notification away, and select **Share**.

Three settings can keep the account out:

- **People from outside.** The address of a service account is not one of your company's domain. When the drive, or a rule of
  your administrator, lets only people of your company join, Google may refuse it. Allow it for this drive, or use a drive
  that allows it.
- **Downloads by viewers.** A shared drive can forbid its viewers to download, copy and print files. Then the account
  sees the names and gets no file, and Nexgile says **No access** for this drive. Allow it in the settings of the
  shared drive.
- **Folders with limited access.** A folder can be closed to everybody who is not named on it. The account sees such a folder
  and nothing in it. Share the folder with the account if its files are to be copied, and leave it as it is if not.

## Step 5: send your colleague the key file

Send the JSON file the way your company sends passwords, not in an email or a chat, and the day it ends if it has one.
Delete the copy in your downloads afterwards.

Your colleague chooses the file in Nexgile under **Settings, Connections**. Nexgile tries it at once and shows the shared
drives that the account is a member of.

## What your colleague does then

Adding the account to a drive copies nothing. Your colleague chooses a shared drive or a folder of one, sees how many files that
makes and which ones are left out, and starts the copying after that.

They may come back to you when Nexgile says one of these:

| Nexgile says | What to do |
| --- | --- |
| The Google Drive API is not turned on in Google Cloud for this account. | Do step 1 in the project that the service account is in. Google may need a few minutes. |
| The account is in no shared drive yet. | Do step 4. |
| No access to shared drive (name) | Allow viewers of this drive to download files, as in step 4. |
| Google refused this key. | The key or the account was deleted or turned off. Do step 3 again. |
| A rule of your company in Google blocks this account. | A rule in the Google Admin console keeps programs out of Drive, or accounts of other organisations out of your data. Allow this account. |

A drive that you add later appears by itself: nothing has to be entered again.

## What the check does

When a connection is made, and each time somebody presses **Check now**, Nexgile signs in as the account and asks for the
shared drives it is a member of, with their names and what the account may do in each. It opens no file and changes nothing.

## What Nexgile keeps, and for how long

- **The key file's private key, its number, and the address of the account.** Encrypted with a key of your organisation. The app
  never shows the private key again, also not to your colleague; the service uses it only to sign in. It is deleted when the
  connection is removed.
- **The names and addresses of the account's shared drives**, the first 50 of them, until the connection is removed.
- **Copies of the files that your colleagues choose**, with their names, addresses, versions, the text in them and the name of
  who changed them last, until somebody deletes them or removes the connection with its copies.
- **Google Docs, Sheets and Slides** as Word, Excel and PowerPoint files, which Google makes of them. Tables, comments and
  hidden sheets are in them.
- **The names of all folders of a chosen drive**, also when only one of its folders is copied. They are deleted when the
  connection is removed.
- When a file is deleted in Google Drive, your colleagues choose per source whether its copy stays, or is deleted with the next
  sync or after up to 90 days. An Owner or Admin of your organisation can also delete one file here for legal reasons: then every
  copy of it goes at once, and it is never copied again.
- Backups hold what was deleted for 35 days more.

**What is not copied:** Docs, Sheets and Slides of which Google makes a file over 10 MB (Google hands over no larger ones),
forms, drawings, sites, maps and shortcuts, videos and sound recordings, and files whose owner lets nobody download them. Your
colleague sees which ones these are.

**Who can read the copies:** your colleague says it for each drive or folder they connect. Either the same people as in
Google Drive, or people whom they name, or everybody who may read the project they were copied to. The last one has to be
confirmed and is written to the audit log.

**When a file is deleted, moved to another drive, or closed to the account,** the copy stays, and is marked with the day and the
reason.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One drive:** remove the account from the members of the shared drive.
- **All drives:** delete the key, or turn off or delete the service account in Google Cloud. A sign-in that Google gave out
  before that can still work for about an hour.

In Nexgile, an Owner or Admin can pause the connection or remove it. When they remove it, Nexgile asks whether the copies
stay or are deleted too.

To replace a key, make a second one in step 3, let your colleague enter it under **Replace sign-in**, and delete the old one
after that.

## For your firewall and your logs

- Nexgile calls `oauth2.googleapis.com` and `www.googleapis.com`, always over HTTPS. It needs no other address of Google.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
