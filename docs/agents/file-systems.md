# Box

This page says how an administrator connects Box, one of the [ready connections](ready-connections.md), what a package can do there, and what Box does not say by itself. It was tried with a [made-up copy](made-up-apps.md) only. The checks with a real account are on the list in [#1960](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1960).

## What holds for files

- **A file or a folder is named by its number.** It stands at the end of the address that the browser shows: `https://app.box.com/folder/123456789`. An action takes this address too. A name can be changed or used a second time, and a number cannot.
- **Nothing is put over a file by accident.** "Put a file there" makes a new file and refuses a name that the folder has already. With `sameName: keep_both` it takes the next free name, such as `Invoice 1.pdf`. "Put a new version there" is another action, and so it has rights, limits and approvals of its own.
- **When somebody was faster, nothing is changed.** A new version and the bin carry the version that the step has read. When a colleague has changed the file since then, the step says so.
- **Once.** When an answer gets lost, the Runtime looks for what it has made before it does anything else. A file counts as its own only when this account has put it there since then with the same content.
- **A file has up to 50 MB.** The step says it when one is larger, and gives the link that leads to it.
- **Sharing goes only as far as an administrator allows.** "Share with somebody" asks for the domains of the mail addresses, and without this list nothing is shared. No action makes a link that anybody in the world can open.

## Signing in

```yaml
areas:
  finance:
    connections:
      documents:
        settings:
          app: box
          sign_in: { program: { client_id: "abc123…" } }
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

## What a package can do

| Action | What to know |
| --- | --- |
| Find files | Without `words` it lists one folder as it is now. With `words` it searches in names and in the text of files, below a folder or everywhere, and all the words have to be there. Box takes some minutes until its search knows a new file, so a step that waits for a file lists the folder |
| Look who has a file | The people, and whether the whole company or everybody with the link can open it. Whoever may only read a file does not see who else can. The step gives `reach: unknown` then |
| Read a file | The bytes as they are, for a step that reads documents. Of a file that has just come, Box says "still working on it" for some seconds |
| Make a folder, put a file there | See above. Without `folder`, it lies in what the account has for itself, where nobody else sees it |
| Put a new version there | The versions before it stay at Box, and a person can bring one back. A file that a colleague has locked is refused |
| Put into the bin, take out of the bin | A folder goes only when nothing is in it. The company sets at Box how long the bin keeps something, and it can be set to keep nothing. So an agent should ask a person first |
| Share with somebody | To read or to change. Box sends a mail about it. Who had the right before keeps it, also when the action is taken back. A mail address without an account at Box gets an invitation |
| Share with the whole company | A link that only people of the company can open, once they have signed in. When the settings of the company hold links to those who are invited, the step says so |
| Take a right back | Only what was given for this file or folder itself. What somebody has through a folder above, a person takes away there |

- **Large and small letters are the same in a name at Box**: `Invoice.pdf` and `invoice.pdf` cannot lie in one folder.
- **A link to another website** that lies in a folder is listed with `kind: link`. It has no bytes to read.
- Files that are larger than 50 MB, comments, tasks, metadata, signatures and events of Box are not part of this connection.
