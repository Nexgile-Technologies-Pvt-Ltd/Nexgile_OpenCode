# Connect Azure DevOps to Nexgile

This page is for the person who runs your Azure DevOps. You make an application in your Microsoft Entra ID that may use the
repositories you choose, add it to your organisation like a new colleague, and connect it in Nexgile. It takes about 15
minutes. No person's password or token is needed.

The application belongs to you. You choose its projects and what it may do there, and you can take it back at any time
without Nexgile.

It works with **Azure DevOps Services**, whose address starts with `https://dev.azure.com/` or ends in `.visualstudio.com`.
It does not work with Azure DevOps Server, which you run yourself, and not with repositories of the kind TFVC.

This is for **repositories**. Work items are read with a sign-in of their own:
[Connect Azure DevOps Boards](../specs/connect-azure-boards.md).

## What you need

- An organisation of Azure DevOps that is connected to your Microsoft Entra ID. You see it in the organisation's settings
  under **Microsoft Entra**.
- Somebody who may register an application in Microsoft Entra ID. In many companies that is an administrator.
- Somebody who may add users to the organisation: its owner, or a member of **Project Collection Administrators**.
- One licence with the access level **Basic**. An application needs one like a person does.
- An Owner or Admin of your organisation in Nexgile.

## What the application may do

| Permission | Where you give it | Why it is needed |
| --- | --- | --- |
| Access level **Basic** | Azure DevOps, the organisation's settings, **Users** | An application with the access level Stakeholder sees no repository. |
| Member of a project: group **Contributors** | Azure DevOps, with the user, for each project you choose | It reads the project's repositories, and may push branches and open pull requests. |
| Or member of a project: group **Readers** | The same place, instead of Contributors | It reads the project's repositories, and nothing that Nexgile does changes them. |

It needs no permission in Microsoft Entra ID: leave **API permissions** of the application as they are. Nexgile lists every
repository of the projects that the application is in, and no other. To leave out one repository of a project, deny the
application **Read** in that repository's security settings.

## With a certificate

We suggest this way. The private key never goes to Microsoft or Azure DevOps, so nobody can read it there.

### 1. Make a certificate

On your computer, with OpenSSL (it is part of macOS, Linux and Git for Windows):

```
openssl req -x509 -newkey rsa:2048 -sha256 -days 365 -nodes -subj "/CN=Nexgile" -keyout nexgile-key.pem -out nexgile-certificate.pem
```

In Git Bash on Windows, put `MSYS_NO_PATHCONV=1` in front of the command.

You get two files. `nexgile-certificate.pem` is for Microsoft and for Nexgile. `nexgile-key.pem` is a secret: it is only for
Nexgile. The number after `-days` says how long both work. A certificate that your own certificate authority made works as
well, when its key is an RSA key with 2,048 bits or more and has no password.

### 2. Register the application

1. Open the [Microsoft Entra admin center](https://entra.microsoft.com), then **App registrations** and **New registration**.
2. Name it `Nexgile`, choose **Accounts in this organizational directory only**, leave the redirect address empty, and select
   **Register**.
3. Copy the **Application (client) ID** and the **Directory (tenant) ID** from its overview.
4. Open **Certificates & secrets**, **Certificates**, **Upload certificate**, and choose `nexgile-certificate.pem`.

### 3. Add it to your organisation

1. Open your organisation in Azure DevOps, then **Organization settings**, **Users** and **Add users**.
2. Under **Users or Service Principals**, enter the name of the application and choose it. When it is not found, enter its
   **Object ID**. That is the one from **Enterprise applications** in Microsoft Entra, not the one from App registrations.
3. Choose the access level **Basic**, the projects, and the group **Contributors** (or **Readers**).
4. Take out the tick at **Send email invites**, because nobody reads the application's mail, and select **Add**.

Microsoft describes this in
[Use service principals and managed identities in Azure DevOps](https://learn.microsoft.com/en-us/azure/devops/integrate/get-started/authentication/service-principal-managed-identity).

### 4. Connect it in Nexgile

An Owner or Admin opens **Settings**, **Git**, **Connect Azure DevOps** and enters

- the address of the organisation, such as `https://dev.azure.com/contoso`,
- the tenant and the application ID from step 2,
- the whole text of the two files from step 1.

Nexgile tries it at once and says what does not work yet. Then delete `nexgile-key.pem`, or keep it where your company keeps
such keys.

## With a client secret

It is one step less, but the secret is a kind of password that also travels to Microsoft at each sign-in. Do the steps above
without the certificate. In step 2, open **Certificates & secrets**, **Client secrets**, **New client secret**, and copy its
**Value** at once, because Microsoft shows it only then. The **Secret ID** beside it is not the secret. Enter the value and
the day it ends in Nexgile.

## With a personal access token

Only when your company does not let you register an application. The token belongs to a person: what Nexgile does shows under
this person's name, it may do what this person may, and it stops when the person leaves.

In Azure DevOps, open **User settings**, **Personal access tokens**, **New Token**. Choose the one organisation, the day it
ends, and the scope **Code (Read)**, or **Code (Read & write)** when Nexgile is to push. Copy it and enter it in Nexgile
with the same day.

## What works

- Nexgile lists the repositories of the chosen projects with their branches, and you can add them to a project in Specs.
- The list is read again every 6 hours, and when somebody presses **Refresh list**. A repository or project that got another
  name stays the same one in Nexgile.

- Specs go to a repository as a pull request, with one commit on a new branch whose name starts with `nexgile/specs/`. While
  that pull request is open, the next export adds a commit to it. Specs that were changed in the repository come back with
  an import.
- Links from design documents to code are checked against the default branch, with the lines they name. When a file moved, its
  new place is suggested. The path search, the code coverage and the evidence of rules work as well.
- An urgent fix can be recorded with the address of its pull request, and the spec's draft is written after the merge.

Names may have spaces and letters of any language, as in `contoso/Rückgaben & Zahlung/Order service`. Nexgile writes a
repository as organisation, project and repository, with a slash between them.

Not yet: opening these repositories in a workspace, and what starts by itself when somebody pushes or opens a pull request
(new checks of the links, automations, and checks of pull requests against the specs). It follows in the next version.

### What each part needs

| Part | The application needs |
| --- | --- |
| Links to code, the path search, coverage, imports | **Read** (Readers have it) |
| Exports | **Contribute**, **Create branch** and **Contribute to pull requests** (Contributors have them) |

When one is missing, Nexgile names it as Azure DevOps does. An export never pushes to an existing branch of yours: branch
policies on `main` stay as they are, and a person completes the pull request.

## What the check does

When a connection is made, when its credential is replaced, and once a day, Nexgile

- signs in at Microsoft with the certificate, the secret or the token,
- asks Azure DevOps who it is in the organisation, and which access level it has,
- reads the list of the repositories that it may see,
- asks for each of them whether it may push there. Nothing is written to find that out.

It says the first thing that is missing:

| What Nexgile says | What to do |
| --- | --- |
| Microsoft knows no tenant with this ID or name | Compare the **Directory (tenant) ID** in the application's overview |
| This tenant has no app with this ID | Compare the **Application (client) ID**, not the Object ID |
| Microsoft refused the secret | Enter the **Value** of the client secret, not its ID, or make a new one |
| It is not the certificate that was uploaded | Upload the certificate that belongs to the key you entered |
| A Conditional Access policy blocks the application | An administrator of Microsoft Entra ID allows it in the policy for workload identities |
| The tenant does not use Azure DevOps | Enter the tenant that the organisation's settings show under **Microsoft Entra** |
| The application is not a user of the organisation | Do step 3 |
| Its access level is Stakeholder | Change it to **Basic** in the organisation's settings under **Users** |
| It can read no repository | Add it to a project, as in step 3 |

## How many repositories

One connection lists 2,000 repositories at most. When the application sees more, Nexgile keeps the ones it has listed already
and fills up with the first ones by name, and says so. To choose which ones are listed, put the application only into the
projects that you need, or make a second application for other projects.

A repository may have any number of files. A file over 512 KB is never read: Azure DevOps says how large a file is before
Nexgile asks for it.

Azure DevOps allows each application a certain amount of work in five minutes. When it asks Nexgile to go slower, Nexgile
waits as long as it is told, and what your colleagues do in Azure DevOps is not slowed down.

## When the credential ends

A certificate says itself when it ends. For a secret or a token, Nexgile knows the day that was entered. The Owners and Admins
in Nexgile get a message 14 days and 3 days before, and one when the sign-in no longer works. To replace it, make a new
certificate or secret, add it to the application beside the old one, and choose **Replace sign-in** under
**Settings**, **Git** in Nexgile. The old one stays in use until the new one works. Then delete the old one in Microsoft
Entra ID.

## What Nexgile keeps, and for how long

- **The private key with its certificate, the client secret or the token.** Encrypted with a key of your organisation. The app
  never shows it again; the service uses it only to sign in. It is deleted when the connection is removed.
- **The address of the organisation, the tenant, the application ID and the day the credential ends**, until the connection is
  removed.
- **The list of the repositories**: the names of the projects and repositories, the default branch, whether a project is
  public, and whether the application may push.
- Backups hold what was deleted for 35 days more.

Everybody in your organisation in Nexgile sees the list of the repositories, also people who cannot open them in Azure DevOps.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One project:** take the application out of the project's groups.
- **All projects:** remove the application from the organisation's **Users**, or delete it in Microsoft Entra ID. A sign-in that
  was made before can still work for up to one hour in the second case.

In Nexgile, an Owner or Admin can remove the connection under **Settings**, **Git**. That deletes the credential there. The
application stays in your Microsoft Entra ID until you delete it.

## For your firewall and your logs

- Nexgile calls `login.microsoftonline.com`, `dev.azure.com` and `vsaex.dev.azure.com`, all with HTTPS. Azure DevOps calls
  nothing at Nexgile.
- In Microsoft Entra ID you find its sign-ins under **Sign-in logs**, **Service principal sign-ins**, and in Azure DevOps what it
  did under **Auditing**, with the name of the application.
- Its requests carry the `User-Agent` `nexgile-platform`.
