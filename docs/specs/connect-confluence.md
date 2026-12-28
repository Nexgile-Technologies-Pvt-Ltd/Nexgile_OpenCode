# Connect Confluence to Nexgile Specs

This page is for the person who runs your Confluence. A colleague asked you to let Nexgile Specs read pages in some of your
spaces. You make one account that may only read the spaces you choose, and send your colleague its token. It takes about
10 minutes. You do not need an account at Nexgile.

The account belongs to you. You choose its spaces, and you can take the token back at any time.

Do the steps for **Confluence Cloud** when your address ends in `.atlassian.net`, and the ones for
**Confluence Data Center** when you run Confluence yourself.

## What the account may do

In every chosen space the account gets one right, and in no other space any:

| Permission | Where you give it | Why it is needed |
| --- | --- | --- |
| `View` | In each space you choose, for the account | It lets the account read the pages of this space and the files attached to them. It cannot change, add or delete anything. |

### What the token of Confluence Cloud may do

A token of Confluence Cloud also says which kinds of calls it is good for. These are all that Nexgile needs, and each only
reads:

| Permission | Where you give it | Why it is needed |
| --- | --- | --- |
| `read:space:confluence` | Confluence Cloud, as a scope of the token | Finds the chosen spaces and their names. |
| `read:page:confluence` | Confluence Cloud, as a scope of the token | Reads the pages: their titles, texts, versions and labels. |
| `read:folder:confluence` | Confluence Cloud, as a scope of the token | Reads the names of the folders that pages are in, so that the copies keep the same order. |
| `read:label:confluence` | Confluence Cloud, as a scope of the token | Finds the pages with a label, when only these are wanted. |
| `read:attachment:confluence` | Confluence Cloud, as a scope of the token | Reads the files that are attached to pages. |

**Two more, if you like.** Nothing is missing without them, and no check asks for them:

- With the classic scope `read:confluence-content.summary` Nexgile also reads the status of a page ("Rough draft", "Verified"), and
  shows a draft as a draft.
- With the classic scope `read:confluence-user` it also reads the name of a page's owner, so that your colleagues know whom to ask about
  it. When the owner lets others see their email address in their Atlassian profile, Nexgile compares it with the accounts here, and shows the
  colleague behind it. The address is not kept and not shown. Atlassian hides addresses from the start; then only the name is shown.

That is enough to copy pages. Please do not add scopes that start with `write:` or `delete:` (only a second account may
write, when you want to [publish approved specs](#publish-approved-specs)). When the account can do
more than read, Nexgile shows a warning that names what is too much.

### When the same people are to read the copies

Your colleague chooses who reads the copies of a space: people whom they name, everybody on the project, or **the same people as in
Confluence**. Only the last one needs more. Ask your colleague whether they want it. If not, skip this table: without it, such
copies stay closed to everybody.

| Right for permissions | Where you give it | Why it is needed |
| --- | --- | --- |
| `read:space.permission:confluence` | Confluence Cloud, as a scope of the token | Reads which roles people have in a chosen space. |
| `read:group:confluence` | Confluence Cloud, as a scope of the token | Reads who is in a group that may open a page. |
| `read:user:confluence` | Confluence Cloud, as a scope of the token | Reads the email address of these people, so that Nexgile finds the same person among your colleagues. |
| `read:directories:admin` | Confluence Cloud, as the scope of a second key, made for your organisation | Only when people hide their email address in Atlassian, which is how an account begins. Without this key, such a person reads no copy. |
| Confluence Administrator | Confluence Data Center, as the permission of the account | A Data Center tells only its administrators who may see a space and who is in a group. Such an account could also change pages. Nexgile never does, and calls nothing that would. |

You make the second key in [Atlassian Administration](https://admin.atlassian.com) under **Settings**, **API keys**, with this scope and no
other. Your colleague enters it beside the token.

One more is only for spaces that "All Confluence users" may see. Without it, such a space is read by the people and groups it names.

| Right for the whole company | Where you give it | Why it is needed |
| --- | --- | --- |
| `read:content-details:confluence` | Confluence Cloud, as a scope of the token | Finds everybody who may use your Confluence, up to 10,000 people. Of a larger site nobody comes in this way. |

## Confluence Cloud

You need to be an administrator of your organisation at Atlassian.

1. Open [Atlassian Administration](https://admin.atlassian.com), then **Directory**, **Service accounts**, and select
   **Create a service account**. Name it `Nexgile Specs` and give it the role to use Confluence. A service account belongs to
   no person, so it keeps working when somebody leaves.
2. In Confluence, open each space you choose: **Space settings**, **Users**, **Add people**. Add the service account with
   a role that may only view. Where your Confluence has no roles yet, tick **View** and nothing else in the permissions of
   the space.
3. Go back to the service account and select **Create credentials**, **API token**. Give it a name and the day it ends, at
   most one year ahead.
4. Choose the five scopes of the table above, the three of the next one when the same people are to read the copies,
   `read:content-details:confluence` when "All Confluence users" are to read them too, and the two others if you like. They cannot be changed later: a token with other scopes is a new token.
5. Select **Create** and copy the token. Atlassian shows it once.

Atlassian describes this in
[Manage API tokens for service accounts](https://support.atlassian.com/user-management/docs/manage-api-tokens-for-service-accounts/).

## Confluence Data Center

You need to be a Confluence administrator, and your Confluence needs version 7.18 or later.

1. Make a user `nexgile-specs` that may use Confluence. Put it in no group that opens more than you want.
2. In each space you choose, open **Space tools**, **Permissions**, and give this user **View** and nothing else.
3. Sign in as this user. Select the picture at the top right, then **Settings**, **Personal access tokens**,
   **Create token**. Give it a name and the number of days until it ends.
4. Copy the token. Confluence shows it once.

A token of Data Center has no scopes: it may do whatever its user may. That is why the user must only read, unless the same people
are to read the copies. Then the user must be a Confluence administrator: open **General configuration**, **Global permissions**.

When Nexgile is to reach your Confluence over the internet, it needs HTTPS and a certificate that browsers trust. When only your own
network reaches it, Nexgile cannot call its address, and refuses it. Then run [a relay in your network](/guides/connect-relay): a small
program that calls out and passes on only what you allow. The token stays with it, and you send your colleague none.

Atlassian describes the tokens in
[Using personal access tokens](https://confluence.atlassian.com/enterprise/using-personal-access-tokens-1026032365.html).

## Send your colleague three things

1. The address of your Confluence, such as `https://contoso.atlassian.net` or `https://wiki.contoso.com`.
2. The token and the day it ends. Send it the way your company sends passwords, not in an email or a chat.
3. The keys of the spaces you opened, such as `HANDBOOK`. The key is in the address of a space.

Your colleague enters them in Nexgile under **Settings, Connections**. Nexgile tries them at once and says what does not
work, for example that it has no access to one of the spaces.

## What the check does

When a connection is made, and each time somebody presses **Check now**, Nexgile

- signs in with the token,
- reads the name of each chosen space and one of its pages,
- with Confluence Cloud, makes one small call for each scope, so that it can name one that is missing,
- asks who may see each chosen space, to find out whether Confluence tells it,
- asks to make a page without a title, which Confluence never does, to find out from the answer whether the account could
  write. No page is made. You may see this request in your logs.

## What Nexgile keeps, and for how long

- **The token.** Encrypted with a key of your organisation. The app never shows it again, also not to your colleague;
  the service uses it only to sign in. It is deleted when the connection is removed.
- **The address, and the names and keys of the chosen spaces**, until the connection is removed.
- **Copies of the pages that your colleagues choose in these spaces**, with their attached files, titles, addresses,
  versions and labels, and the name of who keeps each page, until somebody deletes them or removes the connection with its copies.
- **The labels of a page that say how confidential it is**, such as `confidential`. Your colleagues say what a label lets happen here: a page
  can be copied and kept from every AI model, or not be copied at all.
- **Who may open each copied page**, when the same people are to read the copies: the ids of people and groups, and the email address of
  each person. Nobody can look them up in Nexgile, where your colleagues see only how many people read a page. Nexgile reads them
  again at least once a day, and before a page is shown when they are older than 60 minutes. They are deleted when the space is no
  longer connected.
- **A list of all pages of a chosen space that the account can read**: their titles, addresses and places in the page
  tree, also when only some of them are copied. It is deleted when the connection is removed.
- When a page is deleted in Confluence, your colleagues choose per source whether its copy stays, or is deleted with the next
  sync or after up to 90 days. An Owner or Admin of your organisation can also delete one page here for legal reasons: then every
  copy of it goes at once, and it is never copied again.
- Backups hold what was deleted for 35 days more.

**Who can read the copies:** your colleague says it for each space or page they connect. Either the same people as in
Confluence, or people whom they name, or everybody who may read the project they were copied to. The last one has to be
confirmed and is written to the audit log. Keep the account
out of restricted pages that nobody needs here.

**The same people as in Confluence** means: who may see the space, and is let in by every restriction from the page up to the top. A
page below a whiteboard or a database is read by nobody, because Confluence does not say who may open these. A space that
opens without an account is read by everybody who may read the project it was copied to. Nexgile finds that out by opening the space
once without signing in.

**When a page is archived, deleted or closed to the account,** the copy stays, and is marked with the day and the reason. For that Nexgile
asks for the status of the page by its number, with the same rights.

## Publish approved specs

Only when your colleague asks for it: Nexgile can put each approved spec into **one** space, as pages that people read without an
account at Nexgile. It needs a **second account** for that, which may write in this one space and in no other. The account that
reads stays as it is, and gets no more rights. Nexgile refuses an account that could write in another space too, and says in
which one.

A space made for it is best, so that nobody's own pages are beside the ones that Nexgile makes.

| Right | Where you give it | Why it is needed |
| --- | --- | --- |
| `View, Add pages, Add attachments` | In the one space, for the second account | It makes a page for each approved document with the pictures of its drawings, and changes these pages after the next approval. |
| `read:space:confluence` | Confluence Cloud, as a scope of its token | Finds the space, and looks whether the account could write in another one. |
| `read:page:confluence` | Confluence Cloud, as a scope of its token | Reads whether somebody changed or deleted a page that Nexgile made. |
| `write:page:confluence` | Confluence Cloud, as a scope of its token | Makes the pages of a spec, and changes them after the next approval. |
| `read:content-details:confluence` | Confluence Cloud, as a scope of its token | Reads what the account may do in the space. |
| `write:attachment:confluence` | Confluence Cloud, as a scope of its token | Adds the pictures of drawings to a page. |

1. Make a second account as above, for example `Nexgile Publisher`, and add it to the one space with the rights of the table.
2. Look at the rights that everybody has: in many Confluences each person may write in most spaces. Take the account out of the
   groups that give this (`confluence-users` in Data Center, the default access of a space in Cloud).
3. Make its token. With Confluence Cloud, choose the five scopes of this table.
4. Send your colleague the token, the day it ends, and the key of the space. They enter them under **Settings, Connections,
   Places to publish to**.

**When only your own network reaches your Confluence**, the relay publishes too. The space and the token stand in its file, and you send
your colleague nothing: [Publish to a Confluence in your network](/guides/connect-relay#publish-to-a-confluence-in-your-network).

**What Nexgile does there.** It makes pages under the home page of the space, and later changes only pages that it made itself. It
never deletes a page. When somebody changes one of these pages by hand, Nexgile brings the change back to the document as a
suggestion or a comment, and publishes again when it is decided; the page's history in Confluence keeps both. The check asks
what the account may do in each space that it sees (Confluence Cloud), or asks each of these spaces for a page without a title,
which Confluence never makes (Data Center). It runs when the account is entered, when somebody presses **Check now**, and once a
day before the first publication.

**How to stop it.** Take the account out of the space, or revoke its token. The pages stay.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One space:** take the account out of the space.
- **All spaces:** revoke the token, or switch the account off. With Confluence Cloud a revoked token can still work for up
  to 10 minutes.

In Nexgile, an Owner or Admin can pause the connection or remove it. When they remove it, Nexgile asks whether the copies
stay or are deleted too.

## For your firewall and your logs

- With Confluence Cloud, Nexgile calls your `.atlassian.net` address, `api.atlassian.com` and `api.media.atlassian.com`.
  With Data Center it calls only your own address. All calls use HTTPS.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
