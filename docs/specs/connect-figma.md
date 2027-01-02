# Connect Figma to Nexgile Specs

This page is for the person who looks after Figma in your company. A colleague asked you to let Nexgile Specs read some of
your design files, so that a requirement can show the screen it describes and say when the screen changed. You make a token
for an account that may only look at these files, and send it to your colleague. It takes about 10 minutes. You do not need an
account at Nexgile.

The account belongs to you. You choose the files it sees, and you can take the token back at any time.

## What the account may do

| Permission | Where you give it | Why it is needed |
| --- | --- | --- |
| `can view` | In Figma, on each file, or on a project or team with these files | It lets the account see the files. It cannot change, add or delete anything. |
| `file_content:read` | In Figma, as a scope of the token | Reads the texts and the parts of a frame that somebody added to a requirement, and gets its picture. |
| `file_metadata:read` | In Figma, as a scope of the token | Reads the name of a file and when it was changed last, so that its frames are read only then. |

Nexgile needs nothing else. Please do not add other scopes that end in `:write`. When the token can do more than Nexgile
needs, Nexgile shows a warning that names what is too much.

### One right more, when Figma should say itself what changed

Nexgile asks Figma once a day whether a file was changed. With a webhook, Figma says so itself, about half an hour after
the last change. Nothing is missing without it, and no check asks for it. For it, the account needs two things more:

| Right | Where you give it | Why |
| --- | --- | --- |
| `webhooks:write` | In Figma, as a scope of the token | Nexgile makes one webhook for each file that a project uses, looks after it once a week, and takes it away with the file. |
| `can edit` | In Figma, on each file | Figma lets only somebody who can edit a file make a webhook for it. |

With **can edit** the account could change the file in Figma itself. The token could not: Figma has no scope that changes
what a file shows. We suggest to begin without the webhook.

With the scope `webhooks:read` as well, Nexgile finds the webhook that it made when Figma's answer got lost on its way. Without it, such a
webhook stays in Figma, where a file has room for three. What it sends is refused.

## Which account

Make an account of its own, such as `nexgile-specs@contoso.com`, and invite it to your team. An account that belongs to no
person keeps working when somebody leaves.

**Give it a Dev or a Full seat.** Figma lets an account with a View or a Collab seat read a frame only about 20 times a
month, which is enough for a small trial and not for work. With a Dev or a Full seat it is 10 times a minute or more, by
your plan. Figma lists the numbers in [Rate limits](https://developers.figma.com/docs/rest-api/rate-limits/).

Use this account for nothing else: Figma counts all calls of an account together.

## Make the token

1. In Figma, open each file that your colleague named, select **Share**, and invite the account with **can view**. To open
   many files at once, invite it to their project or team in the same way.
2. Sign in to Figma as the account.
3. In the file browser, open the account menu at the top left, select **Settings**, and open **Security**.
4. Under **Personal access tokens**, select **Generate new token**. Give it a name such as `Nexgile Specs`, and the day it
   ends. Figma allows 90 days at most.
5. Choose the scopes of the first table above, and no others.
6. Generate the token and copy it. Figma shows it once.

Figma describes this in
[Manage personal access tokens](https://help.figma.com/hc/en-us/articles/8085703771159-Manage-personal-access-tokens).

**Put a new token in before the old one ends.** Your colleague sees in Nexgile, 30 days before, that it ends. Make a new one
in the same way and send it. Nothing that Nexgile read is lost in between.

If your company's plan does not allow personal access tokens, an administrator of your organisation in Figma can allow them.

## Send your colleague three things

1. The token and the day it ends. Send it the way your company sends passwords, not in an email or a chat.
2. The links of the files that the account sees, such as `https://www.figma.com/design/…`.
3. Whether the token may make webhooks.

Your colleague enters the token in Nexgile under **Settings, Connections**, and chooses the files in the settings of a
project. Nexgile tries them at once and says what does not work, for example that the account does not see a file.

## What the check does

When a connection is made, and each time somebody presses **Check now**, Nexgile

- signs in with the token,
- makes one small call for each scope, so that it can name one that is missing. These calls ask for a file that does not
  exist, so none of your files is opened,
- asks Figma to add a comment and a link to that file that does not exist, to find out from the answer whether the token
  could write. Nothing is written. You may see these requests in your logs.

## What Nexgile keeps, and for how long

- **The token.** Encrypted with a key of your organisation. The app never shows it again, also not to your colleague;
  the service uses it only to sign in. It is deleted when the connection is removed.
- **The names and the links of the chosen files**, until they are taken off the project.
- **Of each frame that somebody added to a requirement:** its name, its texts, the names, states and sizes of its parts, and
  one picture of it. Of the rest of the file nothing is kept, and neither are comments, the history of the file, or the
  names of the people who worked on it. Of the older versions of a frame, only the one that a requirement rests on is kept,
  so that the two pictures can be compared. A frame that no requirement shows any more is deleted within two days.
- Backups hold what was deleted for 35 days more.

**Who can read the copies:** everybody who may read the Nexgile project that the file was chosen for, also people who have
no account in Figma. Who may open a file in Figma is not taken over. So choose only files that all of these people may
see. Nobody else sees the pictures, also not with their address.

Nexgile changes nothing in Figma, except for the webhooks described above.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One file:** take the account out of the file in Figma.
- **All files:** revoke the token in the settings of the account, or remove the account from your team.

In Nexgile, an Owner or Admin can take a file off a project, pause the connection or remove it. When they remove it, Nexgile
asks whether the copies stay or are deleted too.

## For your firewall and your logs

- Nexgile calls `api.figma.com`, and for the pictures the address that Figma gives, which is one of Figma's or of its
  storage at Amazon (`amazonaws.com`). All calls use HTTPS.
- With a webhook, Figma calls the address of Nexgile, with HTTPS. The message carries a password that only Figma and
  Nexgile know, and one with a wrong password is refused. Nexgile takes from it only that the file changed.
- It asks once a day for each file whether it changed, and reads the frames only then, many in one call. When Figma answers
  that it is asked too often, Nexgile waits as long as it is told, and says so in the project.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
