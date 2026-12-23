# Connect Notion to Nexgile Specs

This page is for the person who runs your Notion workspace. A colleague asked you to let Nexgile Specs read some of your pages.
You make one internal connection in your own workspace, share the pages you choose with it, and send your colleague one token.
It takes about 10 minutes. You do not need an account at Nexgile.

The connection belongs to your workspace. You choose its pages, and you can switch it off at any time.

**Before you agree:** Notion does not tell other programs who can open a page. So the permissions of your pages cannot be copied
along with them. Your colleague says who can read the copies in Nexgile. Share only pages with the connection that these
people may read.

## What the connection may do

| Permission | Where you give it | Why it is needed |
| --- | --- | --- |
| `Read content` | On the tab **Configuration** of the connection, under its capabilities | It lets the connection read pages and databases with Notion's API. On its own it opens no page at all, and with it nothing can be changed. |
| `Connections` | On each page or database you choose, or on the tab **Content access** of the connection | It shares this page or database with the connection, and everything below it. |

Nexgile asks for nothing else. Please take the capabilities **Insert content** and **Update content** away, and choose **No user
information**. When the connection can write, Nexgile shows a warning that names what it could do. Nexgile does not read comments.

Please do not send a personal access token. It is the token of one person and opens everything that this person can open.
Nexgile refuses it.

## Before you start

- You need to be a **workspace owner** in Notion to make a connection.
- To share a page with it on the page itself, you have to be somebody who may share this page. As an owner of the connection you
  can also do it on its tab **Content access**.
- Ask your colleague which pages and databases they need. One page at the top of a team's pages is enough for all pages below it.

## Step 1: make the connection

1. Open Notion's [Developer portal](https://app.notion.com/developers/connections) in the right workspace. A connection cannot be
   moved to another one.
2. On the tab **Developer connections** select **New connection**.
3. Give it a name that says what it is for, such as `Nexgile Specs reader`.
4. Under **Authentication method** choose **API token**.
5. Choose under **Token expiration** how long the token holds: 7 days to one year, or **No expiration**. Note the day.
6. Select **Create connection**.

## Step 2: let it only read

1. Open the tab **Configuration** of the connection.
2. Among the capabilities leave **Read content** on. Turn **Update content** and **Insert content** off.
3. For user information choose **No user information**. A person in a table then reads as "somebody" in the copies. With
   **User information without email addresses** the copies have the initials of this person instead.

## Step 3: share the pages

Do this for each page or database at the top of what is to be copied. Everything below it is shared with it.

1. Open the page in Notion, then **•••** at the top right, **Connections**, **+ Add connection**.
2. Look for the name of the connection and select it.

Or do it for several pages at once: open the connection in the Developer portal, then the tab **Content access**,
**Edit access**.

A page below it that has permissions of its own can be closed to the connection. Nexgile then names it as not included and
copies nothing of it. Share it with the connection too if it is needed.

## Step 4: send your colleague the token

Copy the **API token** from the tab **Configuration**. Send it the way your company sends passwords, not in an email or a
chat, and the day it ends if it has one.

Your colleague enters it in Nexgile under **Settings, Connections**. Nexgile tries it at once and shows the pages and databases
that are shared with the connection.

## What your colleague does then

Sharing a page copies nothing. Your colleague chooses a page or a database, sees how many files that makes, says who can read
the copies, and starts the copying after that.

They may come back to you when Nexgile says one of these:

| Nexgile says | What to do |
| --- | --- |
| Nothing is shared with the connection yet. | Do step 3. |
| This is a person's own token. | Do step 1, and send the token of the internal connection. |
| The token has rights Nexgile does not need: Insert content, Update content. | Do step 2. The token stays the same. |
| A right is missing: Read content. | Turn **Read content** on, as in step 2. |
| Notion refused this token. | The token was replaced, its last day has passed, or the connection was deleted. Copy the token in step 4 again. |

A page that you add below a shared one appears by itself: nothing has to be entered again.

## What the check does

When a connection is made, and each time somebody presses **Check now**, Nexgile asks Notion which connection the token belongs
to and looks for the pages and databases that are shared with it. Notion tells the capabilities of a token to nobody. So
Nexgile also tries to make a page and to change one, both under a made-up address where no page is. A token that only reads is
refused. With any other token nothing is made or changed either, because there is no such page.

## What Nexgile keeps, and for how long

- **The token.** Encrypted with a key of your organisation. The app never shows it again, also not to your colleague; the
  service uses it only to read. It is deleted when the connection is removed.
- **The titles and addresses of the shared pages and databases**, the first 50 of them, until the connection is removed.
- **Copies of the pages that your colleagues choose**, as text, with their titles, addresses and the time of their last change,
  until somebody deletes them or removes the connection with its copies.
- **Databases** as tables, with one text for each of their pages. People in them are shown by their initials, or as "somebody".
- When a page is deleted in Notion, your colleagues choose per source whether its copy stays, or is deleted with the next sync or
  after up to 90 days. An Owner or Admin of your organisation can also delete one file here for legal reasons: then every copy
  of it goes at once, and it is never copied again.
- Backups hold what was deleted for 35 days more.

**What is not copied:** comments, files and pictures that people uploaded to a page, and what a page shows of other programs. The
text names each of them where it was. Of a database with more than 20,000 pages no table and none of its pages are copied.

**Who can read the copies:** your colleague says it for each page or database they connect, before anything is copied. Either
people whom they name, or everybody who may read the project they were copied to. The second one has to be confirmed and is
written to the audit log. "The same people as in Notion" cannot be chosen, because Notion does not tell who they are.

**When a page is moved to the trash, moved elsewhere, or closed to the connection,** the copy stays, and is marked with the day and
the reason.

## How long a sync takes

Notion has no list of what changed. So each sync asks for every page again, but only for those pages of a database that were
changed. Notion lets one connection ask 600 times in a minute on the plans Business and Enterprise, and 180 times on the
others. With 180 a minute, the first copying of one thousand pages takes about half an hour, and each sync after
that about six minutes. A sync that Notion slows down goes on by itself. Notion has a second limit for all connections of a
workspace together.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One page:** open it in Notion, then **•••**, **Connections**, and remove the connection.
- **All pages:** delete the connection in the Developer portal.

In Nexgile, an Owner or Admin can pause the connection or remove it. When they remove it, Nexgile asks whether the copies stay
or are deleted too.

To replace a token, select **Refresh** on the tab **Configuration** and choose how long the old token still holds. Your colleague
enters the new one under **Replace sign-in** before that time ends. Notion writes to the owners of a connection 7 days and 1 day
before a token ends.

## For your firewall and your logs

- Nexgile calls `api.notion.com`, always over HTTPS. It needs no other address of Notion.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
