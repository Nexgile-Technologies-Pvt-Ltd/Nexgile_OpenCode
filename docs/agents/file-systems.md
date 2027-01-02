# Box and Dropbox

This page says how an administrator connects Box and Dropbox, two of the [ready connections](ready-connections.md), what a package can do there, and what these systems do not say by themselves. Both were tried with a [made-up copy](made-up-apps.md) only. The checks with a real account are on the list in [#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960).

## What holds for files

- **A file or a folder is named by its number.** A name can be changed or used a second time, and a number cannot. Each answer has the number. An action takes the address too that the browser shows, and at Dropbox also the path.
- **Nothing is put over a file by accident.** "Put a file there" makes a new file and refuses a name that the folder has already. With `sameName: keep_both` it takes the next free name, such as `Invoice 1.pdf` at Box and `Invoice (1).pdf` at Dropbox. "Put a new version there" is another action, and so it has rights, limits and approvals of its own.
- **When somebody was faster, nothing is changed.** A new version and a deletion carry the version that the step has read. When a colleague has changed the file since then, the step says so.
- **Once.** When an answer gets lost, the Runtime looks for what it has made before it does anything else. A file counts as its own only when it came there since then, from this account and with the same content.
- **A file has as much as [the area takes](files.md#how-large-files-can-be):** 50 MB as it comes, and up to 100 MB. The step says it when one is larger, and a person opens it over there.
- **Sharing goes only as far as an administrator allows.** "Share with somebody" asks for the domains of the mail addresses, and without this list nothing is shared. No action makes a link that anybody in the world can open.

## Box: signing in

```yaml
areas:
  finance:
    features: [connections]
    connections:
      documents:
        kind: app
        settings:
          app: box
          sign_in: { program: { client_id: the-client-id } }
          fields: { enterprise: "123456789" }        # the number of your company at Box (Enterprise ID)
          actions: [find-files, read-file, put-file]
        secret: { env: BOX_CLIENT_SECRET }
```

| | The program signs in for itself | A person agrees |
| --- | --- | --- |
| In the settings | `sign_in: { program: … }` with `enterprise` | `sign_in: { person: … }`, or `sign_in: { area: … }` for one account that an administrator connects |
| What it sees | Nothing at first. It is a user of its own at Box, and sees the folders that somebody has shared with it | What the person sees |
| What for | A folder that belongs to the work, such as the one for invoices | An agent that works with the files of whoever talks with it |

**The program signs in for itself.** This is the better way for a folder that belongs to the work, because you see at Box what the agents have:

1. In the [developer console](https://app.box.com/developers/console), make a platform app of the type **Server**, and leave **Client Credentials Grant** selected. On the tab "Configuration", choose the scopes that the table below names. The access level stays as it is: with "App + Enterprise Access" the app could work in the name of your colleagues, and the agents do not need that.
2. An administrator of Box [allows the app](https://developer.box.com/guides/authorization/platform-app-approval): in the Admin Console under "Platform", on the tab "Platform Apps". After each change of its configuration, this is needed again.
3. The app has a user of its own, the service account. The test of the connection shows its address, which looks like `AutomationUser_123_abc@boxdevedition.com`.
4. Share the folders for the agents with this address, as you do it with a colleague: "Viewer" to read, "Editor" to put files there and to share them.

**A person agrees.** Make a platform app with **OAuth 2.0**, in which a user signs in, and enter `https://<address of the Runtime>/connect/callback` as its redirect URI. The connection gets the `client_id` and the secret. Leave `enterprise` empty.

| Scope at Box | For |
| --- | --- |
| Read all files and folders stored in Box (`root_readonly`) | Find files, look who has a file |
| Read and write all files and folders stored in Box (`root_readwrite`) | Everything else. Box asks for this one to load a file too, so an agent that only reads files needs it. What it does is limited by its `actions`, and by the role that it has in the folder |

## Box: what a package can do

The number stands at the end of the address that the browser shows: `https://app.box.com/folder/123456789`.

| Action | What to know |
| --- | --- |
| Find files | Without `words` it lists one folder as it is now. With `words` it searches in names and in the text of files, below a folder or everywhere, and all the words have to be there. Box takes some minutes until its search knows a new file, so a step that waits for a file lists the folder |
| Look who has a file | The people, and whether the whole company or everybody with the link can open it. Whoever may only read a file does not see who else can. The step gives `reach: unknown` then |
| Read a file | The bytes as they are, for a step that reads documents. Of a file that has just come, Box says "still working on it" for some seconds |
| Make a folder, put a file there | See above. Without `folder`, it lies in what the account has for itself, where nobody else sees it |
| Put a new version there | The versions before it stay at Box, and a person can bring one back. For a file that a colleague has locked [the case waits](gateway.md#when-somebody-has-it-open) |
| Put into the bin, take out of the bin | A folder goes only when nothing is in it. The company sets at Box how long the bin keeps something, and it can be set to keep nothing. So an agent should ask a person first |
| Share with somebody | To read or to change. Box sends a mail about it. Who had the right before keeps it, also when the action is taken back. A mail address without an account at Box gets an invitation |
| Share with the whole company | A link that only people of the company can open, once they have signed in. When the settings of the company hold links to those who are invited, the step says so |
| Take a right back | Only what was given for this file or folder itself. What somebody has through a folder above, a person takes away there |

- **Large and small letters are the same in a name at Box**: `Invoice.pdf` and `invoice.pdf` cannot lie in one folder.
- **A link to another website** that lies in a folder is listed with `kind: link`. It has no bytes to read.
- Files that are larger than 100 MB, comments, tasks, metadata, signatures and events of Box are not part of this connection.

## Dropbox: signing in

```yaml
areas:
  finance:
    features: [connections]
    connections:
      documents:
        kind: app
        settings:
          app: dropbox
          sign_in: { area: { client_id: the-app-key } }
          actions: [find-files, read-file, put-file]
        secret: { env: DROPBOX_APP_SECRET }
```

**A person always agrees.** Dropbox gives a program no token of its own with which it sees files. For a folder that belongs to the work, make an account for the agents, give it that folder, and connect it for the area (`sign_in: { area: … }`). With `sign_in: { person: … }`, each person connects their own account.

1. In the [App Console](https://www.dropbox.com/developers/apps), create an app with **Scoped access** and the access type **Full Dropbox**. With "App folder", the app sees only a folder of its own, and none of the files that are there already.
2. On the tab "Permissions", select the scopes that the table below names, and submit them. Whoever has agreed before agrees again after a change.
3. Enter `https://<address of the Runtime>/connect/callback` under "Redirect URIs". The connection gets the "App key" as `client_id`, and the "App secret".
4. A new app has the status "Development", in which only your own account can agree at first. Under "Development users", choose "Enable additional users" for up to 500 others. After the first 50, Dropbox wants to look at the app within two weeks ("Apply for production"), as its [guide for developers](https://www.dropbox.com/developers/reference/developer-guide) says.

| Scope at Dropbox | For |
| --- | --- |
| `account_info.read` | Always. It says whose account it is, and where the folders of the team begin |
| `files.metadata.read` | Everything |
| `files.content.read` | Read a file |
| `files.content.write` | Make a folder, put a file there, put a new version there, delete and bring back |
| `sharing.read` | Look who has a file, delete (of a folder, it looks who else has it), and everything about sharing |
| `sharing.write` | Share, and take a right back |

## Dropbox: what a package can do

In a company with a team space, paths begin at the root of the team: `/Finance/Invoices/2026/4711.pdf` lies in a folder of the team, and `/Mia Member/Notes.txt` in the folder of one person. For an account without a team they begin in its own folder. One file can have another path for each account, so keep its number.

| Action | What to know |
| --- | --- |
| Find files | Without `words` it lists one folder as it is now. With `words` it searches in names and, with [the plans for work](https://help.dropbox.com/view-edit/search-content), in the text of files. The search knows a new file only after a while, so a step that waits for a file lists the folder. A folder has no time at Dropbox, so `since` finds files only |
| Look who has a file | The people and groups. Of links, Dropbox shows an account only those that it has made itself. So a file that says `reach: people` can have a link that somebody else has made |
| Read a file | The bytes as they are. A document of Dropbox Paper is no file, and comes in the form in which Dropbox gives it out, such as Markdown |
| Make a folder, put a file there | See above. Without `folder`, it lies in the own folder of the account. A folder that is gone in the meantime is not made again |
| Put a new version there | Dropbox keeps the versions before it for [30, 180 or 365 days](https://help.dropbox.com/delete-restore/version-history-overview), depending on the plan, and a person can bring one back. For a file that a colleague has locked [the case waits](gateway.md#when-somebody-has-it-open) |
| Delete, bring back | A folder goes only when nothing is in it and nobody else has it. To bring something back, a step needs the path at which it was. A folder is made again and has another number then |
| Share with somebody | To read or to change. Dropbox sends a mail about it. A folder becomes a shared folder by that. For a large one this takes a while, and the step goes on when it is done. Who has access to a folder of the whole team, only an administrator changes at Dropbox |
| Share with the whole company | A link that only people of the team can open, once they have signed in. It needs an account that belongs to a team. When a link for fewer people is there already, it is opened for the team, and taking it back makes it what it was. When the settings of the team hold links to fewer people, the step says so |
| Take a right back | Only what was given for this file or folder itself, or a link that this account has made. What somebody has through a folder above or through a group, a person takes away there |

- **Who has made a folder, Dropbox does not say.** When the answer to "Make a folder" gets lost, and somebody makes a folder with the same name in just this moment, the step takes it for its own.
- Files that are larger than 100 MB, comments, file requests, and what Dropbox tells by itself (webhooks) are not part of this connection.
