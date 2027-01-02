# Connect Azure DevOps to Nexgile

This page is for the person who runs your Azure DevOps. You make an application in your Microsoft Entra ID that may use the
repositories you choose, add it to your organisation like a new colleague, and connect it in Nexgile. It takes about 15
minutes. No person's password or token is needed.

The application belongs to you. You choose its projects and what it may do there, and you can take it back at any time
without Nexgile.

It works with **Azure DevOps Services**, whose address starts with `https://dev.azure.com/` or ends in `.visualstudio.com`.
It does not work with Azure DevOps Server, which you run yourself, and not with repositories of the kind TFVC.

This is for **repositories**. Work items are read with a sign-in of their own:
[Connect Azure DevOps Boards](/guides/connect-azure-boards).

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

### 5. Let Azure DevOps tell Nexgile what happens

Without this step, Nexgile looks every 15 minutes whether somebody pushed to a default branch. With it, Nexgile knows at once,
for every branch, and it can check pull requests against the specs. It needs a member of the group **Project Administrators**
in each project.

1. In Nexgile, an Owner or Admin opens **Settings**, **Git**, chooses **Service hooks** at the connection and then
   **Make a password**. Nexgile shows an address, a user name and a password. The password is shown only this once.
2. In Azure DevOps, open the project, then **Project settings**, **Service hooks**, **Create subscription**, and choose
   **Web Hooks**.
3. Choose the event **Code pushed**. Leave the filters at **[Any]**, so that it is for all repositories of the project.
4. On the next page, enter the **URL**, the **Basic authentication username** and the **Basic authentication password** that
   Nexgile shows, leave **Resource details to send** at **All**, and select **Finish**.
5. Do the same for the events **Pull request created** and **Pull request updated**. If Nexgile reviews your pull requests, do it for
   **Pull request commented on** as well: `/nexgile fix` under a comment is then answered at once.
   Commands in comments (`/nexgile` and a task) do not work without this event. Tasks that wait for a comment
   start at once with it, and with the next look after 15 minutes without it.
6. Repeat steps 2 to 5 in each project whose repositories you use in Nexgile.

Azure DevOps sends a test when you select **Test** in that form. The test is about a repository that does not exist, so Nexgile
takes it and does nothing else.

Enter the password only as the **Basic authentication password**, not as an HTTP header: everybody who may see the
subscription can read its headers, but not this password. When you lose it, choose **Service hooks** in Nexgile again and make
a new one. The old one stops working at once, so enter the new one in every subscription.

Microsoft describes the form in
[Create a service hook for Azure DevOps with Web Hooks](https://learn.microsoft.com/en-us/azure/devops/service-hooks/services/webhooks).

## With a client secret

It is one step less, but the secret is a kind of password that also travels to Microsoft at each sign-in. Do the steps above
without the certificate. In step 2, open **Certificates & secrets**, **Client secrets**, **New client secret**, and copy its
**Value** at once, because Microsoft shows it only then. The **Secret ID** beside it is not the secret. Enter the value and
the day it ends in Nexgile.

## With a personal access token

Only when your company does not let you register an application. The token belongs to a person: what Nexgile does shows under
this person's name, it may do what this person may, and it stops when the person leaves.

In Azure DevOps, open **User settings**, **Personal access tokens**, **New Token**. Choose the one organisation, the day it
ends, and the scope **Code (Read)**, or **Code (Read & write)** when Nexgile is to push. With **Build (Read)** and **Test
Management (Read)** Nexgile also says why a check of a pull request failed. Copy the token and enter it in Nexgile with the same
day.

Azure DevOps tells Nexgile what the person may do, not which scope their token has. So the connection says "Can read, and
push if the token has the scope Code (Read & write)" when the person may push.

## Commits in the name of people

What agents commit is in the name of Nexgile's bot. Where your organisation has chosen under **Settings**, **Git** that the person's name stands on
commits and pull requests, people link their own account at Azure DevOps. For that Azure DevOps has to know Nexgile as an application. An Owner or Admin of Nexgile sees the
steps under **Sign-in at your other Git servers**, with the address that the application needs. It ends with `/api/v1/git/people/callback`.

1. In the [Microsoft Entra admin center](https://entra.microsoft.com), open **App registrations** and **New registration**. Make one of its own for
   this, beside the one that the connection signs in with. Choose **Accounts in this organizational directory only**, and as **Redirect URI** the
   platform **Web** with the address.
2. Copy the **Application (client) ID** and the **Directory (tenant) ID** from its overview.
3. Under **API permissions**, select **Add a permission**, **Azure DevOps**, **Delegated permissions**, and choose `vso.code_write`. Where your tenant
   does not let people consent themselves, an administrator selects **Grant admin consent**.
4. Under **Certificates & secrets**, make a client secret and copy its value. Note the day it ends: people cannot sign in, and what they linked
   stops working, until a new one is entered in Nexgile.
5. Enter all three in Nexgile and select **Check and save**.
6. Each person opens **Account**, **Git accounts** in Nexgile, and selects **Link** beside your organisation.

Microsoft describes it in
[Build Azure DevOps integrations with Microsoft Entra OAuth apps](https://learn.microsoft.com/en-us/azure/devops/integrate/get-started/authentication/entra-oauth).

Nexgile keeps the application's secret and each person's access encrypted, and no workspace has them. An access can never do more than the person
may, and it is deleted when they unlink their account. Microsoft has no way to
end it there sooner: the last one still lives for an hour at most. People can also take the right away at
[My Apps](https://myapps.microsoft.com). Nothing is pushed in a person's name to a branch with a
policy that blocks, also when this person could pass by it: a pull request is the way there.

## What works

- Nexgile lists the repositories of the chosen projects with their branches, and you can add them to a project in Specs.
- The list is read again every 6 hours, and when somebody presses **Refresh list**. A repository or project that got another
  name stays the same one in Nexgile. With the [service hooks](#5-let-azure-devops-tell-nexgile-what-happens), a new default
  branch counts from the first push after the change.

- Specs go to a repository as a pull request, with one commit on a new branch whose name starts with `nexgile/specs/`. While
  that pull request is open, the next export adds a commit to it. Specs that were changed in the repository come back with
  an import.
- Links from design documents to code are checked against the default branch, with the lines they name. When a file moved, its
  new place is suggested. The path search, the code coverage and the evidence of rules work as well.
- An urgent fix can be recorded with the address of its pull request, and the spec's draft is written after the merge.
- A workspace opens these repositories: the agent and the people in it clone, pull, commit and push. The thread shows its pull
  request with its state, its checks and its reviews. It opens one, and completes it when a person selects **Merge it**. Branch
  policies always count: Nexgile never overrides one, and says which one is not met. Git works over HTTPS there, not over SSH;
  submodules whose address is one for SSH are read as well, when their repository is in this connection too.
- **Your team's template.** The description of a pull request that Nexgile opens follows your team's template: `pull_request_template.md` in `.azuredevops`, `.vsts`, `docs` or the root of the repository, or the one for the
  target branch in `pull_request_template/branches`.
- **Later work.** When the thread pushes again and reports, for example after a comment of a colleague, Nexgile adds the summary of that report to the description of the
  pull request. A description that people wrote anew stays as it is.
- **Comments of a review.** What a colleague writes on the pull request of a thread reaches its agent, which repairs what is clear, pushes, and answers each comment
  where it stands. Every answer ends with "Written by Nexgile OpenCode.". Who wrote the comment resolves the conversation; an agent never does. A comment of
  the agent that answers nobody is closed from the start, so that it does not hold the completion where every comment must be resolved.
- **Why a job failed.** The card of a pull request names the failed jobs of its newest builds in Azure Pipelines, with a link to
  each, and **Show log** opens the lines around the failure. **Fix CI** gives the agent the same lines, and the agent can ask for more
  of a log. A job that may fail (`continueOnError`) is left out. Passwords, tokens and keys that Nexgile knows by their form are
  hidden. Without the permission the card names it, and the rest works as before.
- A push refreshes the code search, checks the links to code again and starts the automations that wait for it: at once with
  the [service hooks](#5-let-azure-devops-tell-nexgile-what-happens), and within 15 minutes without them, then only for the
  default branch.
- **Work items follow their pull requests.** A pull request that names a work item, such as `SHOP-12`, is linked to it, and the item
  moves with it. With the service hooks at once, and without them within an hour.
- Drift checks compare a pull request with the specs that it is linked to. The result is a status on the pull request with the
  name **Nexgile drift check** and one comment. To make it a condition for completing a pull request, add a **Status check** in
  the branch policies and choose that status. It needs the service hooks. Pull requests from forks are not checked.
- **Automatic review.** Where an Owner or Admin switched it on under **Settings**, **Git**, Nexgile reads each pull request and writes what it
  finds beside the lines, a summary, and the status `nexgile/review`. It never approves and never completes one. To make it a condition,
  add a **Status check** in the branch policies and choose that status. With the service hooks it begins at once, and without them
  within 5 minutes. This was tried with a made-up Azure DevOps, not yet with a real one.

Names may have spaces and letters of any language, as in `contoso/Rückgaben & Zahlung/Order service`. Nexgile writes a
repository as organisation, project and repository, with a slash between them.

### What each part needs

| Part | The application needs |
| --- | --- |
| Links to code, the path search, coverage, imports | **Read** (Readers have it) |
| Exports, and workspaces that push and open pull requests | **Contribute**, **Create branch** and **Contribute to pull requests** (Contributors have them) |
| Why a job of a build failed | **View builds** (Readers have it); a personal access token also needs the scopes **Build (Read)** and **Test Management (Read)** |
| Drift checks on pull requests | **Contribute to pull requests**, and the service hooks |
| The automatic review of pull requests | **Contribute to pull requests** |
| Answers of an agent to the comments of a review | **Contribute to pull requests** |
| Commands in comments (`/nexgile` and a task) that change code | **Contribute**, **Contribute to pull requests**, and the service hook **Pull request commented on** |
| Tasks that wait for what happens in a repository | **Read**; for builds **View builds**, for deployments **View** on the environments, for work items **View work items in this node**; a personal access token also needs **Build (Read)**, **Environment (Read & manage)** and **Work Items (Read)** |

When one is missing, Nexgile names it as Azure DevOps does. An export never pushes to an existing branch of yours: branch
policies on `main` stay as they are, and a person completes the pull request.

## What the check does

When a connection is made, when its credential is replaced, and once a day, Nexgile

- signs in at Microsoft with the certificate, the secret or the token,
- asks Azure DevOps who it is in the organisation, and which access level it has,
- reads the list of the repositories that it may see,
- asks for each of them whether it may push there, and in the first project whether it may see the builds. Nothing is written to find
  that out.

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
- **The password of the service hooks**, only as a fingerprint that it cannot be read from.
- **What a service hook sends** (who pushed what, the pull request with its title and description), until it is processed, at
  most 7 days.
- **The repositories that a workspace has open**, on its own disk, until the workspace is deleted.
- Backups hold what was deleted for 35 days more.

Everybody in your organisation in Nexgile sees the list of the repositories, also people who cannot open them in Azure DevOps.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One project:** take the application out of the project's groups.
- **All projects:** remove the application from the organisation's **Users**, or delete it in Microsoft Entra ID. A sign-in that
  was made before can still work for up to one hour in the second case.

In Nexgile, an Owner or Admin can remove the connection under **Settings**, **Git**. That deletes the credential there. The
application stays in your Microsoft Entra ID until you delete it.

Connect the same place again, and its repositories are back in the projects and workspaces that used them. To give a
connection another sign-in, press **Replace sign-in** instead: then nothing is interrupted.

## For your firewall and your logs

Nexgile calls three hosts, all with HTTPS on port 443:

| Host | Who calls it | What for |
| --- | --- | --- |
| `login.microsoftonline.com` | The Nexgile service | The sign-in of the application |
| `vsaex.dev.azure.com` | The Nexgile service | The access level of the application |
| `dev.azure.com` | The Nexgile service, and workspaces that have a repository of Azure DevOps | Git, files, pull requests, branch policies |

- With the service hooks, Azure DevOps calls Nexgile, at the address that Nexgile showed for them. Nothing else in Azure DevOps
  calls Nexgile.
- In Microsoft Entra ID you find its sign-ins under **Sign-in logs**, **Service principal sign-ins**, and in Azure DevOps what it
  did under **Auditing**, with the name of the application.
- The requests of the service carry the `User-Agent` `nexgile-platform`. Those of a workspace carry `nexgile-runner`, or `git/` with
  its version when they come from Git.
