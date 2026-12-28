# Connect Azure DevOps Boards to Nexgile Specs

This page is for the person who runs your Azure DevOps. A colleague asked you to let Nexgile Specs read the work items of some
of your projects. You make an application, or an account, that may only read the projects you choose, and send your colleague
what it signs in with. It takes about 15 minutes. You do not need an account at Nexgile.

It belongs to you. You choose its projects, and you can take it back at any time.

It works with **Azure DevOps Services**, whose address starts with `https://dev.azure.com/` or ends in `.visualstudio.com`. It
does not work with Azure DevOps Server, which you run yourself. In Nexgile a work item of Azure DevOps is called a **ticket**.

Your repositories are connected in another place and with other rights: see
[Connect Azure DevOps to Nexgile](/guides/connect-azure-devops). You can use the same application for both, but one that may
write to repositories can do more than reading tickets needs, so we suggest two.

## What it may do

In every chosen project it is in one group, and in no other project in any:

| Permission | Where you give it | Why it is needed |
| --- | --- | --- |
| `Readers` | The group of each project you choose, in the organisation's settings under **Users** | It lets the application or the account see this project and read its work items. It cannot change, add or delete anything. |

### What a personal access token may do

Only a token of a person has scopes. An application has none: what it may do is its groups, and nothing else. These are all
that Nexgile needs, and each only reads:

| Permission | Where you give it | Why it is needed |
| --- | --- | --- |
| `vso.project` | The scope **Project and Team (Read)** of the token | Finds the projects and their names. |
| `vso.work` | The scope **Work Items (Read)** of the token | Reads the work items with their comments, and the names of types, states and fields. |

Nexgile asks for nothing else. When it can do more than read, Nexgile shows a warning that names what is too much. When
changes are to go to Azure DevOps later, that needs [a second one](#a-second-one-that-may-write), and this one stays as it is.

## With an application and a certificate

We suggest this way. It belongs to no person, so it keeps working when somebody leaves, and the private key never goes to
Microsoft or Azure DevOps. Your organisation must be connected to your Microsoft Entra ID.

### 1. Make a certificate

On your computer, with OpenSSL (it is part of macOS, Linux and Git for Windows):

```
openssl req -x509 -newkey rsa:2048 -sha256 -days 365 -nodes -subj "/CN=Nexgile Specs" -keyout nexgile-key.pem -out nexgile-certificate.pem
```

In Git Bash on Windows, put `MSYS_NO_PATHCONV=1` in front of the command.

You get two files. `nexgile-certificate.pem` is for Microsoft and for your colleague. `nexgile-key.pem` is a secret: it is only
for your colleague. The number after `-days` says how long both work.

### 2. Register the application

1. Open the [Microsoft Entra admin center](https://entra.microsoft.com), then **App registrations** and **New registration**.
2. Name it `Nexgile Specs`, choose **Accounts in this organizational directory only**, leave the redirect address empty, and
   select **Register**.
3. Copy the **Application (client) ID** and the **Directory (tenant) ID** from its overview.
4. Open **Certificates & secrets**, **Certificates**, **Upload certificate**, and choose `nexgile-certificate.pem`.

Leave **API permissions** as they are: Azure DevOps does not look at them.

### 3. Add it to your organisation

1. Open your organisation in Azure DevOps, then **Organization settings**, **Users** and **Add users**.
2. Enter the name of the application and choose it. When it is not found, enter its **Object ID**. That is the one from
   **Enterprise applications** in Microsoft Entra, not the one from App registrations.
3. Choose the access level **Stakeholder**, which costs nothing and opens the work items, or **Basic**.
4. Choose the projects, and the group **Readers**. Select **Add**.

Microsoft describes this in
[Use service principals and managed identities in Azure DevOps](https://learn.microsoft.com/en-us/azure/devops/integrate/get-started/authentication/service-principal-managed-identity).

## With an application and a client secret

It is one step less, but the secret is a kind of password that also travels to Microsoft at each sign-in. Do the steps above
without the certificate. In step 2, open **Certificates & secrets**, **Client secrets**, **New client secret**, and copy its
**Value** at once, because Microsoft shows it only then. The **Secret ID** beside it is not the secret.

## With a personal access token

Only when your company does not let you register an application. The token belongs to a person, and it stops when the person
leaves, so make a user of its own for it. Add this user as in step 3, with the group **Readers**.

Sign in as this user. Open **User settings**, **Personal access tokens**, **New Token**. Choose the one organisation, the day
it ends, and **Custom defined** scopes: **Project and Team (Read)** and **Work Items (Read)**. When you do not see the first,
select **Show all scopes**. Copy the token: Azure DevOps shows it once.

Microsoft describes this in
[Use personal access tokens](https://learn.microsoft.com/en-us/azure/devops/organizations/accounts/use-personal-access-tokens-to-authenticate).

## Some work items must stay hidden

Azure DevOps gives rights on work items by **area**. When some areas hold work items that not everybody in Nexgile may read,
open **Project settings**, **Boards**, **Project configuration**, **Areas**, then **Security** of the area, and set
**View work items in this node** to **Deny** for the application or the account. Nexgile then never sees them, and does not
know that there are any.

## Service hooks, when your colleague asks for them

Nexgile asks your Azure DevOps every few minutes what changed. With service hooks, Azure DevOps tells it at once. They are not
needed: nothing is lost without them. Your colleague sends you an address and a header with a secret, the way your company sends
passwords. You need to be an administrator of the project.

1. In the project, open **Project settings**, **Service hooks**, **Create subscription**, and choose **Web Hooks**.
2. Choose the event **Work item created**, and leave the filters as they are.
3. Enter the **URL**, and under **HTTP headers** the line that your colleague sent. It starts with `X-Nexgile-Secret:`.
4. Set **Resource details to send** to **Minimal**, and **Messages to send** and **Detailed messages to send** to **None**. Then no
   text of a work item leaves Azure DevOps with a message.
5. Select **Finish**. Do the same for **Work item updated**, **Work item deleted**, **Work item restored** and
   **Work item commented on**. For **Work item updated**, set **Resource details to send** to **All**: the message then says who
   changed the work item, which Nexgile needs when a tag may start an agent. Nexgile keeps nothing else of the message.
6. Change a work item: your colleague's page then says that a message came.

Nexgile takes only the number of the work item from a message, and then reads it as always. A message without the secret is
refused. Whoever may see the service hooks of the project can read the secret there: all it opens is that Nexgile reads a work
item again. To stop it, delete the five subscriptions.

**Letting Nexgile make them.** For that the application or the account needs the permissions **View subscriptions** and
**Edit subscriptions**, which only administrators of the project have at the start. That is much more than reading needs. We
suggest to make them by hand.

## Send your colleague three things

1. The address of your organisation, such as `https://dev.azure.com/contoso`.
2. For an application: the tenant, the application ID, and the text of the two files or the client secret with the day it ends.
   For a token: the token and the day it ends. Send it the way your company sends passwords, not in an email or a chat.
3. The names of the projects you opened.

Your colleague enters them in Nexgile under **Settings, Connections**. Nexgile tries them at once and says what does not work,
for example that it has no access to one of the projects. Then delete `nexgile-key.pem`, or keep it where your company keeps
such keys.

## A second one that may write

Only when your colleague asks for one. With it, a change that is made in Nexgile gets to the work item: its state, who it is
assigned to, the title, the description, the priority, the due date or the tags, as your colleague chose. The first one stays as
it is and goes on reading.

Make it like the first one, with these differences:

1. **A name that says what it is**, such as `Nexgile Specs (writes)`. Everybody in Azure DevOps sees the changes under this name.
2. **Its access level is Basic.** With Stakeholder it could not add a tag that is new in the project.
3. **Its rights**, only in the projects that your colleague names. The group **Contributors** has the first one, with rights on
   repositories and more. To give less, leave it in **Readers** and allow this one permission for it under **Project settings**,
   **Boards**, **Project configuration**, **Areas**, **Security**:

   | Right | What for |
   | --- | --- |
   | **Edit work items in this node** | It changes and makes work items, and says in a comment when it puts a field right that somebody changed there |
   | `vso.work_write` | Only for a token: the scope **Work Items (Read & write)**, instead of **Work Items (Read)** |

   It needs no right to delete, and it must not administer the project.

The rules of your process count for it too: a change that they do not allow is not done, and your colleague reads why. Nexgile
never bypasses a rule. It sends at most one change at a time for a project. **To stop it**, delete its secret or token, or take
it out of the project; reading goes on. Your colleague can also press **Stop** at any time.

## What the check does

When a connection is made, and each time somebody presses **Check now**, Nexgile

- signs in, with an application at Microsoft first,
- reads the name of each chosen project and the names of its work item types, or the list of the projects when none was named,
- with a token, makes one small call for each scope, so that it can name one that is missing,
- asks Azure DevOps to look at a new work item without saving it, to find out from the answer whether it could write. No work
  item is made.

## What Nexgile keeps, and for how long

- **The private key with its certificate, the client secret or the token.** Encrypted with a key of your organisation. The app
  never shows it again, also not to your colleague; the service uses it only to sign in. It is deleted when the connection is
  removed.
- **The address of the organisation, the tenant, the application ID, and the names of the chosen projects**, until the
  connection is removed.
- **Copies of the work items of the projects that your colleagues choose**: the title, the description, the type, the state,
  the priority, tags, the area and the iteration, dates, links to other work items, the names of the person who made it and of
  the one it is assigned to, the changes of its state, the acceptance criteria and the steps to reproduce, and the fields of your
  own that your colleagues pick. Logged work is not copied.
- **Comments of these work items**: the text, the name of who wrote it and the dates. Your colleagues can turn them off.
- **Attached files**: the name, the size, who attached it and when. The file itself is fetched only when one of your colleagues,
  or the agent for them, needs it, and is then one of their knowledge files.
- The copies stay until somebody deletes them or removes the connection with its copies.
- Backups hold what was deleted for 35 days more.

A work item in whose text something looks like a password or a key is copied without its text, and such a comment is not copied.

**Who can read the copies:** everybody who may read the Nexgile project they were copied to. Who may open a work item in Azure
DevOps is not taken over, and neither are the rights on its area. So choose only projects whose work items all of these people may
read, or hide some [by their area](#some-work-items-must-stay-hidden).

- **The second one**, when your colleague gave one that may write, in the same way. It is used only to change work items, and is
  deleted when your colleague deletes it or removes the connection.

Nexgile writes to your Azure DevOps only with this second one, and only after your colleague pressed **Start**. Without it
Nexgile changes no work item.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One project:** take the application or the account out of the project's groups.
- **All projects:** remove it from the organisation's **Users**, revoke the token, or delete the application in Microsoft Entra
  ID. A sign-in that was made before can still work for up to one hour in the last case.

In Nexgile, an Owner or Admin can pause the connection or remove it. When they remove it, Nexgile asks whether the copies stay
or are deleted too.

## For your firewall and your logs

- Nexgile calls `dev.azure.com`, and with an application `login.microsoftonline.com`, all with HTTPS.
- With service hooks, Azure DevOps calls the address of Nexgile that your colleague sent you, with HTTPS.
- It reads a project once completely, 200 work items or fewer in a call, and later only what changed: every hour, or every 5
  minutes while your colleagues keep work items and tickets in step.
- Azure DevOps allows each application or account a certain amount of work in five minutes. When it asks Nexgile to go slower,
  Nexgile waits as long as it is told, and what your colleagues do in Azure DevOps is not slowed down.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
