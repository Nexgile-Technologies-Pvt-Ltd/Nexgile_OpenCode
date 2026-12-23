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

Nexgile asks for nothing else, except as below. Please do not turn on domain-wide delegation for the account: it would let the
account act as every person of your company. No role above **Contributor** is ever needed: when the account has one, Nexgile asks
your colleague before it connects, and names the drives.

### When the same people are to read the copies

Your colleague chooses who reads the copies of a drive: people whom they name, everybody on the project, or **the same people as in
Google Drive**. Only the last one needs more, because Google does not tell a Viewer who else may open a file. Ask your colleague
whether they want it. If not, skip this table: without it, such copies stay closed to everybody.

| Right for permissions | Where you give it | Why it is needed |
| --- | --- | --- |
| `Contributor` | In each shared drive you choose, as the account's role there, in place of `Viewer` | Google tells who may open a file only to an account that could also change it. Nexgile never changes one: it asks Google for access that only reads, and calls nothing that writes. |
| `Admin SDK API` | In the Google Cloud project of the account, turned on like the Google Drive API | Through it the account asks who is in a group. |
| `Groups Reader` | In the Google Admin console, as an admin role of the account | Reads who is in a group that may open a file. The role cannot change a group. |

You can give `Contributor` in one drive and `Viewer` in another, or `Contributor` in one folder of a drive only. Without the two rights for
groups, a file is read by the people it is shared with directly, and by nobody who comes in through a group.

One more is only for files that everybody in your company can open with the link, and for groups that have your whole company as a
member. Without it, such a file is read by the other people and groups it names, and everything else works.

| Right for the whole company | Where you give it | Why it is needed |
| --- | --- | --- |
| `Users > Read` | In the Google Admin console, in an admin role that you make for the account | Reads the email addresses of your users, who is a guest and whose account is suspended or archived. Nexgile asks for nothing else of a person. |

## Before you start

- In Google Cloud you need a project, and the right to turn on an API, to make a service account and to make a key for it.
- In each shared drive you need the role **Manager** to add a member.
- Ask your colleague for the names of the shared drives. Only shared drives can be connected. The files in somebody's own
  **My Drive** are never read.

## Step 1: turn on the Google Drive API

1. Open the [Google Cloud console](https://console.cloud.google.com) and choose a project, or make a new one, such as
   `nexgile-specs`.
2. Go to **APIs & Services**, **Library**, search for **Google Drive API** and select **Enable**.
3. When the same people are to read the copies, do the same for **Admin SDK API**.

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
2. Enter the email address of the service account and choose the role **Viewer**, or **Contributor** when the same people are to
   read the copies.
3. A service account reads no email, so take the tick for the notification away, and select **Share**.

Three settings can keep the account out:

- **People from outside.** The address of a service account is not one of your company's domain. When the drive, or a rule of
  your administrator, lets only people of your company join, Google may refuse it. Allow it for this drive, or use a drive
  that allows it.
- **Downloads by viewers.** A shared drive can forbid its viewers to download, copy and print files. Then the account
  sees the names and gets no file, and Nexgile says **No access** for this drive. Allow it in the settings of the
  shared drive.
- **Folders with limited access.** A folder can be closed to everybody who is not named on it. The account sees such a folder
  and nothing in it. Share the folder with the account if its files are to be copied, in the role it has in the drive, and leave
  it as it is if not.

## Step 5: let the account read who is in your groups

Only when the same people are to read the copies. You must be signed in as a super administrator of Google Workspace.

1. In the [Google Admin console](https://admin.google.com) go to **Account**, **Admin roles**.
2. Point to **Groups Reader** and select **Assign admin**, then **Assign service accounts**.
3. Enter the email address of the service account, then select **Add** and **Assign role**.

For files that are open to your whole company, also make a role of your own: **Create new role**, a name such as `Nexgile: read users`, and
of all privileges only **Users**, **Read**. Assign it to the service account in the same way.

Google describes both in [Assign specific admin roles](https://support.google.com/a/answer/9807615) and
[Create, edit, and delete custom admin roles](https://support.google.com/a/answer/2406043).

## Step 6: send your colleague the key file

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
| Google tells only a Contributor, or a stronger role, who may open files. | Only when the same people are to read the copies: change the account's role in the drives that are named, as in step 4. |
| For that a right is missing: Admin SDK API, or Groups Reader | The same: do step 1 or step 5. |
| A rule of your company in Google blocks this account. | A rule in the Google Admin console keeps programs out of Drive, or accounts of other organisations out of your data. Allow this account. |

A drive that you add later appears by itself: nothing has to be entered again.

## What the check does

When a connection is made, and each time somebody presses **Check now**, Nexgile signs in as the account and asks for the
shared drives it is a member of, with their names and what the account may do in each. It asks each drive who its members are, and up to
three of the groups among them for one member, to see whether it is told. It opens no file and changes nothing.

## What Nexgile keeps, and for how long

- **The key file's private key, its number, and the address of the account.** Encrypted with a key of your organisation. The app
  never shows the private key again, also not to your colleague; the service uses it only to sign in. It is deleted when the
  connection is removed.
- **The names and addresses of the account's shared drives**, the first 50 of them, until the connection is removed.
- **Copies of the files that your colleagues choose**, with their names, addresses, versions, the text in them and the name of
  who changed them last, until somebody deletes them or removes the connection with its copies.
- **Google Docs, Sheets and Slides** as Word, Excel and PowerPoint files, which Google makes of them. Tables, comments and
  hidden sheets are in them.
- **Who may open each copied file**, when the same people are to read the copies: the email addresses of people and groups, and who
  is in these groups. It is read again at least every 24 hours, and forgotten when no copied file names it any more.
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

**When the same people read the copies,** a person is found by the address that Google Drive has of them, which must be the
confirmed address of their account in Nexgile. Of a company with several domains, a link for one domain lets in the users whose main
address is in it. Nobody comes in by a link for anyone, by a target audience, or by a group of another company, because Google does not tell
who that is. Nexgile leaves a person out when it is not sure.

**When a file is deleted, moved to another drive, or closed to the account,** the copy stays, and is marked with the day and the
reason.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One drive:** remove the account from the members of the shared drive.
- **Who is in your groups, and who your users are:** take the admin roles from the account. Files that only these people may open
  are closed within a day.
- **All drives:** delete the key, or turn off or delete the service account in Google Cloud. A sign-in that Google gave out
  before that can still work for about an hour.

In Nexgile, an Owner or Admin can pause the connection or remove it. When they remove it, Nexgile asks whether the copies
stay or are deleted too.

To replace a key, make a second one in step 3, let your colleague enter it under **Replace sign-in**, and delete the old one
after that.

## For your firewall and your logs

- Nexgile calls `oauth2.googleapis.com` and `www.googleapis.com`, and `admin.googleapis.com` to read who is in a group or in your
  company, always over HTTPS. It needs no other address of Google.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
