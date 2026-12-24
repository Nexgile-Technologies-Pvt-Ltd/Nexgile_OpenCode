# Connect SharePoint to Nexgile Specs

This page is for the person who runs your Microsoft 365. A colleague asked you to let Nexgile Specs read files on some of
your SharePoint sites. You make one app in your own tenant, give it the right to read the sites you choose, and send
your colleague four things. It takes about 15 minutes. You do not need an account at Nexgile.

The app belongs to you. You choose its sites, you can see each of its sign-ins, and you can switch it off at any time.

## What the app may do

| Permission | Where you give it | Why it is needed |
| --- | --- | --- |
| `Sites.Selected` | Microsoft Entra, as an application permission of Microsoft Graph | It lets the app ask Microsoft for a site. On its own it opens no site at all. |
| `read` | On each site you choose, as the app's role there | It lets the app read the names and the contents of the files, the lists and the pages on this site. It cannot change, add or delete anything. |

That is enough to copy files (only a second app may write, when you want to
[publish approved specs](#publish-approved-specs)). Please do not add `Sites.Read.All`, `Files.Read.All` or a permission with `Write` or
`FullControl` in its name: each of them opens every site or lets the app change files. When the app has more than it
needs, Nexgile shows a warning that names what is too much.

### When the same people are to read the copies

Your colleague chooses who reads the copies of a library: people whom they name, everybody on the project, or **the same people
as in SharePoint**. Only the last one needs more, because Microsoft tells a weaker app nothing about who else may open a file.
Ask your colleague whether they want it. If not, skip this table: without it, such copies stay closed to everybody.

| Right for permissions | Where you give it | Why it is needed |
| --- | --- | --- |
| `fullcontrol` | On each site you choose, in place of `read` | With this role alone, Microsoft tells an app everybody who may open a file. The role could also change files and permissions. Nexgile never does, and calls nothing that would. |
| `GroupMember.ReadBasic.All` | Microsoft Entra, as an application permission of Microsoft Graph | Reads who is in a group that may open a file. |
| `User.ReadBasic.All` | Microsoft Entra, as an application permission of Microsoft Graph | Reads the name and the email address of these people, so that Nexgile finds the same person among your colleagues. |
| `Sites.Selected` of SharePoint | Microsoft Entra, as an application permission of the API called SharePoint | Reads who is in the groups of a site, such as "Handbook Members". Microsoft allows it only to an app that signs in with a certificate. |

You can give `fullcontrol` on one site and `read` on another.

One more is only for files that are shared with your whole company: by a link for people in your organisation, or with "Everyone except
external users". Without it, such a file is read by the people and groups it names, and everything else works.

| Right for the whole company | Where you give it | Why it is needed |
| --- | --- | --- |
| `User.Read.All` | Microsoft Entra, as an application permission of Microsoft Graph, in place of `User.ReadBasic.All` | Reads who is a member of your company and who is a guest, and whose account is turned off. Microsoft does not tell this to an app with the weaker one. Nexgile reads the ids, email addresses and sign-in names, and nothing else of a person. |

## Before you start

- To make the app and to agree to its permission you need an administrator role in Microsoft Entra that may grant
  consent for application permissions, such as Privileged Role Administrator or Global Administrator.
- To give the app its role on a site you need to be a SharePoint Administrator and a member of that site.
- Ask your colleague for the addresses of the sites, such as `https://contoso.sharepoint.com/sites/handbook`. A person's
  OneDrive for work is a site too, such as `https://contoso-my.sharepoint.com/personal/mia_contoso_com`. Open it only when
  that person agrees.

## Step 1: make the app

1. Open the [Microsoft Entra admin center](https://entra.microsoft.com) and go to **Entra ID**, **App registrations**,
   **New registration**.
2. Give it a name that says what it is for, such as `Nexgile Specs`.
3. Under **Supported account types**, choose the one for a single tenant, yours. Leave the redirect address empty.
4. Select **Register**. On the page **Overview**, copy the **Application (client) ID** and the **Directory (tenant) ID**.

## Step 2: add the permission

1. In the app, open **API permissions**, then **Add a permission**, **Microsoft Graph**, **Application permissions**.
2. Search for `Sites.Selected`, tick it and select **Add permissions**.
3. A new app often has `User.Read` already. Nexgile does not use it, so you can remove it.
4. Select **Grant admin consent**. The status of `Sites.Selected` turns to granted.

When the same people are to read the copies, add `GroupMember.ReadBasic.All` and `User.ReadBasic.All` in the same way. Then
select **Add a permission** once more, choose **SharePoint** in place of Microsoft Graph, **Application permissions**, and tick its
own `Sites.Selected`. Grant the consent after that. For files that are shared with your whole company, add `User.Read.All` in place of
`User.ReadBasic.All`.

## Step 3: make a certificate or a secret

The app proves who it is with one of these. A certificate is safer, because its private key is never sent to Microsoft. When the
same people are to read the copies, it must be a certificate: with a secret, people whom only a group of the site lets in read none.

- **A certificate:** open **Certificates & secrets**, **Certificates**, and upload the public part (`.cer` or `.pem`). It
  must have an RSA key. Your colleague gets the certificate and its private key, both as text that starts with
  `-----BEGIN`, and the key without a password.
- **A secret:** open **Certificates & secrets**, **Client secrets**, **New client secret**. Copy the **Value**, not the
  **Secret ID**. Microsoft shows the value once.

Note the day it ends. Nexgile shows this day to your colleague, and the connection stops on it.

## Step 4: let the app read the sites

Do this once for each site. Use the way you know best. Both do the same.

**With PnP PowerShell.** Microsoft wants PnP PowerShell to sign in with an app of your own too, which is the first id
below ([how to sign in](https://pnp.github.io/powershell/articles/connecting.html)). The second is the app of step 1.

```
Connect-PnPOnline -Url https://contoso.sharepoint.com/sites/handbook -Interactive -ClientId YOUR-PNP-APP-ID
Grant-PnPEntraIDAppSitePermission -AppId APPLICATION-ID-OF-STEP-1 -DisplayName "Nexgile Specs" -Permissions Read
```

**With Microsoft Graph**, for example in [Graph Explorer](https://developer.microsoft.com/graph/graph-explorer), signed
in with the right `Sites.FullControl.All`. The first request answers the site's `id`, which the second one needs.

```
GET https://graph.microsoft.com/v1.0/sites/contoso.sharepoint.com:/sites/handbook

POST https://graph.microsoft.com/v1.0/sites/SITE-ID/permissions
Content-Type: application/json

{
  "roles": ["read"],
  "grantedToIdentities": [
    { "application": { "id": "APPLICATION-ID-OF-STEP-1", "displayName": "Nexgile Specs" } }
  ]
}
```

**When the same people are to read the copies of this site,** write `FullControl` in place of `Read` in the last command, or
`fullcontrol` in place of `read` in the last request.

Microsoft describes both steps in
[Overview of selected permissions](https://learn.microsoft.com/en-us/graph/permissions-selected-overview).

## If your libraries have columns with dates

Some libraries have a column that says from which or until which day a document is valid. Nexgile can take these days over. Tell your
colleague the **internal** names of the two columns: open the settings of the library, then the column. The internal name is the
end of the address, after `Field=`. A column shown as "Valid until" is often called `Valid_x0020_until`. The columns must hold a date.
No other right is needed. Your colleague enters the names after the connection is made, under **Columns with dates**.

A column can also say who is responsible for a document, as a person or in words. Its internal name goes under **Column with the owner**.
Without one, Nexgile shows the team of the site. When the column holds a person, Nexgile reads that person's name and address from the
site's own list of people. The address is only compared with the accounts your colleagues have here; it is not kept and not shown.

## Step 5: send your colleague four things

1. The **Directory (tenant) ID**.
2. The **Application (client) ID**.
3. The certificate with its private key, or the secret, and the day it ends. Send it the way your company sends passwords,
   not in an email or a chat.
4. The addresses of the sites you opened.

Your colleague enters them in Nexgile under **Settings, Connections**. Nexgile tries them at once and says what does not
work, for example that it has no access to one of the sites.

## What your colleague does then

Opening a site copies nothing. Your colleague chooses a library, a folder, a list or the pages of the site, sees how many
files that makes and which ones are left out, and starts the copying after that.

They may come back to you when Nexgile says **No access to site** for one of them. It then names what is missing:

| Nexgile says | What to do |
| --- | --- |
| Your SharePoint administrator has not opened this site for Nexgile yet. | Do step 4 for this site. |
| The app lacks the permission `Sites.Selected`. | Do step 2, with **Grant admin consent**, and then step 4 for this site. |

When Nexgile says that it **cannot read everywhere who may open a file**, it names the site and what is missing: the role
`fullcontrol` (step 4), one of the permissions of the second table (step 2), or the certificate (step 3).

A new right can take a few minutes to work. Your colleague presses **Check again** then; nothing has to be entered twice.

When a site's lists or its pages are missing in Nexgile, Microsoft refused them to the app. A list can have a role of its own
that keeps the app out. For pages, Microsoft's documentation does not say whether `Sites.Selected` is enough; if your
colleague sees the libraries of a site but not **Site pages**, tell us, and please do not add a wider right for it.

## What the check does

When a connection is made, and each time somebody presses **Check now**, Nexgile

- signs in as the app,
- reads the name of each chosen site and one entry of its library,
- asks who may open that library, and who is in one of the groups of the site, to find out whether Microsoft tells it,
- asks to start an upload to the site, to find out whether the app could write. Microsoft refuses this when the app may
  only read. If Microsoft allows it, Nexgile cancels the upload at once and sends no file. You may see this request in
  your logs.

## What Nexgile keeps, and for how long

- **The certificate and key, or the secret.** Encrypted with a key of your organisation. The app never shows it again,
  also not to your colleague; the service uses it only to sign in. It is deleted when the connection is removed.
- **The tenant, the app's id, and the names and addresses of the chosen sites**, until the connection is removed.
- **Copies of the files that your colleagues choose on these sites**, with their names, addresses, versions, the text in
  them and the name of who changed them last, until somebody deletes them or removes the connection with its copies. In a
  library with drafts, only published versions are copied.
- **Who may open each copied file**, when the same people are to read the copies: the ids of people and groups, the email address
  and the sign-in name of each person, and the names of the groups. Nobody can look them up in Nexgile, where your colleagues see only
  how many people read a file. Nexgile reads them again at least once a day, and before a file is shown when they are older than 60
  minutes. They are deleted when the library is no longer connected.
- **Lists and pages that your colleagues choose**, as text. A list becomes a table with the columns people see, and of people
  in it Nexgile keeps only their initials. A page becomes its text; of pictures and other web parts on it only the name and
  the description are kept. Files that are attached to a row, and comments, are not read.
- **The approval state of each copied file** (approved, pending, rejected, draft or scheduled) where a library asks for approval,
  so that a draft is shown as one. It is read with the same right and deleted with the copy.
- **The sensitivity label of each copied file** (Microsoft Purview), when the library shows it. Your colleagues say what a label lets happen
  here: a file can be copied and kept from every AI model, or not be copied at all. It is read with the same right and deleted with the copy.
- **The names of all folders of a chosen library**, also when only one of its folders is copied. They are deleted when the
  connection is removed.
- When a file is deleted in SharePoint, your colleagues choose per library whether its copy stays, or is deleted with the next
  sync or after up to 90 days. An Owner or Admin of your organisation can also delete one file here for legal reasons: then every
  copy of it goes at once, and it is never copied again.
- Backups hold what was deleted for 35 days more.

**Notebooks of OneNote are not copied.** Microsoft lets no app read them on its own since 31 March 2025
([OneNote and Microsoft Graph](https://learn.microsoft.com/en-us/graph/integrate-with-onenote)): a person would have to be
signed in for each sync. Nexgile names them as left out. To have one here, export it as Word or PDF into a library.

**Who can read the copies:** your colleague says it for each library or folder they connect. Either the same people as in
SharePoint, or people whom they name, or everybody who may read the project they were copied to. The last one has to be
confirmed and is written to the audit log.

**A list whose rows not everybody may open:** a copy holds up to 2,000 rows. When the same people are to read the copies, somebody
reads such a copy only if they may open the list and every row in it. When more than 100 of its rows have permissions of their own,
nobody reads it: name the people yourself for such a list.

**When the same people read the copies, some people read less here than in SharePoint.** A link for everybody in your company and
"Everyone except external users" let people in only when the app has `User.Read.All`, and a link for anyone lets nobody in. Nexgile
leaves a person out when it is not sure.

**When a file is deleted, or closed to the app,** the copy stays, and is marked with the day and the reason. For that Nexgile asks for the
file by its number, with the same right.

## Publish approved specs

Only when your colleague asks for it: Nexgile can put each approved spec as a PDF into **one** folder, for people who read it
without an account at Nexgile. It needs a **second app** for that, which may write on the one site with this folder. The app that
reads stays as it is, and gets no more rights.

A site made for it is best: SharePoint gives an app its role on a whole site, not on one folder.

| Right | Where you give it | Why it is needed |
| --- | --- | --- |
| `Sites.Selected` | Microsoft Entra, as an application permission of Microsoft Graph | It lets the app ask Microsoft for a site. On its own it opens no site at all. |
| `write` | On the one site, as the app's role there | It adds a file for each approved document to the folder, and replaces the files it made after the next approval. |

1. Do steps 1 to 3 again for a second app, for example `Nexgile Publisher`.
2. Do step 4 for the one site, with `-Permissions Write`, or with `"roles": ["write"]` in Microsoft Graph.
3. Send your colleague the four things of step 5. Instead of the addresses of sites, send the address of the folder, as the browser
   shows it. They enter them under **Settings, Connections, Places to publish to**.

**What Nexgile does there.** It adds files to this one folder, and later replaces only files that it made itself. It never deletes a
file. When somebody changes one of these files by hand, the next approval writes over it; the library's version history keeps
both. Nexgile refuses an app with a right for every site, such as `Sites.ReadWrite.All` or `Files.ReadWrite.All`. An app cannot ask Microsoft
which sites it was let into. So Nexgile tries the sites that your organisation connected for reading, and refuses the app when it
could write on one of them. Please check yourself that you gave it no other site.

**How to stop it.** Take the app's role on the site away, or delete its secret or certificate. The files stay.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One site:** take the app's role on it away, with `Revoke-PnPEntraIDAppSitePermission` or with
  `DELETE https://graph.microsoft.com/v1.0/sites/SITE-ID/permissions/PERMISSION-ID`.
- **All sites:** delete the secret or the certificate from the app, or delete the app. A sign-in that Microsoft gave out
  before that can still work for about an hour.

In Nexgile, an Owner or Admin can pause the connection or remove it. When they remove it, Nexgile asks whether the copies
stay or are deleted too.

## For your firewall and your logs

- Nexgile calls `login.microsoftonline.com`, `graph.microsoft.com` and the host of your sites, always over HTTPS.
- Its requests carry a `User-Agent` that starts with `ISV|Nexgile|Specs/`.
