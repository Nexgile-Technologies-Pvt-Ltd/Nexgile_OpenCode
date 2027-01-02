# Connect your own network to Nexgile Specs

This page is for the person who runs your servers. A colleague asked you to let Nexgile Specs read documents that are only
reachable inside your network: a Confluence Data Center, a SharePoint Server, or folders on a file share. For that you run a small
program in your network, the relay. It takes about 30 minutes. You do not need an account at Nexgile.

The same program can pass Git through to a GitLab, a Bitbucket Data Center or another Git server in your network. That is a page of its own:
[Connect a Git server in your own network](/guides/connect-git-relay). It can also let Nexgile work with the tickets of a Jira Data Center in
your network, see [A Jira in your network](#a-jira-in-your-network), and write approved specs as pages into one space of your Confluence, see
[Publish to a Confluence in your network](#publish-to-a-confluence-in-your-network). What is said here of the program, its file and its pairing holds for all of them.

## What the relay is, and what it is not

- **It only calls out.** It asks Nexgile for work over HTTPS, port 443, and sends the answers back. It opens no port, so your
  firewall needs no rule for anything that comes in. (Only for the webhooks of a Git server in your network can you give it one, inside.)
- **You say what it reads.** The addresses, the accounts and the passwords stand in a file on your server, and stay there. Nexgile
  sees the name that you give to each source, and never its address or what the relay signs in with. (Of a Git server, a Jira and a
  space to publish to it knows the address, because people open them from Nexgile, and of [a system for workspaces](/guides/inner-systems)
  too, because programs call it by its name.)
- **It calls only the servers that you list.** Nexgile can ask it for three things: what is in a source, one document of it, and who
  may open some of them. For a Git server, a Jira and a space to publish to it passes on single requests, each only when your file allows it. For a system that workspaces use it opens
  connections, to this one address. There is no way to
  have it call another address, also not for somebody who took over an account at Nexgile.
- **It only reads** documents. Please give it accounts that can do nothing else. In a Git server it changes only the repositories, in a
  Jira only the tickets of the projects, and in Confluence only the one space, for which your file says so.

## What you need

| What | Which one |
| --- | --- |
| A server or a virtual machine | Windows Server 2016 or later, or Linux, 64-bit. 2 processor cores and 2 GB of memory are enough. |
| The way out | HTTPS on port 443 to the address of Nexgile that your colleague tells you. An HTTP proxy between is fine. |
| Disk | 2 GB. A document is on the disk only while it is on its way. |
| Confluence Data Center | Version 7.18 or later. |
| SharePoint Server | 2016, 2019 or Subscription Edition, with Basic authentication over HTTPS for the web application. |
| A file share | Windows, or another server that keeps Windows permissions. |
| Active Directory | Only when the same people are to read the copies of SharePoint or of a file share. |
| Jira Data Center | Version 8.14 or later, with an address that begins with `https://`. |

## 1. Install the program

Download it from the [releases of Nexgile](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/releases), under
"Nexgile Relay", and compare its SHA-256 with the one in `SHA256SUMS`.

### On Windows

1. Unpack `nexgile-relay-windows-x64.zip`.
2. Open **Windows PowerShell** as an administrator in the unpacked folder, and run:

```
powershell -ExecutionPolicy Bypass -File .\install-service.ps1
```

This makes the service **Nexgile Relay**. The program is in `C:\Program Files\Nexgile Relay`. Its file, its key and its log are in
`C:\ProgramData\Nexgile Relay`, which only administrators and the service can open.

For a file share the service needs an account that may read the share. A group managed service account is best, because nobody has to
know or change its password:

```
powershell -ExecutionPolicy Bypass -File .\install-service.ps1 -Account 'CONTOSO\relay$'
```

Give this account the right **Log on as a service** (Local Security Policy, Local Policies, User Rights Assignment). Microsoft describes
these accounts in
[Group Managed Service Accounts Overview](https://learn.microsoft.com/windows-server/security/group-managed-service-accounts/group-managed-service-accounts-overview).

### On Linux

```
install -m 755 nexgile-relay-linux-x64 /usr/local/bin/nexgile-relay
useradd --system --no-create-home nexgile-relay
install -d -m 750 -o root -g nexgile-relay /etc/nexgile-relay
```

A unit for systemd is in the release: copy `nexgile-relay.service` to `/etc/systemd/system/`. The relay keeps its key in
`/var/lib/nexgile-relay`. Run its commands as its own user, such as
`sudo -u nexgile-relay NEXGILE_RELAY_STATE=/var/lib/nexgile-relay nexgile-relay check`.

### As a container

```
docker run -d --name nexgile-relay --restart unless-stopped \
  -v /etc/nexgile-relay:/etc/nexgile-relay:ro \
  -v nexgile-relay:/var/lib/nexgile-relay \
  ghcr.io/nexgile-technologies-pvt-ltd/nexgile-relay:1
```

It runs as the user 10001, who has to be able to read the file. It needs no other right and no port. Run the commands below with
`docker exec nexgile-relay nexgile-relay check`.

## 2. Write its file

The file is `relay.json`, in `C:\ProgramData\Nexgile Relay` or in `/etc/nexgile-relay`. This one reads a space of Confluence, a
library of SharePoint Server and a folder on a file share. Take out what you do not need:

```
{
  "server": "https://the-address-your-colleague-told-you",
  "hosts": ["wiki.contoso.com", "sharepoint.contoso.com", "files.contoso.com", "dc1.contoso.com"],
  "certificates": "company-ca.pem",
  "sources": [
    {
      "ref": "handbook",
      "name": "Handbook",
      "kind": "confluence",
      "address": "https://wiki.contoso.com",
      "space": "HANDBOOK",
      "token": { "file": "confluence-token.txt" }
    },
    {
      "ref": "contracts",
      "name": "Contracts",
      "kind": "sharepoint",
      "address": "https://sharepoint.contoso.com/sites/legal",
      "library": "Contracts",
      "account": "CONTOSO\\svc-relay",
      "password": { "file": "sharepoint-password.txt" },
      "directory": "corp"
    },
    {
      "ref": "engineering",
      "name": "Engineering files",
      "kind": "files",
      "path": "\\\\files.contoso.com\\engineering\\specs",
      "permissions": "windows",
      "shareReaders": ["CONTOSO\\Engineering"],
      "directory": "corp",
      "leaveOut": ["Archive", "Private/Drafts"]
    }
  ],
  "directories": {
    "corp": {
      "address": "ldaps://dc1.contoso.com",
      "base": "DC=contoso,DC=com",
      "account": "CONTOSO\\svc-relay",
      "password": { "file": "sharepoint-password.txt" }
    }
  }
}
```

### For everything

| Line | What it says |
| --- | --- |
| `"server"` | The address of Nexgile. Your colleague sees it beside the pairing code. |
| `"proxy"` | The proxy for the way to Nexgile, such as `http://proxy.contoso.com:8080`. Without this line the relay uses `HTTPS_PROXY`. Your own servers are never called through it. |
| `"hosts"` | Every server in your network that the relay may call, by name or number, with the port when it is not the usual one (`wiki.contoso.com:8443`). There are no wildcards. A source on a server that is not here is not read, and your colleague sees that. |
| `"certificates"` | A file with the certificates of your own certificate authority, as PEM, when your servers use one. |
| `"links"` | `true` when Nexgile may keep the address of each document, so that people can open the original from there. Without this line no address of your network reaches Nexgile. |
| `"git"`, `"webhooks"` | Git servers in your network, see [their own page](/guides/connect-git-relay). |
| `"jira"` | A Jira Data Center in your network, see [below](#a-jira-in-your-network). |
| `"publish"` | A space of your Confluence that approved specs are written to, see [below](#publish-to-a-confluence-in-your-network). |
| `"state"` | The folder for the key of the relay and its list of files. You need it only when the usual one does not suit you. |

### For each source

| Line | What it says |
| --- | --- |
| `"ref"` | A short word for the source, with small letters, digits and `-`. Do not change it later: Nexgile would take the source for another one. |
| `"name"` | What people see in Nexgile. |
| `"kind"` | `confluence`, `sharepoint` or `files`. |
| `"address"` | Of your Confluence, or of the site in SharePoint. |
| `"space"` | The key of the space in Confluence, such as `HANDBOOK`. |
| `"library"` | The title of the library in SharePoint. |
| `"path"` | The folder on the share, with everything below it. In JSON each `\` is written twice. |
| `"permissions"` | For a file share: `windows` to read who may open each file, or `none`. |
| `"shareReaders"` | For a file share with `windows`: who may open the share itself, see step 4. |
| `"leaveOut"` | Folders below `path` that are not read. |
| `"token"` | Of the Confluence user from step 3. |
| `"account"` | For SharePoint, and for each of the `directories`: the account from step 3, with its `"password"`. |
| `"directory"` | Which of the `directories` knows the people and groups. |

A password or a token is written as the text itself, as `{ "file": "name.txt" }` for a file with nothing else in it, or as
`{ "env": "NAME" }` for a variable of the service. It is read each time it is needed, so you can change a password without starting the
relay again. After any other change of `relay.json`, start it again.

## 3. Give it accounts that only read

### Confluence

Make a user that may only view the space, and a personal access token for it. The steps are in
[Connect Confluence](/guides/connect-confluence#confluence-data-center). When the same people are to read the copies, this user has to be a
Confluence administrator: a Data Center tells nobody else who may see a space.

### SharePoint Server

1. Give the account the permission level **Read** on the library.
2. When the same people are to read the copies, the account must also be able to see who has access. Make a permission level with the
   rights of **Read** and **Enumerate Permissions**, and give it that one.
3. Turn on Basic authentication for the web application: in Central Administration under **Manage web applications**,
   **Authentication Providers**. If you do not want that for everybody, extend the web application to another zone with an address of
   its own, and turn it on only there. The relay does not sign in with NTLM or Kerberos. Use an address with HTTPS: with Basic
   authentication the password is in each request.

Microsoft describes the third step in
[Configure basic authentication for a claims-based web application](https://learn.microsoft.com/sharepoint/administration/configure-basic-authentication-for-a-claims-based-web-application).

### A file share

The account needs **Read** on the share and on the folder. On Linux, mount the share so that the permissions can be read, and give the
mounted folder as `path`:

```
mount -t cifs //files.contoso.com/engineering /mnt/engineering -o ro,cifsacl,credentials=/etc/nexgile-relay/share.txt
```

A file of 0 bytes, a shortcut and a link are not copied. A file that somebody is still writing, such as a large one on its way to the
share, is not copied half: it is left for the next run, and the copy from before stays until then.

## 4. Who can read the copies

Your colleague chooses who reads the copies of a source: people whom they name, everybody on the project, or **the same people as in your
system**. Only the last one needs more.

- **For Confluence** the user has to be an administrator, as said above.
- **For SharePoint Server and file shares** the relay asks your Active Directory who is behind a name in a permission, who is in a
  group, and which address each person has. Nexgile finds its own people by that address. Any account of the domain can read this. The
  relay signs in over LDAPS, or over LDAP after it was encrypted. With several domains, give the address of a global catalogue
  (`ldaps://dc1.contoso.com:3269`).
- **For a file share** also say who may open the share itself, in `shareReaders`: the names of the groups, or `"everyone"` when the share lets
  everybody in and the files decide. This has to be written down, because a file server tells the permissions of a share only to its administrators.
- With `"permissions": "none"` nothing is said of who may read a file. Then your colleague has to name the people.

The relay leaves out rather than in: a permission that it does not understand closes the copy, and nobody reads it until your colleague
decides. People who come in only as administrators of the server, by a local group, or by a link do not read the copy.

## A Jira in your network

Leave this out when your colleague asked only for documents. With it, the relay lets Nexgile read the tickets of the projects that you
choose, and change them where you allow it. A relay for this alone needs no `sources`: the whole file is then

```
{
  "server": "https://the-address-your-colleague-told-you",
  "hosts": ["jira.contoso.com"],
  "certificates": "company-ca.pem",
  "jira": [
    {
      "ref": "jira",
      "name": "Jira of the plant",
      "address": "https://jira.contoso.com",
      "token": { "file": "jira-token.txt" },
      "writeToken": { "file": "jira-write-token.txt" },
      "projects": [
        { "key": "SHOP", "write": true },
        { "key": "HR" }
      ]
    }
  ]
}
```

| Line | What it says |
| --- | --- |
| `"ref"`, `"name"` | As for a source: a short word that stays the same, and what people see in Nexgile. |
| `"address"` | Of your Jira, as people open it, with the path when it has one. Its server has to be in `"hosts"` too. |
| `"token"` | A personal access token of a user who sees the projects. The steps are in [Connect Jira](/guides/connect-jira#jira-data-center). |
| `"writeToken"` | A token of a second user who may also change tickets, see [its rights](/guides/connect-jira#a-second-account-that-may-write). It is used for changes alone. Leave it out when no project has `"write"`, or when one user does both. |
| `"projects"` | Each project whose tickets Nexgile may read, by its `"key"`. `"*"` stands for every project that the user sees. |
| `"write"` | `true` when Nexgile may change the tickets of this project, comment on them and make new ones. Without it the relay passes on nothing that changes something there. A project with a line of its own goes by that line, also beside `"*"`. |

**What the relay passes on.** Only what Nexgile needs for tickets: the projects of your file with their types, statuses and fields, their
tickets with the comments and attached files, the names of people, and, where `"write"` is there, changes, comments and new tickets. It
looks up which project a ticket is of before it hands it over, also when a ticket was moved. Everything else is refused before your Jira is
asked, and stands in the log. A token never leaves your network: the relay looks for it in every answer and holds back one that has it inside.

A ticket can name tickets of other projects that it is linked to. Their key, title and status are part of the ticket, when the user sees them.
Give the user only the projects that you list, and there are none.

**`nexgile-relay check`** says how many projects were found, in how many of them tickets can be changed, which key was not found, and
whether `writeToken` is let in.

**In Nexgile** your colleague then chooses **Settings, Connections**, **Connect a system**, **Jira Data Center**, and **Through a relay in your
network**. They pick the Jira by its name; there is no token to send them.

A webhook is not needed: Nexgile asks every few minutes what changed. When your Jira may call out to the internet, one makes it faster,
see [A webhook](/guides/connect-jira#a-webhook-when-your-colleague-asks-for-one). It goes from your Jira to Nexgile, and not through the relay.

## Publish to a Confluence in your network

Leave this out unless your colleague asks for it. With it, Nexgile puts each approved spec into **one** space of your Confluence Data Center, as
pages that people read without an account at Nexgile. A relay for this alone needs no `sources`: the whole file is then

```
{
  "server": "https://the-address-your-colleague-told-you",
  "hosts": ["wiki.contoso.com"],
  "certificates": "company-ca.pem",
  "publish": [
    {
      "ref": "approved-specs",
      "name": "Approved specs",
      "address": "https://wiki.contoso.com",
      "space": "SPECS",
      "token": { "file": "confluence-publish-token.txt" }
    }
  ]
}
```

| Line | What it says |
| --- | --- |
| `"ref"`, `"name"` | As for a source: a short word that stays the same, and what people see in Nexgile. |
| `"address"` | Of your Confluence, as people open it, with the path when it has one. Its server has to be in `"hosts"` too. |
| `"space"` | The key of the one space, such as `SPECS`. A space made for it is best, so that nobody's own pages are beside the ones that Nexgile makes. For a second space write a second line under `"publish"`. |
| `"token"` | A personal access token of a user who may view the space, add pages and add attachments there. |

**The user.** Make one for this alone, for example `nexgile-publisher`, and give it these three rights in the one space. It is not the user that
reads documents: that one stays as it is, and gets no more rights. The steps for the token are in
[Connect Confluence](/guides/connect-confluence#confluence-data-center). When the user may write in other spaces too, because everybody in your
company may, the relay still changes nothing there. Take the user out of the group that gives this all the same: then the token is of
little use to anybody who finds it.

**What the relay passes on.** To make a page in this space, to change the title and the text of a page that is in it, to attach a picture to such a
page, and to look at these pages and their earlier versions. It looks up which space a page is in before it changes it, also when the page was moved.
Everything else is refused before your Confluence is asked, and stands in the log. It never deletes a page. The token never leaves your network: the
relay looks for it in every answer and holds back one that has it inside.

**`nexgile-relay check`** says whether the user may add pages in the space. For that it asks for a page without a title, which Confluence never makes. You may
see this request in your logs.

**In Nexgile** your colleague then chooses **Settings, Connections**, **Places to publish to**, **Add a place**, **Confluence Data Center**, and **Through a
relay in your network**. They pick the space by its name; there is no token to send them.

A space can be here and among the `sources`. The pages that Nexgile makes in it are then not copied back as documents.

## 5. Look at it, pair it and start it

1. Look whether everything can be reached. This changes nothing:

```
nexgile-relay check
```

2. Ask your colleague for a code. They press **Pair the relay** in Nexgile under **Settings, Connections**. It works once, for 15 minutes:

```
nexgile-relay pair 7Q2M-K4TP-9XWA-3FHB
```

   The relay makes a key now, and tells Nexgile the public half. The private half stays in its folder. Every request is signed with it.
3. Start the service: `Start-Service NexgileRelay` on Windows, `systemctl enable --now nexgile-relay` on Linux. The container runs already,
   and notices the pairing by itself.

Within a minute your colleague sees the relay and its sources, and can choose what is copied. On Windows the program is
`C:\Program Files\Nexgile Relay\nexgile-relay.exe`: write its whole path in the two commands above.

## What the check does

The relay looks at each source when it starts and every five minutes, and `nexgile-relay check` does the same. It

- signs in to Confluence or SharePoint Server and reads the name of the space or the library, or opens the folder of the share,
- asks who may open the source, to find out whether the account is told,
- signs in to Active Directory, when a source needs it,
- signs in to each Jira and looks for its projects,
- signs in to the Confluence of each space to publish to and opens the space.

It changes nothing. Nexgile is told whether each source can be read and, if not, why in one word.

## When something goes wrong

- **The relay is not reachable for a while**, or your network is cut: nothing is lost. It goes on where it stopped. Nexgile shows it after two minutes,
  at the connection and at each source that is read through it, with the time of the last contact. The files and tickets that were copied stay,
  and changes to tickets and approved specs wait. After an hour without contact the person who looks after the connection gets an email.
- **A source cannot be read:** `nexgile-relay check` says why for each one, and so does the page in Nexgile.
- **What it does** is in its log, one line for each order: the name of the source, how long it took and what failed. There are no
  names of documents, no addresses and no passwords in it. On Windows it is `C:\ProgramData\Nexgile Relay\logs\relay.log`.
- **Its clock** may be up to 5 minutes wrong. With a larger difference Nexgile refuses its requests, and the log says so.

## A new version

Nexgile shows when there is a newer one. The version before the newest works on. An older one works for 90 days after the
version came out that made it two versions old. To put a new one in, stop the relay, replace the program and start it again. On Windows, run
`install-service.ps1` of the new version: it does the three. The file, the key and the pairing stay.

## What Nexgile keeps, and for how long

- **Copies of the documents** of the sources that your colleague chooses, with their names, folders, days and who changed them last, until
  somebody deletes them or removes the connection with its copies.
- **The names that you give to the sources**, when the relay was in contact last, and its version, until the connection is removed.
- **The public half of its key.** Whoever has it can check a signature and cannot make one.
- **Who may open each copy**, when the same people are to read the copies: the ids of people and groups, and the email address of each
  person. Nexgile asks again at least once a day, and before a document is shown when that was more than 60 minutes ago. They are deleted
  when the source is no longer connected.
- **Copies of the tickets** of the projects that your colleague chooses, with their comments, until somebody removes the project or the connection there.
- The addresses of your servers, your accounts and your passwords are never sent. The exceptions are the address of a Git server that you list under
  `"git"`, because a workspace clones from it, of a Jira under `"jira"`, because people open its tickets, and of a Confluence under `"publish"`
  with the key of the space, because people open the published pages. Addresses that people wrote into the text of a document are part of it, and are copied with it.
- Backups hold what was deleted for 35 days more.

## How to stop it

Any one of these is enough, and none of them needs Nexgile:

- **One source:** take it out of the file and start the relay again, or take the account's rights away.
- **Everything:** stop the relay. To take it off the server, run `uninstall-service.ps1 -Everything` on Windows. On Linux delete the
  program, `/etc/nexgile-relay` and `/var/lib/nexgile-relay`.

In Nexgile, an Owner or Admin can pause the connection or remove it. While it is paused no documents are read. A Git server can still be
reached until its own connection under **Settings**, **Git** is removed, a Jira until its own connection beside the relay's is paused or removed, and a space to
publish to until it is removed under **Places to publish to**. From the moment the relay's connection is removed, the next request of the relay is refused,
and its key is of no use any more. Nexgile asks whether the copies stay or are deleted too.

## For your firewall and your logs

- Out: HTTPS on port 443 to the address of Nexgile, and to nothing else outside.
- Its requests in your network carry the `User-Agent` that starts with `Nexgile-Relay/`.
- In your network: only the servers in `hosts`, with HTTPS (443), LDAPS (636) and file sharing (445), or the ports that you wrote there.
- In: nothing, unless you give it a port for the webhooks of a Git server in your network.
