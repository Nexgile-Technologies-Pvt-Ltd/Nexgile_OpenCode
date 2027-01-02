# Go on without our cloud service

This page is for the Owner of an organisation that leaves the cloud service, or that moves into [an installation of its own](single-customer.md), and wants to go
on with everything that it has made. Nobody has to write a program for it, and you need nothing from us but the files that you download yourself.

**What runs in your own network goes on.** A [Runtime](../agents/README.md) that you run does its work without Studio: its releases, its runs, its record and its Console are in your
database. It only hears of no new release any more.

**Only a part of the company goes,** and the others stay? Then do nothing of this page: [A part of the company goes to somebody else](../agents/part-of-a-company.md).

## In this order

1. **An Owner or Admin:** look in Studio, under **Access to projects**, at **Projects that you don't see**, and give yourself access to what has to come along. [Who may see a project](../agents/project-members.md) says how. What you may not open is not in your export, and the list of its `manifest.json` says how much that is.
2. **Everybody:** push what is only in a workspace to your Git host. The files of a workspace are in no export, its chats are.
3. **Everybody:** **Download my data** on the **Data and privacy** tab of their account: what people have for themselves, such as their private area, is in nobody else's export.
4. **An Owner:** when Nexgile runs your Runtime: press **Move to an own Runtime** on its page, and take its file and its keys. The page leads you [step by step](../agents/hosted-runtime.md#move-to-an-own-runtime).
5. **An Owner:** when Studio keeps the key that signs your releases: change to [a key that you keep](../agents/studio-releases.md#the-key), and add its public part to your Runtimes. The one that Studio keeps never leaves it.
6. **An Owner or Admin:** **Settings, Data, Export data.** The zip is there for 7 days. Open it, and look whether everything is in it that you need, before you go on.
7. **An Owner:** cancel the plan under **Settings, Billing**, and delete the organisation under **Settings, General**. For 7 days an Owner can bring it back. Then its data is deleted.

Do the first six as often as you like. None of them stops anything here.

## What is in the zip, and what takes it

| What you have made | Where it is | How you go on with it |
| --- | --- | --- |
| A project of Studio, its newest version | `studio/projects/TITLE/PACKAGE-VERSION-vN.zip` | In another Studio: **New project**, then **A file** under **Begin with**. It takes in [a project as a file](../agents/package-as-file.md). With code: unpack it, and it is the folder that the [command line](../agents/command-line.md) checks, tests and signs |
| A branch of a project | `studio/projects/TITLE/branches/NAME/` | The same |
| A signed release, also an old one | `studio/projects/TITLE/releases/PACKAGE-VERSION.release.tar.gz` | A Runtime installs it: **Install a release from a file** in the Console, or `nexgile-agents install FILE` |
| The public keys that prove your releases | `studio/signing-keys/NAME.pub` | `releases.keys` in the [settings of a Runtime](../agents/runtime.md) |
| The cases that your people have settled | `studio/projects/TITLE/test-sets/NAME.jsonl` | In another Studio: in the project, **Tests**, then **Take in a saved set**. It takes in [a set as a file](../agents/test-sets.md#a-set-as-a-file) |
| The skills of your library | `studio/library/skills/NAME.zip` | In another Studio: **Skills**, then **Take in a zip**. Inside is a folder in the [open form of skills](../agents/skills.md) that other programs read too |
| The judges and decision tables of your library | `studio/library/judges/`, `scripts/` and `ontology/rules/` | Put the file at the same place in a project. From there it can go into the library of the new Studio |
| The documents of Specs, with Knowledge | `specs/KEY/repository/` | They are Markdown files for a repository. The folder `nexgile` is `.nexgile` there |
| Files that people uploaded | `objects/` | They are as they were |
| Chats of the workspaces | `workspaces/ID/sessions/` | The desktop app opens them |
| Older versions, and who decided what and when | `tables/` | One file for each table, with one row in a line. What a program gets [out of those of Studio](../agents/projects.md#taking-everything-along) |
| The record | `audit-log.jsonl` | For your archive, or [a system for it](audit-log.md) |

`studio/projects.json` says which project is in which folder, and for each that has no file why not. `manifest.json` counts everything and names what was left out.

**The company map** has its own way: **Map, Drafts, The map as files** gives [the map as files](company-map-as-code.md#on-the-page), a zip that another installation takes in. Its rows are in `tables/` too.

## What is not in it

- **Keys and passwords.** Nobody can take them out of Nexgile, also you cannot. Enter them again where you go on. Studio never has those of your agents' connections: they are in your Runtime.
- **A project with something in it that looks like a key.** It has no file, because whoever gets a file can read all of it. `studio/projects.json` names the file and the line. Take it out in
  Studio and export again. The rows of the project are in `tables/studio_files.jsonl` all the same.
- **Projects in the bin,** other than as rows in `tables/`. Bring back first what you need.
- **Signed files over 1 GB together.** The newest release of each project goes along first, and the list says which ones are missing. Each can be downloaded on the page of its release.
- **Who may do what.** The people and their roles are in `members.json` and `tables/`, for you to read. In another installation they come from your sign-in service.

## A Runtime that goes on alone

Put the public key that signs from now on beside the old one, each from its file:

```yaml
releases:
  keys:
    - { name: Until now, publicKey: { file: /etc/nexgile-agents/until-now.pub } }
    - { name: Ours, publicKey: { file: /etc/nexgile-agents/ours.pub } }
```

1. **Leave the old key there.** What is installed was signed with it, and that is still right.
2. **Take `studio` out of the settings,** and start the Runtime anew. As long as it stands there, the Runtime asks every 5 minutes for a Studio that does not know it any more. Its work goes on meanwhile.
3. **Make the next version** in the folder of the package, test it, sign it with your key and install it: [the command line](../agents/command-line.md). Or connect the Runtime with your own Studio by a [new code](../agents/connect-studio.md#pair-a-runtime).

## Into an installation of your own

Set it up with [this guide](single-customer.md), sign in, and take the files in as the table above says. Two things are not the same there:

- **Approvals begin anew.** A project from a file is a draft with its first version. What people had approved stands in the files, and in the old record. A release needs its approval and its signature in the new Studio, with a new key.
- **Numbers, tries and findings of before** stay in `tables/`. The new Studio counts from its first day.
